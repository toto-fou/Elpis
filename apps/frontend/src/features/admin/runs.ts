// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/runs.ts — console › Activity › Runs: the runs of the period on screen, sorted and searched by the server, and where the time of each one went. */
import { runListSchema, schemaChronologie } from "@elpis/contracts";
import type { ListedRun } from "@elpis/contracts";
import { computed, proxyRefs, ref, watch } from "vue";
import type { z } from "zod";

import { formatNumber } from "../../platform/format";
import type { HttpClient } from "../../platform/http/client";
import { t } from "../../platform/i18n";
import { createFeed, createFolds, holds, settled, spanAddress } from "./activity";
import type { Activity, PeriodRead } from "./activity";
import { glued, percent, tokens } from "./figures";
import { measureRow, originsNamed } from "./measure-rows";
import { replyCause, RUN_ROWS } from "./measures";

export type RunTimeline = z.infer<typeof schemaChronologie>;
export type Outcome = "" | "failed" | "stopped";
export type RunSort =
  | "started_at"
  | "username"
  | "kind"
  | "model"
  | "duration"
  | "input_tokens"
  | "output_tokens"
  | "tool_calls"
  | "status";

const PAGE = 40;
/** Columns of words: a first click sorts them from A to Z, the others from the largest. */
const WORDS: ReadonlySet<RunSort> = new Set<RunSort>(["username", "kind", "model", "status"]);

export interface Step {
  readonly name: string;
  readonly seconds: number;
  readonly detail: string;
  readonly failed?: boolean;
}

const isFailure = (status: string): boolean => status !== "success" && status !== "ok";

/** How a run spent its time: the model's share as its engine measured it, each tool, then what is left. */
export function stepsOf({ run, events }: RunTimeline, failure: string): Step[] {
  const written = run.decode_ms / 1000;
  const thought = run.output_tokens ? run.thinking_tokens / run.output_tokens : 0;
  const count = (n: number): string => t("admin:runs.tokens", { count: n, n: formatNumber(n) });
  const tools = events.flatMap((event): Step[] => {
    if (event.type !== "tool") return [];
    const { tool_name: name, duration_ms: ms, status, error_short: error, exit_code: code } = event;
    const exit = code ? t("admin:runs.exit_code", { code }) : "";
    const detail = isFailure(status) && error ? error : [event.argument, exit].filter(Boolean).join(" · ");
    return [{ name, seconds: ms / 1000, detail, failed: isFailure(status) }];
  });
  const context = t("admin:runs.context_detail", {
    tokens: glued(tokens(run.input_tokens)),
    share: glued(percent(run.input_tokens ? (100 * run.cache_read_tokens) / run.input_tokens : 0)),
  });
  const known: Step[] = [
    { name: t("admin:runs.context"), seconds: run.prefill_ms / 1000, detail: context },
    { name: t("admin:metrics.thinking"), seconds: written * thought, detail: count(run.thinking_tokens) },
    ...tools,
    {
      name: t("admin:metrics.answer"),
      seconds: written * (1 - thought),
      detail: count(run.output_tokens - run.thinking_tokens),
    },
  ].filter(({ seconds }) => seconds > 0);
  const spent = known.reduce((sum, { seconds }) => sum + seconds, 0);
  const left = (run.ended_at ?? Date.now() / 1000) - run.started_at - spent;
  // An engine that measures nothing leaves its own time in what is left.
  const measured = run.prefill_ms + run.decode_ms > 0;
  const name = measured ? t("admin:runs.waiting") : t("admin:runs.model");
  const detail = failure || (measured ? "" : context);
  const rest = { name, seconds: Math.max(left, 0), detail, failed: !!failure };
  // A run that failed at once still says why.
  return left > 0.05 || failure ? [...known, rest] : known;
}

/** How a run ended, for its mark and in words. */
export function endOf({ status, cause }: Pick<ListedRun, "status" | "cause">): {
  state: "ok" | "running" | "off" | "down";
  text: string;
} {
  if (status === "ok") return { state: "ok", text: t("admin:runs.end.ok") };
  if (status === "running") return { state: "running", text: t("admin:runs.end.running") };
  if (status === "cancelled") return { state: "off", text: t("admin:runs.end.stopped") };
  if (status === "tool_limit") return { state: "off", text: t("admin:metrics.replies_limited") };
  return { state: "down", text: cause === "lost" ? t("admin:runs.end.lost") : replyCause(cause) };
}

interface Read extends PeriodRead {
  readonly items: readonly ListedRun[];
  readonly total: number;
}

export function createRuns(http: HttpClient, { activity, readSeries, boardOf }: Activity) {
  const search = ref("");
  const query = settled(search);
  const outcome = ref<Outcome>("");
  const sort = ref<{ readonly by: RunSort; readonly down: boolean }>({ by: "started_at", down: true });
  const limit = ref(PAGE);

  const feed = createFeed("loadRuns", async (): Promise<Read | null> => {
    const { span, slot } = activity;
    const address = spanAddress("/api/admin/runs", span, {
      slot,
      q: query.value,
      origins: originsNamed(holds(query.value)).join(),
      outcome: outcome.value,
      sort: sort.value.by,
      dir: sort.value.down ? "desc" : "asc",
      limit: limit.value,
    });
    const [series, list] = await Promise.all([
      readSeries(span, ["runs", "runs_failed"]),
      http.get(address, runListSchema),
    ]);
    return series && list.type === "ok" ? { span, slot, series, ...list.value } : null;
  });
  watch([query, outcome, sort, limit], activity.reload);
  // A list asked for differently starts again from its first runs.
  watch([() => activity.span, () => activity.slot, query, outcome, sort], () => (limit.value = PAGE), {
    flush: "sync",
  });

  function sortBy(by: RunSort): void {
    const { by: before, down } = sort.value;
    sort.value = { by, down: by === before ? !down : !WORDS.has(by) };
  }

  const folds = createFolds(async (id): Promise<RunTimeline | null> => {
    const r = await http.get(`/api/admin/runs/${encodeURIComponent(id)}/timeline`, schemaChronologie);
    return r.type === "ok" ? r.value : null;
  });

  /** Shows one run wherever it stands: a search for a whole id finds it in every period. */
  function find(id: string): void {
    activity.filters = {};
    activity.slot = null;
    outcome.value = "";
    search.value = query.value = id;
    folds.open(id);
  }

  const read = feed.data;
  const { board, behind, moment } = boardOf(read);
  const runs = proxyRefs({
    board,
    behind,
    moment,
    search,
    outcome,
    sort,
    folds,
    items: computed(() => read.value?.items ?? []),
    total: computed(() => read.value?.total ?? 0),
    /** Runs of the period or of its slot, whatever the search. */
    all: computed(() => {
      const of = read.value?.series.measures.runs;
      const slot = read.value?.slot ?? null;
      return (slot === null ? of?.total : of?.slots[slot]) ?? 0;
    }),
    rows: computed(() => {
      const series = read.value?.series;
      return series ? RUN_ROWS.map((m) => measureRow(m, series)) : [];
    }),
    /** Runs the next step adds to the list. */
    left: computed(() => Math.min(PAGE, (read.value?.total ?? 0) - (read.value?.items.length ?? 0))),
    more: (): void => void (limit.value += PAGE),
    sortBy,
    find,
    endOf,
  });
  return { runs, runsFeed: feed, loadRuns: feed.load };
}
