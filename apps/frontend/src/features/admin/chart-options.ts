// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/chart-options.ts — console › Metrics: how each chart is drawn by ECharts; the pointer, its words and the legend belong to the page. */
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import { counted, writeTokens } from "./charts";
import type { ChartAxis, CloudChart, ColumnsChart, DrawnChart, Hue, RankChart, TimeChart } from "./charts";

/** Colours of the page, as the browser computes them. */
export interface Inks {
  readonly hue: Readonly<Record<Hue, string>>;
  readonly text: string;
  readonly quiet: string;
  readonly rule: string;
  readonly ground: string;
  readonly font: string;
}
interface Drawing {
  readonly inks: Inks;
  readonly width: number;
  readonly moving: boolean;
  /** Row of a rank the page is kept to. */
  readonly picked?: string | undefined;
}
type Option = Readonly<Record<string, unknown>>;

const SIZE = 12;
const ROUND = 4;
const FEW = 31;
/** Steps of an axis of seconds. */
const CLOCK_STEPS = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
const clockText = (v: number): string => {
  const written = (n: number): string => formatNumber(n, { maximumFractionDigits: 1 });
  if (v === 0) return "0";
  if (v < 1) return `${written(v * 1000)} ms`;
  return v < 60 ? `${written(v)} s` : `${written(v / 60)} min`;
};

const words = ({ quiet, font }: Inks) => ({ color: quiet, fontSize: SIZE, fontFamily: font });
const flat = { axisTick: { show: false }, axisLine: { show: false } };
const ruled = ({ rule }: Inks) => ({ splitLine: { lineStyle: { color: rule } } });
const based = ({ rule }: Inks) => ({ axisTick: { show: false }, axisLine: { lineStyle: { color: rule } } });

function timeOption(chart: TimeChart, axis: ChartAxis, { inks, width }: Drawing): Option {
  const { lines, stacked, limit, write } = chart;
  const bars = lines.filter(({ as }) => !as);
  const plain = lines.filter(({ dashed }) => !dashed).length === 1;
  const drawn = Math.max(0, ...lines.flatMap(({ slots }) => slots.map((v) => v ?? 0)));
  const clock = chart.clock ? (CLOCK_STEPS.find((step) => drawn / step <= 5) ?? 7200) : 0;
  const top = chart.max ?? (clock ? Math.max(clock, Math.ceil(drawn / clock) * clock) : undefined);
  const barWidth = axis.count <= 10 ? (width > 700 ? 56 : 34) : 26;
  return {
    grid: { left: 0, right: 8, top: 10, bottom: 0, containLabel: true },
    xAxis: {
      type: "category",
      data: Array.from({ length: axis.count }, (_, i) => axis.short(i)),
      ...based(inks),
      axisLabel: {
        ...words(inks),
        margin: 10,
        hideOverlap: true,
        ...(axis.named && { interval: axis.named, showMinLabel: true, align: "left" }),
      },
    },
    yAxis: {
      type: "value",
      min: 0,
      max: top,
      ...(clock || chart.max === 100 ? { interval: clock || 25 } : { splitNumber: 4 }),
      ...flat,
      splitLine: { showMaxLine: !limit, lineStyle: { color: inks.rule } },
      axisLabel: {
        ...words(inks),
        formatter: (v: number) => (clock ? clockText(v) : v === 0 ? "0" : limit && v === top ? "" : write(v)),
      },
    },
    series: lines.map((line) => {
      const color = inks.hue[line.hue];
      const base = {
        name: line.name,
        data: line.as ? line.slots : line.slots.map((v) => v || null),
        silent: true,
        emphasis: { disabled: true },
      };
      const rule = limit &&
        line === lines[0] && {
          markLine: {
            silent: true,
            symbol: "none",
            animation: false,
            data: [{ yAxis: limit.at }],
            lineStyle: { color: inks.quiet, type: [6, 4], width: 1.5 },
            label: { ...words(inks), formatter: limit.text, position: "insideStartBottom" },
          },
        };
      if (!line.as) {
        const last = line === bars.at(-1);
        return {
          ...base,
          type: "bar",
          ...(stacked && { stack: "all" }),
          barMaxWidth: barWidth,
          barCategoryGap: axis.count > 48 ? "6%" : "28%",
          barGap: "8%",
          itemStyle: {
            color,
            borderRadius: last || !stacked ? [ROUND, ROUND, 0, 0] : 0,
            ...(stacked && axis.count <= FEW && { borderColor: inks.ground, borderWidth: 1 }),
          },
          ...rule,
        };
      }
      const alone = line.slots.filter((v) => v !== null).length <= 2;
      return {
        ...base,
        type: "line",
        z: line.dashed ? 4 : 3,
        connectNulls: true,
        step: line.as === "steps" ? "end" : false,
        showSymbol: alone,
        symbol: "circle",
        symbolSize: 8,
        lineStyle: { color, width: line.dashed ? 1.5 : 2, type: line.dashed ? [5, 4] : "solid" },
        itemStyle: { color, borderColor: inks.ground, borderWidth: 2 },
        ...((line.as === "area" || (plain && !line.dashed)) && { areaStyle: { color, opacity: 0.12 } }),
        ...rule,
      };
    }),
  };
}

