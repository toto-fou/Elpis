// SPDX-License-Identifier: MIT
/** packages/office/src/slides/content/items.ts — one item of a slide, as a model writes it: a key figure, a step. */
import type { Tile } from "../../charts/chart";
import { flag, fold, isEmpty, isFields, plainText, rename } from "../../input/fields";
import type { Notes } from "../../input/fields";
import type { Language } from "../../text/language";
import { formatNumber } from "../../text/number";
import type { Step } from "./forms";
import { STEP_FIELDS, TILE_FIELDS } from "./names";

/** Decimals that keep five digits of a number, two at least. */
const decimalsFor = (value: number): number =>
  Math.min(20, Math.max(2, 4 - Math.floor(Math.log10(Math.abs(value) || 1))));

export function readTile(item: unknown, { language, notes }: { language: Language; notes: Notes }): Tile {
  if (!isFields(item)) return { label: "", value: plainText(item), change: "", tone: "neutral", note: "" };
  const { value, label, delta, trend, note, good_is: good, unit } = rename(item, TILE_FIELDS, notes, "kpi: ");
  const written = (v: unknown): string =>
    typeof v === "number"
      ? formatNumber(v, language, decimalsFor(v)) + (isEmpty(unit) ? "" : `\u00a0${plainText(unit)}`)
      : plainText(v);
  const change = typeof delta === "number" && delta > 0 ? `+${written(delta)}` : written(delta);
  const said = fold(trend);
  const rises = ["up", "hausse", "rising"].includes(said) || (!said && /^\s*\+/u.test(change));
  const falls = ["down", "baisse", "falling"].includes(said) || (!said && /^\s*[-−]/u.test(change));
  const better = ["down", "lower", "baisse", "less", "moins"].includes(fold(good)) ? falls : rises;
  return {
    value: isEmpty(value) ? "–" : written(value),
    label: plainText(label),
    change,
    tone: rises || falls ? (better ? "good" : "bad") : "neutral",
    note: plainText(note),
  };
}

export function readStep(item: unknown, notes: Notes): Step {
  if (!isFields(item)) {
    const text = plainText(item).trim();
    const [, date = "", title = ""] = /^([^:–—]{1,24}?)\s*[:–—]\s*(.+)$/u.exec(text) ?? [];
    return { date, title: title || text, text: "", done: false };
  }
  const { date, title, text, done } = rename(item, STEP_FIELDS, notes, "step: ");
  const isDone = flag(done) || ["done", "completed", "fait", "termine", "achieved"].includes(fold(done));
  return { date: plainText(date), title: plainText(title), text: plainText(text), done: isDone };
}
