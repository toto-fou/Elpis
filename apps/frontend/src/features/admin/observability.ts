// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/observability.ts — console › Activity › Tool calls: summary per tool and latest errors, with a freshness token. */
import type { Ref } from "vue";

import { asObjectArray, asObject } from "../../utils/json-read";
import { objectSchema } from "./failure";
import type { BaseAdmin } from "./state";
import { PER_PAGE, clampPage, sortParams, sortBy } from "./pagination";
import type { Sort } from "./pagination";
import { writePeriod, readPeriod, validPeriod } from "./period";
import { loadFailed, loadSucceeded } from "./load-tracking";
import { t } from "../../platform/i18n";

interface ToolsSummary {
  totals: {
    n: number;
    total_ms?: number;
    n_error?: number;
    n_blocked?: number;
    n_timeout?: number;
    [key: string]: unknown;
  };
  per_tool: {
    tool_name: string;
    n: number;
    total_ms: number;
    n_failed: number;
    avg_ms: number;
    [key: string]: unknown;
  }[];
  [key: string]: unknown;
}
interface ErrorTool {
  ts: number;
  run_id: string | null;
  node_id: string | null;
  tool_name: string;
  server_name?: string | null;
  status: string;
  duration_ms: number | null;
  error_short: string | null;
  [key: string]: unknown;
}
interface ToolFilter {
  statut: string;
  outil: string;
  serveur: string;
  q: string;
}
const TOOLS_SORT: Sort = { col: "ts", dir: "desc" };
const SEARCH_DELAY_MS = 300;

