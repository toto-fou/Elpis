// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/today.ts — console: the day of a service on its own page, hour by hour, and what went wrong there lately; that of the whole application on the home page. */
import { runListSchema, toolFailuresSchema } from "@elpis/contracts";
import type { ListedRun, MetricsMeasure, MetricsSeries, ToolFailure } from "@elpis/contracts";
import { computed, proxyRefs } from "vue";

import { createFeed, spanAddress, TODAY } from "./activity";
import type { Activity, Filters } from "./activity";
import { MAIN_ENGINE } from "./engines";
import type { Engines } from "./engines";
import { glued, momentText, seconds, timelineOf } from "./figures";
import { measureRow, originName } from "./measure-rows";
import { DAY_ROWS, toolCause } from "./measures";
import { endOf } from "./runs";
import type { BaseAdmin } from "./state";
import type { Status } from "./status";

/** Page that shows the day of the whole application. */
const HOME = "overview";
const HOME_MEASURES: readonly MetricsMeasure[] = [
  "users",
  "tokens",
  "memory",
  "disk",
  "replies",
  "calls",
  "runs_by_origin",
  "containers",
];
/** Runs a page is about: their origin, and those that make an event. */
export const PAGE_RUNS: Readonly<Record<string, { readonly origin?: string; readonly outcome: string }>> = {
  inference: { outcome: "failed" },
  compression: { origin: "compaction", outcome: "failed" },
  images: { origin: "image", outcome: "failed" },
  "sandbox-agents": { origin: "subagent", outcome: "unfinished" },
  routines: { origin: "routine", outcome: "" },
};
export const hasDay = (page: string): boolean => page === HOME || page in DAY_ROWS;

/** Events read, then shown once the same ones in a row are one. */
const READ = 40;
const SHOWN = 5;
const SIGNS = { ok: "ok", running: "none", off: "warn", down: "down" } as const satisfies Record<
  string,
  Status["sign"]
>;

export interface ServiceEvent {
  readonly id: string;
  readonly at: string;
  readonly sign: Status["sign"];
  /** What it happened to: an engine, an account, a routine, a tool. */
  readonly name: string;
  readonly text: string;
  /** Times it happened in a row. */
  readonly times: number;
  readonly run: string | null;
}

interface Day {
  readonly page: string;
  readonly series: MetricsSeries;
  readonly runs: readonly ListedRun[];
  readonly failures: readonly ToolFailure[];
}

/** The same thing several times in a row takes one line, at its latest time. */
function folded(events: readonly ServiceEvent[]): ServiceEvent[] {
  const lines: (ServiceEvent & { times: number })[] = [];
  for (const event of events) {
    const last = lines.at(-1);
    if (last?.name === event.name && last.text === event.text) last.times += 1;
    else lines.push({ ...event });
  }
  return lines.slice(0, SHOWN);
}

export function createToday(b: BaseAdmin, { readSeries }: Activity, { engineIds, engineName }: Engines) {
  const { http, e } = b;
  const lately = (filters: Filters) => ({ ...TODAY, days: 7, filters });

  async function readRuns(page: string, filters: Filters): Promise<readonly ListedRun[] | null> {
    const wanted = PAGE_RUNS[page];
    if (!wanted) return [];
    const more = { outcome: wanted.outcome, limit: READ };
    const r = await http.get(spanAddress("/api/admin/runs", lately(filters), more), runListSchema);
    return r.type === "ok" ? r.value.items : null;
  }
  async function readFailures(page: string): Promise<readonly ToolFailure[] | null> {
    if (page !== "mcp") return [];
    const address = spanAddress("/api/admin/tool-failures", lately({}), { limit: READ });
    const r = await http.get(address, toolFailuresSchema);
    return r.type === "ok" ? r.value.items : null;
  }
  const feed = createFeed("loadToday", async (): Promise<Day | null> => {
    const page = e.adminTab.value;
    const origin = PAGE_RUNS[page]?.origin;
    const filters: Filters = origin ? { origin: { value: origin, name: originName(origin) } } : {};
    const measures = page === HOME ? HOME_MEASURES : (DAY_ROWS[page] ?? []).map(({ id }) => id);
    const [series, runs, failures] = await Promise.all([
      readSeries({ ...TODAY, filters }, measures),
      readRuns(page, filters),
      readFailures(page),
    ]);
    return series && runs && failures ? { page, series, runs, failures } : null;
  });

  /** An engine by its name in the list; one of an account alone by the model it was asked for. */
  function engineOf({ engine, model }: ListedRun): string {
    const id = engine === "builtin" ? MAIN_ENGINE : engine.replace(/^conn:/u, "");
    return engineIds.value.includes(id) ? engineName(id) : model;
  }
  /** What a run happened to, by the page that shows it. */
  function nameOf(page: string, run: ListedRun): string {
    if (page === "inference") return engineOf(run);
    return (page === "routines" ? run.routine : null) ?? run.username ?? "";
  }

  /** What was read for the page on screen. */
  const day = computed(() => (feed.data.value?.page === e.adminTab.value ? feed.data.value : null));
  const events = computed<ServiceEvent[]>(() => {
    if (!day.value) return [];
    const { page, series, runs, failures } = day.value;
    const moment = (at: number): string => momentText(at, series.timezone, series.start);
    return folded([
      // An image that fails says nothing of the engines that answer.
      ...runs
        .filter(({ kind }) => page !== "inference" || kind !== "image")
        .map((run): ServiceEvent => {
          const { state, text } = endOf(run);
          const lasted = glued(seconds((run.ended_at ?? run.started_at) - run.started_at));
          return {
            id: run.id,
            at: moment(run.started_at),
            sign: SIGNS[state],
            name: nameOf(page, run),
            text: state === "ok" ? `${text}, ${lasted}` : text,
            times: 1,
            run: run.id,
          };
        }),
      ...failures.map(({ ts, tool, cause, run_id: run }, i): ServiceEvent => ({
        id: `${ts}-${i}`,
        at: moment(ts),
        sign: "warn",
        name: tool,
        text: toolCause(cause),
        times: 1,
        run,
      })),
    ]);
  });
  const today = proxyRefs({
    series: computed(() => day.value?.series ?? null),
    timeline: computed(() => day.value && timelineOf(TODAY, day.value.series)),
    rows: computed(() => {
      const of = day.value;
      return of ? (DAY_ROWS[of.page] ?? []).map((m) => measureRow(m, of.series)) : [];
    }),
    events,
  });
  return { today, todayFeed: feed, loadToday: feed.load };
}
