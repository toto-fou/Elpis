// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/measure-rows.ts — console: rows ready to draw (name, figure, curve, peak) and tables of a breakdown, from what the server measured. */
import type { MetricsDimension, MetricsMeasure, MetricsSeries } from "@elpis/contracts";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { glued, highest, NO_FIGURE, slotDate, weekday } from "./figures";
import type { Figure, Slots } from "./figures";
import { failureState, helpOf } from "./measures";
import type { Measure } from "./measures";

export interface Curve {
  /** Bars for what is counted, a line for a level. */
  readonly kind: "bars" | "line";
  readonly slots: Slots;
  /** Part of each bar that failed. */
  readonly failed?: Slots | undefined;
  readonly max: number;
  readonly failure: boolean;
}

export interface Row {
  readonly id: string;
  readonly name: string;
  readonly help?: string | undefined;
  readonly curve: Curve;
  /** Its figure in a slot, over the whole period without one. */
  read(slot: number | null): Figure;
  /** Whether that figure is to watch. */
  state(slot: number | null): "" | "warn" | "down";
  readonly peak: { readonly slot: number; readonly text: string } | null;
}

interface Source {
  readonly name: string;
  readonly help?: string | undefined;
  readonly kind: Curve["kind"];
  readonly total: number | null;
  readonly slots: Slots;
  readonly failed?: Slots | undefined;
  readonly max?: number | undefined;
  readonly failure?: boolean | undefined;
  write(v: number, slot: number | null): Figure;
  state?(slot: number | null): "" | "warn" | "down";
}

/** Units short enough to follow a peak. */
const SHORT_UNITS = new Set(["k", "M", "%", "ms", "s", "min", "h"]);

export function rowOf(id: string, s: Source): Row {
  const best = highest(s.slots);
  const slot = s.slots.indexOf(best);
  const [value, unit] = best > 0 ? s.write(best, slot) : NO_FIGURE;
  const [short = ""] = unit.split(" ", 1);
  return {
    id,
    name: s.name,
    help: s.help,
    curve: {
      kind: s.kind,
      slots: s.slots,
      failed: s.failed,
      max: s.max ?? best,
      failure: s.failure ?? false,
    },
    read: (at) => {
      const v = at === null ? s.total : (s.slots[at] ?? null);
      return v === null ? NO_FIGURE : s.write(v, at);
    },
    state: (at) => s.state?.(at) ?? "",
    peak: best > 0 ? { slot, text: glued([value, SHORT_UNITS.has(short) ? short : ""]) } : null,
  };
}

const NOTHING = { total: null, slots: [] } as const;

/** Row of a measure over a period. */
export function measureRow(m: Measure, o: MetricsSeries): Row {
  const own = o.measures[m.id] ?? NOTHING;
  const at = (slot: number | null, id: MetricsMeasure): number | null => {
    const measured = o.measures[id];
    return (slot === null ? measured?.total : measured?.slots[slot]) ?? null;
  };
  return rowOf(m.id, {
    name: t(m.text),
    help: helpOf(m, o),
    kind: m.level ? "line" : "bars",
    total: own.total,
    slots: own.slots,
    max: m.max?.(o),
    failure: m.failure,
    write: (v, slot) => m.format(v, (id) => at(slot, id), o),
    state: (slot) => (m.of ? failureState(at(slot, m.id), at(slot, m.of)) : ""),
  });
}

// ── Breakdowns ──────────────────────────────────────────────────────────────

export interface Cell {
  readonly text: string;
  readonly failure?: boolean;
}

export interface TableRow {
  readonly key: string;
  readonly name: string;
  readonly title: string;
  readonly cells: readonly Cell[];
}

const ORIGINS: Readonly<Record<string, TextKey>> = {
  chat: "admin:origins.chat",
  subagent: "admin:origins.subagent",
  routine: "admin:origins.routine",
  compaction: "admin:origins.compaction",
  title: "admin:origins.title",
  image: "admin:origins.image",
};
export const originName = (origin: string): string => t(ORIGINS[origin] ?? "admin:origins.other");
/** Origins whose name holds every word of a search. */
export const originsNamed = (matches: (name: string) => boolean): string[] =>
  Object.keys(ORIGINS).filter((origin) => matches(originName(origin)));

/** Name of what a breakdown or a filter keeps to. */
export function dimensionName(by: MetricsDimension, key: string, label: string): string {
  if (by === "origin") return originName(key);
  if (label) return label;
  if (by === "user")
    return key ? t("admin:metrics.deleted_account", { id: key }) : t("admin:metrics.no_account");
  return t("admin:metrics.unknown");
}

export interface HourRow {
  readonly name: string;
  /** Tokens of each hour, `share` of the most there are in one. */
  readonly cells: readonly { readonly value: number; readonly share: number }[];
}

/** Tokens by hour of the day, a row for each day of the week. */
export function hourRows({ slots, measures }: MetricsSeries): HourRow[] {
  const rows = new Map<number, { name: string; hours: number[] }>();
  slots.forEach((stamp, i) => {
    const day = (slotDate(stamp).getUTCDay() + 6) % 7;
    const row = rows.get(day) ?? { name: weekday(stamp), hours: Array<number>(24).fill(0) };
    row.hours[i % 24]! += measures.tokens?.slots[i] ?? 0;
    rows.set(day, row);
  });
  const best = Math.max(...[...rows.values()].flatMap(({ hours }) => hours), 1);
  return [...rows]
    .sort(([a], [b]) => a - b)
    .map(([, { name, hours }]) => ({
      name,
      cells: hours.map((value) => ({ value, share: value / best })),
    }));
}
