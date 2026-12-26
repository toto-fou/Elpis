// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/functions/logic.ts — conditions, and what a value is. */
import { CellError, cellError, compare, MISSING, toNumber, toTruth, VALUE } from "../values";
import { any, caught, num, val, values } from "./arguments";
import type { Argument, Functions } from "./arguments";

/** Truth values of AND and OR: texts and blanks of a range are skipped. */
function truths(args: readonly Argument[]): boolean[] {
  const read = args.flatMap((a) =>
    (a.isBlock ? values([a]).filter((v) => v !== null && typeof v !== "string") : [a.value()]).map(toTruth),
  );
  if (read.length === 0) throw cellError(VALUE);
  return read;
}
/** The code of the error an argument is; null when it is a value. */
function errorIn(args: readonly Argument[]): string | null {
  const value = caught(args, 0);
  return value instanceof CellError ? value.code : null;
}
const isOdd = (args: readonly Argument[]): boolean => Math.trunc(Math.abs(num(args, 0))) % 2 === 1;

export const LOGIC: Functions = {
  IF: (args) => (toTruth(val(args, 0)) ? (any(args, 1) ?? 0) : args.length > 2 ? (any(args, 2) ?? 0) : false),
  IFS: (args) => {
    for (let i = 0; i + 1 < args.length; i += 2) if (toTruth(val(args, i))) return any(args, i + 1);
    throw cellError(MISSING);
  },
  SWITCH: (args) => {
    const value = val(args, 0);
    for (let i = 1; i + 1 < args.length; i += 2)
      if (compare(value, val(args, i)) === 0) return any(args, i + 1);
    if (args.length % 2 === 0) return any(args, args.length - 1);
    throw cellError(MISSING);
  },
  IFERROR: (args) => {
    const value = caught(args, 0);
    return value instanceof CellError ? (any(args, 1) ?? 0) : (value ?? 0);
  },
  IFNA: (args) => {
    const value = caught(args, 0);
    if (!(value instanceof CellError)) return value ?? 0;
    if (value.code !== MISSING) throw value;
    return any(args, 1) ?? 0;
  },
  AND: (args) => truths(args).every(Boolean),
  OR: (args) => truths(args).some(Boolean),
  XOR: (args) => truths(args).filter(Boolean).length % 2 === 1,
  NOT: (args) => !toTruth(val(args, 0)),
  TRUE: () => true,
  FALSE: () => false,
  NA: () => cellError(MISSING),
  ISBLANK: (args) => val(args, 0) === null,
  ISNUMBER: (args) => typeof caught(args, 0) === "number",
  ISTEXT: (args) => typeof caught(args, 0) === "string",
  ISERROR: (args) => errorIn(args) !== null,
  ISNA: (args) => errorIn(args) === MISSING,
  ISERR: (args) => ![null, MISSING].includes(errorIn(args)),
  ISLOGICAL: (args) => typeof caught(args, 0) === "boolean",
  ISNONTEXT: (args) => typeof caught(args, 0) !== "string",
  ISEVEN: (args) => !isOdd(args),
  ISODD: isOdd,
  N: (args) => {
    const value = val(args, 0);
    return typeof value === "string" ? 0 : toNumber(value);
  },
  T: (args) => {
    const value = val(args, 0);
    return typeof value === "string" ? value : "";
  },
};
