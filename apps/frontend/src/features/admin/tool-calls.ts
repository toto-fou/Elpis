// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/tool-calls.ts — console › Activity › Tool calls: each tool of the period on screen, its calls and its failures, and the latest failures of the one unfolded. */
import { toolFailuresSchema } from "@elpis/contracts";
import type { MetricsMeasure, MetricsSplit, ToolFailure } from "@elpis/contracts";
import { computed, proxyRefs, ref, watch } from "vue";

import type { HttpClient } from "../../platform/http/client";
import { t } from "../../platform/i18n";
import { foldText } from "../../utils/pure-utils";
import { createFeed, createFolds, holds, settled, spanAddress } from "./activity";
import type { Activity, PeriodRead, Span } from "./activity";
import { glued, NO_FIGURE, percent, seconds, whole } from "./figures";
import type { Slots } from "./figures";
import { rowOf } from "./measure-rows";
import type { Cell, Row } from "./measure-rows";
import { TOOL_CAUSES, toolCause } from "./measures";

/** Tools a period can show: the server holds that many rows of a breakdown. */
const TOOLS_READ = 200;
const COLUMNS = [
  "calls",
  "calls_failed",
  "call_duration",
  "call_time",
] as const satisfies readonly MetricsMeasure[];
type Figures = Readonly<Partial<Record<MetricsMeasure, number | null>>>;

export interface ToolRow {
  /** Empty for every tool together. */
  readonly tool: string;
  readonly row: Row;
  /** Failures, their share, mean duration and time spent. */
  readonly cells: readonly Cell[];
  readonly failed: boolean;
}

interface Read extends PeriodRead {
  readonly split: MetricsSplit;
  /** Tools with a failure that matches the search. */
  readonly matching: readonly string[];
}

function cellsOf({ calls, calls_failed: failed, call_duration: mean, call_time: spent }: Figures): Cell[] {
  const nothing: Cell = { text: NO_FIGURE[0] };
  return [
    failed ? { text: glued(whole(failed)), failure: true } : nothing,
    failed && calls ? { text: glued(percent((100 * failed) / calls)) } : nothing,
    typeof mean === "number" ? { text: glued(seconds(mean)) } : nothing,
    spent ? { text: glued(seconds(spent)) } : nothing,
  ];
}

export function createToolCalls(http: HttpClient, { activity, readSeries, readSplit, boardOf }: Activity) {
  const search = ref("");
  const query = settled(search);
  const outcome = ref<"" | "failed">("");

  /** Latest failures of a tool. */
  const folds = createFolds(async (tool): Promise<readonly ToolFailure[] | null> => {
    const address = spanAddress("/api/admin/tool-failures", activity.span, { slot: activity.slot, tool });
    const r = await http.get(address, toolFailuresSchema);
    return r.type === "ok" ? r.value.items : null;
  });
  async function toolsFailing(span: Span, q: string): Promise<readonly string[] | null> {
    if (!q) return [];
    const causes = Object.keys(TOOL_CAUSES).filter((cause) => holds(q)(toolCause(cause)));
    const more = { slot: activity.slot, q, causes: causes.join(), limit: 1 };
    const r = await http.get(spanAddress("/api/admin/tool-failures", span, more), toolFailuresSchema);
    return r.type === "ok" ? r.value.tools : null;
  }

  const feed = createFeed("loadToolCalls", async (): Promise<Read | null> => {
    const { span, slot } = activity;
    const [series, split, matching, ...unfolded] = await Promise.all([
      readSeries(span, [...COLUMNS, "calls_by_tool", "failures_by_tool"]),
      readSplit(span, "tool", COLUMNS, { limit: TOOLS_READ, slot }),
      toolsFailing(span, query.value),
      ...[...folds.asked].map(folds.load),
    ]);
    if (!series || !split || !matching || unfolded.includes(false)) return null;
    return { span, slot, series, split, matching };
  });
  watch(query, activity.reload);

  const read = feed.data;
  const tools = computed<ToolRow[]>(() => {
    if (!read.value) return [];
    const { slot, series, split, matching } = read.value;
    const {
      calls,
      calls_failed: failed,
      calls_by_tool: byTool,
      failures_by_tool: failedByTool,
    } = series.measures;
    const toolRow = (
      tool: string,
      name: string,
      server: string,
      of: { readonly total: number | null; readonly slots: Slots } | null | undefined,
      failing: Slots | undefined,
      values: Figures,
    ): ToolRow => ({
      tool,
      row: rowOf(`tool/${tool}`, {
        name,
        kind: "bars",
        total: of?.total ?? 0,
        slots: of?.slots ?? [],
        failed: failing,
        write: (v) => [whole(v)[0], server],
      }),
      cells: cellsOf(values),
      failed: tool !== "" && !!values.calls_failed,
    });
    const together = COLUMNS.map((id) => {
      const of = series.measures[id];
      return [id, slot === null ? of?.total : of?.slots[slot]] as const;
    });
    const wanted = foldText(query.value);
    return [
      toolRow("", t("admin:tool_calls.all"), "", calls, failed?.slots, Object.fromEntries(together)),
      ...split.rows
        .filter(({ values }) => outcome.value === "" || values.calls_failed)
        .filter(({ key, server }) => foldText(`${key} ${server}`).includes(wanted) || matching.includes(key))
        .map(({ key, server, values }) =>
          toolRow(
            key,
            key,
            server || t("admin:tool_calls.built_in"),
            byTool?.parts?.[key],
            failedByTool?.parts?.[key]?.slots,
            values,
          ),
        ),
    ];
  });

  const { board, behind, moment } = boardOf(read);
  const toolCalls = proxyRefs({
    board,
    behind,
    moment,
    search,
    outcome,
    folds,
    tools,
  });
  return { toolCalls, toolCallsFeed: feed, loadToolCalls: feed.load };
}
