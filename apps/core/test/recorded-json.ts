// SPDX-License-Identifier: MIT
/** apps/core/test/recorded-json.ts — how a recording writes and reads the numbers JSON cannot hold: NaN, an infinity and -0 as `{"number": "NaN"}`; an integer beyond 2^53 as a `bigint`. */
import { parseJsonLongInts } from "@elpis/common";

const NON_FINITE = new Set(["NaN", "Infinity", "-Infinity", "-0"]);

/** A number JSON cannot write (NaN, an infinity, -0) is recorded as `{"number": "NaN"}`; read back, it is the number again. */
function revive(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(revive);
  if (v === null || typeof v !== "object") return v;
  const entries = Object.entries(v);
  const [first] = entries;
  if (
    entries.length === 1 &&
    first?.[0] === "number" &&
    typeof first[1] === "string" &&
    NON_FINITE.has(first[1])
  )
    return Number(first[1]);
  return Object.fromEntries(entries.map(([k, x]) => [k, revive(x)]));
}

/** Reads a recording: integers beyond 2^53 come back as `bigint`, the numbers JSON cannot write as numbers. */
export function readRecording(text: string): unknown {
  return revive(parseJsonLongInts(text));
}

/** JSON text of a value, written the one way a recording is: a `bigint` as its digits, a whole number beyond 2^53 with an exponent (so it reads back as a number), NaN, an infinity and -0 as `{"number": …}`; object keys in their order. */
export function dump(v: unknown): string {
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "number") {
    if (Number.isNaN(v) || !Number.isFinite(v) || Object.is(v, -0))
      return `{"number":${JSON.stringify(String(v === 0 ? "-0" : v))}}`;
    return Number.isInteger(v) && !Number.isSafeInteger(v) ? v.toExponential() : JSON.stringify(v);
  }
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? "null" : dump(x))).join(",")}]`;
  if (v !== null && typeof v === "object")
    return `{${Object.entries(v)
      .filter(([, x]) => x !== undefined)
      .map(([k, x]) => `${JSON.stringify(k)}:${dump(x)}`)
      .join(",")}}`;
  return JSON.stringify(v) ?? "null";
}
