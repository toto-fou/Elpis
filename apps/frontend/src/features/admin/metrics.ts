// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/metrics.ts — console › Activity › Metrics: the view on screen, what is chosen in it, its figures over a period or the last ten minutes, and their CSV. */
import { metricsDurationsSchema, metricsLiveSchema } from "@elpis/contracts";
import type { FolderSize, MetricsDimension, MetricsLive, MetricsMeasure } from "@elpis/contracts";
import { computed, proxyRefs, ref, watch } from "vue";
import type { Ref } from "vue";

import type { HttpClient } from "../../platform/http/client";
import { downloadBlob } from "../../utils/download";
import { createFeed, spanAddress } from "./activity";
import type { Activity } from "./activity";
import { csvOf, isEmpty, tableOf } from "./charts";
import type { Chart } from "./charts";
import { glued, NO_FIGURE, percent } from "./figures";
import { choiceOf, helpOf } from "./measures";
import { axisOf, bysOf, FIGURES, liveAxis, liveCharts, VIEWS } from "./metrics-views";
import type { Answers, Asked, By, ViewId } from "./metrics-views";
import { createRanks } from "./ranks";

/** Figures that are better when they go down. */
const BETTER_LOW: ReadonlySet<MetricsMeasure> = new Set<MetricsMeasure>(["duration_p95", "replies_failed"]);
const FLAT = 1;

/** How a figure moved since the period before. */
export interface Change {
  readonly up: boolean | null;
  readonly text: string;
  readonly before: string;
  readonly mood: "" | "good" | "bad";
}

