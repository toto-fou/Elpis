// SPDX-License-Identifier: MIT
/** packages/mcp-tools/src/json-text.ts — compact JSON text of a value a tool returns or reads, the decoded argument forms included. */

/** `JSON.rawJSON` (Node 21+), absent from TypeScript's declarations. */
function rawJson(text: string): unknown {
  const raw: unknown = Reflect.get(JSON, "rawJSON");
  if (typeof raw !== "function") throw new TypeError("JSON.rawJSON is not available");
  return raw(text);
}

/** JSON text read to be relayed, not inspected: every number is kept as a raw JSON value with its spelling (`2.0`, a long integer), which `jsonText` writes back unchanged. */
export function parseRelayedJson(text: string): unknown {
  return JSON.parse(text, (_key, x: unknown, context?: { source?: string }) =>
    typeof x === "number" && context?.source !== undefined ? rawJson(context.source) : x,
  ) as unknown;
}

/** Compact JSON text of `v`: a member set to `undefined` written `null`, a long integer as its digits, a float wrapper of the "valeurs" decoding as it was written (`1.0`), NaN and ±Infinity `null`; a value without a JSON form (a function) throws. */
export function jsonText(v: unknown): string {
  const text = JSON.stringify(v, (_key, x: unknown) =>
    x === undefined ? null : typeof x === "bigint" ? rawJson(x.toString()) : x,
  ) as string | undefined;
  if (text === undefined) throw new TypeError(`no JSON form for a ${typeof v}`);
  return text;
}
