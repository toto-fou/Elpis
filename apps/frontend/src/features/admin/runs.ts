// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/runs.ts — console › Monitoring › Runs: cost per account and filterable list (`/api/admin/runs*`). */
import { schemaReponseExecutionsConsole, schemaReponseExecutionsParCompte } from "@elpis/contracts";
import type { ExecutionListee } from "@elpis/contracts";
import { ref } from "vue";
import type { Ref } from "vue";

import { formatNumber } from "../../platform/format";
import { PER_PAGE, clampPage, sortParams, sortBy } from "./pagination";
import type { Sort } from "./pagination";
import { writePeriod, readPeriod, validPeriod } from "./period";
import { loadFailed, loadSucceeded } from "./load-tracking";
import type { HttpClient } from "../../platform/http/client";
import { fmtTokenCount, tokenBreakdown } from "../../utils/pure-utils";
import { t } from "../../platform/i18n";

type AccountRuns = (typeof schemaReponseExecutionsParCompte)["_output"]["items"][number];

interface RunFilter {
  userId: number | null;
  username: string;
  kind: string;
  status: string;
  q: string;
  /** A specific run (arrival from a tool call). */
  runId: string;
}

const DEFAULT_SORT: Sort = { col: "started_at", dir: "desc" };
const SEARCH_DELAY_MS = 300;

interface TokenRow {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_tokens?: number | null;
  thinking_tokens?: number | null;
  tool_tokens?: number | null;
}