export function createMetrics(
  http: HttpClient,
  { activity, readSeries, readSplit }: Activity,
  folders: Readonly<Ref<readonly FolderSize[] | null>>,
) {
  const ranks = createRanks({ readSplit });
  const view = ref<ViewId>("overview");
  const compared = ref(true);
  /** What the large chart of the overview shows, and that of the explorer. */
  const chosen = ref<{ figure: MetricsMeasure; by: By }>({ figure: "tokens", by: "type" });
  const explored = ref<{ figure: MetricsMeasure; by: By; line: boolean }>({
    figure: "tokens",
    by: "user",
    line: false,
  });
  const asked = computed<Asked>(() => {
    const { figure, by, line } = view.value === "explore" ? explored.value : { ...chosen.value, line: false };
    const { span } = activity;
    return {
      // The filters say nothing of the server.
      span: view.value === "server" ? { ...span, filters: {} } : span,
      view: view.value,
      figure,
      by: bysOf(choiceOf(figure)).includes(by) ? by : "",
      line,
    };
  });

  // ── Reading ─────────────────────────────────────────────────────────────────
  async function readPeriod(): Promise<Answers | null> {
    const now = asked.value;
    const { span } = now;
    const ranking = ranks.load(span);
    const { measures, splits = {}, before, hours, durations } = VIEWS[now.view].needs(now);
    // Only those with a colour are drawn apart: that is known first.
    if (Object.values(splits).some(({ drawn }) => drawn) && !(await ranking)) return null;
    const apart = (by: MetricsDimension): string =>
      [...ranks.coloured(by), ...(span.filters[by] ? [span.filters[by].value] : [])].join("\n");
    const [ranked, series, read, byHour, lasted] = await Promise.all([
      ranking,
      readSeries(span, measures, before && { compare: before.join() }),
      Promise.all(
        Object.entries(splits).map(
          async ([name, { by, measures: of, drawn }]) =>
            [name, await readSplit(span, by, of, drawn && { slots: 1, keys: apart(by) })] as const,
        ),
      ),
      hours && span.step !== "hour" ? readSeries({ ...span, step: "hour" }, ["tokens"]) : undefined,
      durations
        ? http.get(spanAddress("/api/admin/metrics/durations", span), metricsDurationsSchema)
        : undefined,
    ]);
    const answered: Record<string, NonNullable<(typeof read)[number][1]>> = {};
    for (const [name, split] of read) {
      if (!split) return null;
      answered[name] = split;
    }
    if (!ranked || !series || byHour === null || (lasted && lasted.type !== "ok")) return null;
    const answer: Answers = {
      asked: now,
      series,
      splits: answered,
      hours: hours ? (byHour ?? series) : null,
      durations: lasted?.value ?? null,
    };
    // The same again is not drawn again.
    const shown = period.value;
    return shown?.asked === now && JSON.stringify(shown) === JSON.stringify(answer) ? shown : answer;
  }
  async function readLive(): Promise<MetricsLive | null> {
    const r = await http.get("/api/admin/metrics/live", metricsLiveSchema);
    return r.type === "ok" ? r.value : null;
  }
  const isLive = computed(() => activity.view === "live");
  const feed = createFeed("loadMetrics", (): Promise<Answers | MetricsLive | null> =>
    isLive.value ? readLive() : readPeriod(),
  );
  // The period and the filters are followed by every page of Activity.
  watch([view, chosen, explored], () => void feed.load());

  // ── What is on screen ───────────────────────────────────────────────────────
  const period = computed(() => (feed.data.value && "series" in feed.data.value ? feed.data.value : null));
  const live = computed(() => (feed.data.value && "machine" in feed.data.value ? feed.data.value : null));
  const axis = computed(() => (live.value ? liveAxis(live.value) : period.value && axisOf(period.value)));
  const charts = computed<readonly Chart[]>(() => {
    if (live.value) return liveCharts(live.value);
    const read = period.value;
    if (!read) return [];
    return VIEWS[read.asked.view].charts(read, {
      ranks,
      compared: compared.value,
      folders: folders.value ?? [],
    });
  });
  /** What is on screen was asked for something else. */
  const stale = computed(() => (isLive.value ? !live.value : period.value?.asked !== asked.value));

  function changeOf(id: MetricsMeasure): Change | null {
    const { measures, before } = period.value?.series ?? {};
    const [now, former] = [measures?.[id]?.total, before?.[id]?.total];
    if (!compared.value || !period.value || typeof now !== "number" || !former) return null;
    const by = (100 * (now - former)) / former;
    const { measure } = choiceOf(id);
    const { series } = period.value;
    const flat = Math.abs(by) < FLAT;
    return {
      up: flat ? null : by > 0,
      text: flat ? "=" : glued(percent(Math.abs(by))),
      before: glued(measure.format(former, (other) => before?.[other]?.total ?? null, series)),
      mood: flat || !BETTER_LOW.has(id) ? "" : by > 0 ? "bad" : "good",
    };
  }
  /** Figures above the overview; each one can be the measure of the large chart. */
  const figures = computed(() => {
    const read = period.value;
    if (live.value || read?.asked.view !== "overview") return [];
    const { measures } = read.series;
    return FIGURES.map((id) => {
      const { measure } = choiceOf(id);
      const value = measures[id]?.total ?? null;
      const format = measure.plain ?? ((v: number) => measure.format(v, () => null, read.series));
      return { id, measure, text: glued(value === null ? NO_FIGURE : format(value)), change: changeOf(id) };
    });
  });

  // ── Export ──────────────────────────────────────────────────────────────────
  function save(shown: readonly Chart[], name: string): void {
    const on = axis.value;
    if (!on) return;
    const { slots } = period.value?.series ?? {};
    const day = (stamp = new Date().toISOString()): string => stamp.slice(0, 10);
    const days = slots ? `${day(slots[0])}_${day(slots.at(-1))}` : day();
    const text = csvOf(shown.map((chart) => ({ title: chart.title, table: tableOf(chart, on, true) })));
    downloadBlob(new Blob([text], { type: "text/csv" }), `metrics_${name}_${days}.csv`);
  }

  const metrics = proxyRefs({
    view,
    compared,
    chosen,
    explored,
    /** What the chart chosen can be cut by, and is. */
    by: computed(() => asked.value.by),
    help: computed(() => helpOf(choiceOf(asked.value.figure).measure, period.value?.series)),
    bys: computed(() => bysOf(choiceOf(asked.value.figure))),
    live,
    axis,
    charts,
    figures,
    stale,
    choices: (by: MetricsDimension) => ranks.of(by),
    exportCsv: (): void =>
      save(
        charts.value.filter((chart) => !isEmpty(chart)),
        live.value ? "live" : view.value,
      ),
    exportChart: (chart: Chart): void => save([chart], chart.id),
  });
  return { metrics, metricsFeed: feed, loadMetrics: feed.load };
}
