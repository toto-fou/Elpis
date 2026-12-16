// SPDX-License-Identifier: MIT
/** apps/core/src/routines/cron.ts — `validate_cron` (scheduling/routes_cron.py): a 5-field expression validated as an exact mirror of `cronMatches`, 400 otherwise. */
import { cronFields } from "@elpis/common/cron";

import { HttpErrorEn } from "../erreur-bilingue";

/** Bounds per field, in the order of `cronMatches` (day of week: Monday = 1 … Sunday = 7). */
const BOUNDS: readonly (readonly [string, number, number])[] = [
  ["minute", 0, 59],
  ["heure", 0, 23],
  ["jour du mois", 1, 31],
  ["mois", 1, 12],
  ["jour de semaine", 1, 7],
];

/** English field names, for the text returned to the model. */
const EN_NAMES: Readonly<Record<string, string>> = {
  minute: "minute",
  heure: "hour",
  "jour du mois": "day-of-month",
  mois: "month",
  "jour de semaine": "day-of-week",
};

/** `str.partition(sep)`: before and after the FIRST occurrence. */
function partition(s: string, sep: string): [string, string] {
  const i = s.indexOf(sep);
  return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + sep.length)];
}

/** One field, same precedence as the matcher (`/`, then `-`, then `,`, then a bare integer); exact integers (BigInt) for the messages. */
function validateField(token: string, low: number, high: number, field: string): void {
  if (token === "*") return;
  const integer = (raw: string): bigint => {
    const s = raw.trim();
    if (!/^-?[0-9]+$/u.test(s))
      throw new HttpErrorEn(
        400,
        `Champ cron « ${field} » invalide : « ${token} »`,
        `Invalid cron field "${EN_NAMES[field]}": "${token}"`,
      );
    return BigInt(s);
  };
  const inRange = (v: bigint): void => {
    if (v < BigInt(low) || v > BigInt(high))
      throw new HttpErrorEn(
        400,
        `Champ cron « ${field} » hors plage [${low}-${high}] : ${v}`,
        `Cron field "${EN_NAMES[field]}" out of range [${low}-${high}]: ${v}`,
      );
  };
  if (token.includes("/")) {
    const [base, step] = partition(token, "/");
    if (integer(step) < 1n)
      throw new HttpErrorEn(
        400,
        `Champ cron « ${field} » : pas (step) doit être ≥ 1`,
        `Cron field "${EN_NAMES[field]}": step must be >= 1`,
      );
    if (base !== "*") inRange(integer(base));
  } else if (token.includes("-")) {
    const [aText, bText] = partition(token, "-");
    const a = integer(aText);
    const b = integer(bText);
    inRange(a);
    inRange(b);
    if (a > b)
      throw new HttpErrorEn(
        400,
        `Champ cron « ${field} » : plage inversée ${a}-${b}`,
        `Cron field "${EN_NAMES[field]}": reversed range ${a}-${b}`,
      );
  } else if (token.includes(",")) {
    const elements = token.split(",");
    if (elements.some((p) => p === ""))
      throw new HttpErrorEn(
        400,
        `Champ cron « ${field} » : liste malformée`,
        `Cron field "${EN_NAMES[field]}": malformed list`,
      );
    for (const p of elements) inRange(integer(p));
  } else inRange(integer(token));
}

/** The trimmed expression if valid; a pattern the matcher would silently reject gives a 400. */
export function validateCron(expr: string | null | undefined): string {
  const e = (expr || "").trim();
  const parts = cronFields(e);
  if (parts.length !== 5)
    throw new HttpErrorEn(
      400,
      "Expression cron invalide (5 champs requis : min heure jour mois jour-semaine)",
      "Invalid cron expression (5 fields required: minute hour day-of-month month day-of-week)",
    );
  parts.forEach((token, i) => {
    const [field, low, high] = BOUNDS[i] as readonly [string, number, number];
    validateField(token, low, high, field);
  });
  return e;
}