export function createObservability(b: BaseAdmin) {
  const { vue, http } = b;
  const { ref } = vue;
  const obsScope = ref(readPeriod());
  const obsLoading = ref(false);
  const obsLastUpdate: Ref<number | null> = ref(null);
  const obsFailure = ref(false);
  const obsSummary: Ref<ToolsSummary> = ref({ totals: { n: 0 }, per_tool: [] });
  const obsFailures: Ref<ErrorTool[]> = ref([]);
  const toolsFilter: Ref<ToolFilter> = ref({ statut: "", outil: "", serveur: "", q: "" });
  const toolsSort: Ref<Sort> = ref({ ...TOOLS_SORT });
  const toolsPage = ref(1);
  const toolsPerPage = PER_PAGE;
  const toolsTotal = ref(0);
  let toolsTimer: ReturnType<typeof setTimeout> | null = null;
  let toolsSequence = 0;
  let summarySequence = 0;
  /** The last per-tool summary failed: a page or a filter that succeeds does not make it forgotten. */
  let summaryFailure = false;

  /** Reloads the Tool calls tab (`frais`: Refresh, the server ignores its cache). */
  function reloadPage(fresh = false): void {
    void loadToolCalls(fresh);
  }
  function setObsScope(h: number): void {
    obsScope.value = validPeriod(h);
    writePeriod(obsScope.value);
    toolsPage.value = 1;
    reloadPage();
  }

  function start(): void {
    obsLoading.value = true;
    obsScope.value = readPeriod();
  }
  function end(succeeded: boolean, reason: string): void {
    if (succeeded) {
      loadSucceeded("loadToolCalls");
      obsFailure.value = false;
      obsLastUpdate.value = Date.now();
    } else {
      obsFailure.value = true;
      loadFailed("loadToolCalls", reason, retry);
    }
  }

  /** Parameters of the error list: period, window, sort, filters and search. */
  function requestErrors(hours: number): string {
    const f = toolsFilter.value;
    const p = [`hours=${hours}`, `limit=${toolsPerPage}`, `offset=${(toolsPage.value - 1) * toolsPerPage}`];
    p.push(...sortParams(toolsSort.value, TOOLS_SORT));
    if (f.statut) p.push("status=" + encodeURIComponent(f.statut));
    if (f.outil) p.push("tool=" + encodeURIComponent(f.outil));
    if (f.serveur) p.push("server=" + encodeURIComponent(f.serveur));
    if (f.q.trim()) p.push("q=" + encodeURIComponent(f.q.trim()));
    return p.join("&");
  }

  /** Loads the paged errors (page purged meanwhile: back to the last one) and the per-tool summary if asked; only the last request of each kind writes. */
  async function loadTools(withSummary: boolean, fresh = false): Promise<void> {
    const me = ++toolsSequence;
    const mySummary = withSummary ? ++summarySequence : 0;
    start();
    const hours = obsScope.value;
    try {
      const [rSummary, rErrors] = await Promise.all([
        withSummary
          ? http.request(
              `/api/admin/observability/tool-summary?hours=${hours}&limit=500${fresh ? "&fresh=1" : ""}`,
              {},
              { schema: objectSchema },
            )
          : Promise.resolve(null),
        http.request(
          `/api/admin/observability/tool-failures?${requestErrors(hours)}`,
          {},
          { schema: objectSchema },
        ),
      ]);
      let reloadEmptyPage = false;
      const summaryOk = rSummary?.type === "ok";
      if (withSummary && mySummary === summarySequence) summaryFailure = !summaryOk;
      if (rSummary?.type === "ok") {
        const d = rSummary.value;
        if (mySummary === summarySequence)
          obsSummary.value = {
            ...d,
            totals: { n: 0, ...asObject(d["totals"]) },
            per_tool: asObjectArray(d["per_tool"]) as ToolsSummary["per_tool"],
          };
      }
      if (me !== toolsSequence) return;
      if (rErrors.type === "ok") {
        const d = rErrors.value;
        if (me === toolsSequence) {
          obsFailures.value = asObjectArray(d["items"]) as ErrorTool[];
          toolsTotal.value = typeof d["total"] === "number" ? d["total"] : obsFailures.value.length;
          const page = clampPage(toolsPage.value, toolsTotal.value, toolsPerPage);
          if (page !== toolsPage.value) {
            toolsPage.value = page;
            reloadEmptyPage = true;
          }
        }
      }
      if (me === toolsSequence)
        end(rErrors.type === "ok" && !summaryFailure, t("admin:common.server_no_answer"));
      if (reloadEmptyPage && me === toolsSequence) void loadToolErrors();
    } finally {
      if (me === toolsSequence) obsLoading.value = false;
    }
  }

  /** Retry restarts the summary if it is the one that failed, otherwise the errors alone. */
  const retry = (): Promise<void> => (summaryFailure ? loadToolCalls() : loadToolErrors());

  /** Entering the tab, period, Refresh: per-tool summary and errors. */
  function loadToolCalls(fresh = false): Promise<void> {
    return loadTools(true, fresh);
  }

  /** Page, sort, filter or search: the errors alone, without restarting the summary. */
  function loadToolErrors(): Promise<void> {
    return loadTools(false);
  }

  function filterTools(patch: Partial<ToolFilter>): void {
    toolsFilter.value = { ...toolsFilter.value, ...patch };
    toolsPage.value = 1;
    void loadToolErrors();
  }

  /** Free search on the server side, started 300 ms after the last keystroke. */
  function searchTools(q: string): void {
    toolsFilter.value = { ...toolsFilter.value, q };
    if (toolsTimer !== null) clearTimeout(toolsTimer);
    toolsTimer = setTimeout(() => {
      toolsTimer = null;
      toolsPage.value = 1;
      void loadToolErrors();
    }, SEARCH_DELAY_MS);
  }

  function clearToolFilters(): void {
    if (toolsTimer !== null) clearTimeout(toolsTimer);
    toolsTimer = null;
    filterTools({ statut: "", outil: "", serveur: "", q: "" });
  }

  function sortTools(col: string): void {
    toolsSort.value = sortBy(toolsSort.value, col);
    toolsPage.value = 1;
    void loadToolErrors();
  }

  function setToolsPage(page: number): void {
    toolsPage.value = clampPage(page, toolsTotal.value, toolsPerPage);
    void loadToolErrors();
  }

  return {
    obsScope,
    obsLoading,
    obsLastUpdate,
    obsFailure,
    loadToolCalls,
    loadToolErrors,
    reloadPage,
    obsSummary,
    obsFailures,
    toolsFilter,
    toolsSort,
    toolsPage,
    toolsPerPage,
    toolsTotal,
    filterTools,
    searchTools,
    clearToolFilters,
    sortTools,
    setToolsPage,
    setObsScope,
  };
}
