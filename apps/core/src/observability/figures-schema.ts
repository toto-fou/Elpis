// SPDX-License-Identifier: MIT
/** apps/core/src/observability/figures-schema.ts — the figures of the usage and metrics tables and of usage reports: a count, an amount or a label read from a stored cell; one that does not read is absent, with one throttled trace, never a failed report. */
import { integerFromText, warnThrottled } from "@elpis/common";
import { z } from "zod";

/** A float as the JSON decoder wraps it (`{ valeur }`): the number it holds. */
function wrappedFloat(v: unknown): number | undefined {
  return typeof v === "object" && v !== null && "valeur" in v && typeof v.valeur === "number"
    ? v.valeur
    : undefined;
}

/** A figure: a finite number, a bigint (an integer above 2^53 read by the database layer), a float wrapper, or integer text written with ASCII digits (past 2^53, the nearest double). */
const figureSchema = z.union([
  z.number().transform((n) => n),
  z.bigint().transform((n) => Number(n)),
  z.custom<object>((v) => wrappedFloat(v) !== undefined).transform((f) => wrappedFloat(f) ?? 0),
  z.string().transform((s, ctx) => {
    const n = integerFromText(s, { unbounded: true });
    if (n !== undefined) return n;
    ctx.addIssue({ code: "custom", message: "expected integer text", input: s });
    return z.NEVER;
  }),
]);

class UnreadableFigure extends Error {
  override name = "UnreadableFigure";
}

/** The figure `v` holds, `undefined` when it holds none (`null`, `undefined`) or none that reads (traced once a minute per `what`, never with the value). */
export function storedFigure(v: unknown, what: string): number | undefined {
  if (v === null || v === undefined) return undefined;
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const parsed = figureSchema.safeParse(v);
  if (parsed.success && Number.isFinite(parsed.data)) return parsed.data;
  warnThrottled(`[observability] unreadable ${what}`, new UnreadableFigure(what));
  return undefined;
}

/** A count: the integer part of the figure, 0 when absent. */
export function storedCount(v: unknown, what = "count"): number {
  return (Math.trunc(storedFigure(v, what) ?? 0) || 0) + 0;
}

/** An amount: the figure, 0 when absent. */
export function storedAmount(v: unknown, what = "amount"): number {
  return storedFigure(v, what) ?? 0;
}

/** A label: non-empty text as it is, a finite number as its digits, `fallback` for anything else. */
export function storedLabel(v: unknown, fallback: string): string {
  if (typeof v === "string") return v === "" ? fallback : v;
  if ((typeof v === "number" && Number.isFinite(v)) || typeof v === "bigint") return String(v);
  return fallback;
}
