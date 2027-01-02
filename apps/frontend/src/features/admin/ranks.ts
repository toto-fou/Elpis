// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/ranks.ts — console › Metrics: accounts, origins, models and tools by their use over the last month, or over an older period: the choices of the filters, and the colour each one keeps on every chart. */
import { METRICS_DIMENSIONS } from "@elpis/contracts";
import type { MetricsDimension, MetricsMeasure } from "@elpis/contracts";
import { shallowRef } from "vue";

import { TODAY } from "./activity";
import type { Activity, Kept, Span } from "./activity";
import { hueOf } from "./charts";
import type { Hue } from "./charts";
import { dimensionName } from "./measure-rows";

const RANKED: Readonly<Record<MetricsDimension, MetricsMeasure>> = {
  user: "tokens",
  origin: "replies",
  model: "tokens",
  tool: "calls",
};
const DAYS = 30;
const READ = 200;
/** Time after which newcomers are looked for. */
const FRESH_MS = 5 * 60_000;
/** Those with a colour of their own; the others are drawn together. */
const COLOURED = 5;

export function createRanks({ readSplit }: Pick<Activity, "readSplit">) {
  const ranks = shallowRef<Readonly<Partial<Record<MetricsDimension, readonly Kept[]>>>>({});
  let known: { readonly of: string; readonly at: number; readonly done: Promise<boolean> } | null = null;
  /** `kept`: those known hold their place, and their colour. */
  async function read(span: Span, kept: typeof ranks.value): Promise<boolean> {
    const found = await Promise.all(
      METRICS_DIMENSIONS.map(async (by) => {
        const split = await readSplit(span, by, [RANKED[by]], {
          limit: READ,
        });
        const names = split?.rows.map(({ key, label }) => ({
          value: key,
          name: dimensionName(by, key, label),
        }));
        const before = kept[by] ?? [];
        const isNew = (name: Kept): boolean => !before.some(({ value }) => value === name.value);
        return [by, names && [...before, ...names.filter(isNew)]] as const;
      }),
    );
    if (found.some(([, names]) => !names)) return false;
    ranks.value = Object.fromEntries(found);
    return true;
  }
  /** Those of a period; an answer that did not come is asked for again. */
  async function load({ days, ago }: Span): Promise<boolean> {
    const span: Span = { ...TODAY, step: "day", ...(ago < DAYS ? { days: DAYS } : { days, ago }) };
    const of = `${span.days} ${span.ago}`;
    if (known?.of !== of || Date.now() - known.at > FRESH_MS)
      known = { of, at: Date.now(), done: read(span, known?.of === of ? ranks.value : {}) };
    const asked = known;
    const done = await asked.done;
    if (!done && known === asked) known = null;
    return done;
  }
  const of = (by: MetricsDimension): readonly Kept[] => ranks.value[by] ?? [];
  /** Its place; after all the others when it has none. */
  const placeOf = (by: MetricsDimension, key: string): number => {
    const at = of(by).findIndex(({ value }) => value === key);
    return at < 0 ? Infinity : at;
  };
  return {
    load,
    of,
    placeOf,
    hue: (by: MetricsDimension, key: string): Hue => hueOf(placeOf(by, key)),
    /** Those drawn apart. */
    coloured: (by: MetricsDimension): string[] =>
      of(by)
        .slice(0, COLOURED)
        .map(({ value }) => value),
  };
}
export type Ranks = ReturnType<typeof createRanks>;