function rankOption(chart: RankChart, { inks, picked }: Drawing): Option {
  const failing = chart.rows.some(({ failed }) => failed);
  const shade = (key: string): number => (picked !== undefined && picked !== key ? 0.35 : 1);
  const bar = { type: "bar", stack: "all", barMaxWidth: 18, silent: true, emphasis: { disabled: true } };
  const end = [0, ROUND, ROUND, 0];
  const label = {
    show: true,
    position: "right",
    distance: 8,
    color: inks.text,
    fontFamily: inks.font,
    fontSize: SIZE,
    fontWeight: 600,
    formatter: ({ dataIndex }: { dataIndex: number }) => chart.write(chart.rows[dataIndex]?.value ?? 0),
  };
  const values = chart.rows.map(({ key, value, failed = 0 }) => ({
    value: value - (failing ? failed : 0),
    itemStyle: { opacity: shade(key), ...(failing && failed ? {} : { borderRadius: end }) },
  }));
  return {
    grid: { left: 0, right: 72, top: 0, bottom: 0, containLabel: true },
    xAxis: { type: "value", min: 0, show: false },
    yAxis: {
      type: "category",
      inverse: true,
      data: chart.rows.map(({ name }) => name),
      ...flat,
      axisLabel: { ...words(inks), color: inks.text, width: 176, overflow: "truncate", interval: 0 },
    },
    series: [
      { ...bar, data: values, itemStyle: { color: inks.hue[1] }, ...(!failing && { label }) },
      ...(failing
        ? [
            {
              ...bar,
              data: chart.rows.map(({ key, failed = 0 }) => ({
                value: failed,
                itemStyle: { opacity: shade(key) },
              })),
              itemStyle: { color: inks.hue.bad, borderRadius: end },
              label,
            },
          ]
        : []),
    ],
  };
}

const columnsOption = ({ names, values }: ColumnsChart, { inks }: Drawing): Option => ({
  grid: { left: 0, right: 8, top: 10, bottom: 0, containLabel: true },
  xAxis: { type: "category", data: names, ...based(inks), axisLabel: { ...words(inks), hideOverlap: true } },
  yAxis: {
    type: "value",
    splitNumber: 4,
    minInterval: 1,
    ...flat,
    ...ruled(inks),
    axisLabel: { ...words(inks), formatter: counted },
  },
  series: [
    {
      type: "bar",
      data: values,
      silent: true,
      emphasis: { disabled: true },
      barCategoryGap: "14%",
      itemStyle: { color: inks.hue[1], borderRadius: [ROUND, ROUND, 0, 0] },
    },
  ],
});

/** Shortest duration drawn: the axis is logarithmic. */
export const SHORTEST_S = 0.1;
const cloudOption = ({ lines }: CloudChart, { inks }: Drawing): Option => ({
  grid: { left: 0, right: 16, top: 10, bottom: 22, containLabel: true },
  xAxis: {
    type: "value",
    min: 0,
    splitNumber: 5,
    name: t("admin:metrics.input_tokens"),
    nameLocation: "middle",
    nameGap: 28,
    nameTextStyle: words(inks),
    ...based(inks),
    ...ruled(inks),
    axisLabel: { ...words(inks), hideOverlap: true, formatter: writeTokens },
  },
  yAxis: {
    type: "log",
    ...flat,
    ...ruled(inks),
    axisLabel: { ...words(inks), formatter: (v: number) => (v < 1 ? clockText(v) : `${counted(v)} s`) },
  },
  series: lines.map(({ name, hue, runs }) => ({
    type: "scatter",
    name,
    silent: true,
    symbolSize: 7,
    data: runs.map((run) => [run.input_tokens, Math.max(SHORTEST_S, run.seconds)]),
    itemStyle: { color: inks.hue[hue], opacity: 0.55 },
  })),
});

export function chartOption(chart: DrawnChart, axis: ChartAxis, drawing: Drawing): Option {
  const animation = drawing.moving
    ? { animationDuration: 280, animationDurationUpdate: 280 }
    : { animation: false };
  switch (chart.kind) {
    case "time":
      return { ...animation, ...timeOption(chart, axis, drawing) };
    case "rank":
      return { ...animation, ...rankOption(chart, drawing) };
    case "columns":
      return { ...animation, ...columnsOption(chart, drawing) };
    case "cloud":
      return { animation: false, ...cloudOption(chart, drawing) };
  }
}