export function setupAdminRuns(http: HttpClient) {
  const admRunsScope = ref(readPeriod());
  const admRunsLoading = ref(false);
  const admRunsLastUpdate: Ref<number | null> = ref(null);
  const admRunsFailure = ref(false);
  const admRunsAccounts: Ref<AccountRuns[]> = ref([]);
  const admRunsItems: Ref<ExecutionListee[]> = ref([]);
  const admRunsFilter: Ref<RunFilter> = ref({
    userId: null,
    username: "",
    kind: "",
    status: "",
    q: "",
    runId: "",
  });
  const admRunsSort: Ref<Sort> = ref({ ...DEFAULT_SORT });
  const admRunsPage = ref(1);
  const admRunsPerPage = PER_PAGE;
  const admRunsTotal = ref(0);
  /** Run to highlight after an arrival from a tool call. */
  const admRunsHighlighted = ref("");
  let accountsSeq = 0;
  let listSeq = 0;
  /** The displayed total no longer matches the filters until a `count=1` response has been applied. */
  let staleTotal = false;
  let active = 0;
  let accountsFailure = false;
  let listFailure = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function qs(withTotal: boolean): string {
    const f = admRunsFilter.value;
    const p = ["hours=" + admRunsScope.value, "limit=" + admRunsPerPage];
    p.push("offset=" + (admRunsPage.value - 1) * admRunsPerPage);
    p.push(...sortParams(admRunsSort.value, DEFAULT_SORT));
    if (f.runId) p.push("run_id=" + encodeURIComponent(f.runId));
    if (f.q.trim()) p.push("q=" + encodeURIComponent(f.q.trim()));
    if (f.userId !== null) p.push("user_id=" + encodeURIComponent(f.userId));
    if (f.kind) p.push("kind=" + encodeURIComponent(f.kind));
    if (f.status) p.push("status=" + encodeURIComponent(f.status));
    if (!withTotal) p.push("count=0");
    return p.join("&");
  }

  /** Accounts of the period: heavy aggregate, restarted on entering the tab, on period change and on Refresh only (`frais`: the server ignores its cache). */
  async function loadAccounts(fresh: boolean): Promise<void> {
    const me = ++accountsSeq;
    loadingStart();
    try {
      const ra = await http.request(
        `/api/admin/runs/accounts?hours=${admRunsScope.value}${fresh ? "&fresh=1" : ""}`,
        {},
        { schema: schemaReponseExecutionsParCompte },
      );
      if (me !== accountsSeq) return;
      if (ra.type === "ok") admRunsAccounts.value = ra.value.items;
      accountsFailure = ra.type !== "ok";
      summary();
    } finally {
      loadingEnd();
    }
  }

  /** List of the runs; the total is asked again (`avecTotal`) only if the filters or the period change. */
  async function loadRunList(withTotal = true): Promise<void> {
    const me = ++listSeq;
    loadingStart();
    admRunsScope.value = readPeriod();
    if (withTotal) staleTotal = true;
    try {
      const rl = await http.request(
        `/api/admin/runs?${qs(withTotal)}`,
        {},
        { schema: schemaReponseExecutionsConsole },
      );
      if (me !== listSeq) return;
      if (rl.type === "ok") {
        admRunsItems.value = rl.value.items;
        if (rl.value.total !== null) {
          admRunsTotal.value = rl.value.total;
          staleTotal = false;
        }
        const page = clampPage(admRunsPage.value, admRunsTotal.value, admRunsPerPage);
        if (rl.value.total !== null && page !== admRunsPage.value) {
          admRunsPage.value = page;
          void loadRunList();
        } else if (rl.value.total === null && admRunsPage.value > 1 && rl.value.items.length === 0) {
          // Page emptied by a purge: the total is asked again to land on an existing page.
          void loadRunList();
        }
      }
      listFailure = rl.type !== "ok";
      summary();
    } finally {
      loadingEnd();
    }
  }

  function loadingStart(): void {
    active += 1;
    admRunsLoading.value = true;
  }
  function loadingEnd(): void {
    active -= 1;
    if (active <= 0) admRunsLoading.value = false;
  }
  function summary(): void {
    admRunsFailure.value = accountsFailure || listFailure;
    if (!admRunsFailure.value) {
      loadSucceeded("loadAdminRuns");
      admRunsLastUpdate.value = Date.now();
    } else loadFailed("loadAdminRuns", t("admin:common.server_no_answer"), loadAdminRuns);
  }

  /** Entering the tab, period, Refresh (`frais`): accounts and list. */
  async function loadAdminRuns(fresh = false): Promise<void> {
    admRunsScope.value = readPeriod();
    await Promise.all([loadAccounts(fresh), loadRunList()]);
  }

  function setAdmRunsScope(h: number): void {
    admRunsScope.value = validPeriod(h);
    writePeriod(admRunsScope.value);
    admRunsPage.value = 1;
    void loadAdminRuns();
  }

  function setAdmRunsFilter(patch?: Partial<RunFilter>): void {
    admRunsFilter.value = { ...admRunsFilter.value, ...patch };
    admRunsPage.value = 1;
    void loadRunList();
  }

  /** Free search on the server side, started 300 ms after the last keystroke. */
  function searchRuns(q: string): void {
    admRunsFilter.value = { ...admRunsFilter.value, q };
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      admRunsPage.value = 1;
      void loadRunList();
    }, SEARCH_DELAY_MS);
  }

  function clearRunFilters(): void {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    admRunsHighlighted.value = "";
    setAdmRunsFilter({ userId: null, username: "", kind: "", status: "", q: "", runId: "" });
  }

  function sortRuns(col: string): void {
    admRunsSort.value = sortBy(admRunsSort.value, col);
    admRunsPage.value = 1;
    void loadRunList(staleTotal);
  }

  function setAdmRunsPage(page: number): void {
    admRunsPage.value = clampPage(page, admRunsTotal.value, admRunsPerPage);
    void loadRunList(staleTotal);
  }

  /** Prepares the list to show a run (arrival from a tool call); the displayed tab loads it. */
  function showRun(runId: string): void {
    admRunsFilter.value = { userId: null, username: "", kind: "", status: "", q: "", runId };
    admRunsPage.value = 1;
    admRunsHighlighted.value = runId;
  }

  function toggleAdmRunsAccount(a: AccountRuns | null): void {
    if (a && admRunsFilter.value.userId !== a.user_id) {
      setAdmRunsFilter({ userId: a.user_id, username: a.username || "#" + a.user_id });
    } else setAdmRunsFilter({ userId: null, username: "" });
  }

  const parts = (r: TokenRow | null | undefined) =>
    tokenBreakdown(
      r?.input_tokens,
      r?.output_tokens,
      r?.cache_read_tokens,
      r?.thinking_tokens,
      r?.tool_tokens,
    );

  function admRunsIn(r: TokenRow): string {
    const b = parts(r);
    return (
      fmtTokenCount(b.input) + (b.cache ? " · " + t("admin:runs.cache_share", { pct: b.cache_pct }) : "")
    );
  }

  function admRunsOut(r: TokenRow): string {
    const b = parts(r);
    return (
      fmtTokenCount(b.output) +
      (b.thinking ? " · " + t("admin:runs.thinking_share", { n: fmtTokenCount(b.thinking) }) : "")
    );
  }

  function admRunsTokensTitle(r: TokenRow): string {
    const b = parts(r);
    return (
      t("admin:runs.tokens_title_in", {
        input: formatNumber(b.input),
        cache: formatNumber(b.cache),
        fresh: formatNumber(b.input_new),
      }) +
      (b.tools ? t("admin:runs.tokens_title_tools", { tools: formatNumber(b.tools) }) : "") +
      "\n" +
      t("admin:runs.tokens_title_out", {
        output: formatNumber(b.output),
        thinking: formatNumber(b.thinking),
        response: formatNumber(b.response),
      })
    );
  }

  function admRunsDuration(ms: unknown): string {
    const n = Math.round(Number(ms) || 0);
    if (n < 1000) return n + " ms";
    if (n < 60000)
      return formatNumber(n / 1000, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " s";
    if (n < 3600000) return Math.floor(n / 60000) + " min " + Math.round((n % 60000) / 1000) + " s";
    return Math.floor(n / 3600000) + " h " + Math.round((n % 3600000) / 60000) + " min";
  }

  return {
    admRunsScope,
    admRunsLastUpdate,
    admRunsFailure,
    admRunsLoading,
    admRunsAccounts,
    admRunsItems,
    admRunsFilter,
    admRunsSort,
    admRunsPage,
    admRunsPerPage,
    admRunsTotal,
    admRunsHighlighted,
    loadAdminRuns,
    loadRunList,
    searchRuns,
    clearRunFilters,
    sortRuns,
    setAdmRunsPage,
    showRun,
    setAdmRunsScope,
    setAdmRunsFilter,
    toggleAdmRunsAccount,
    admRunsDuration,
    admRunsIn,
    admRunsOut,
    admRunsTokensTitle,
  };
}
