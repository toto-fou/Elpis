// SPDX-License-Identifier: MIT
/** packages/mcp/test/received-server-schema.test.ts — the check of a personal server as a client sends it: 10,000 seeded entries give the first field whose form no client sends (an independent description of the forms), never a throw, the entry untouched. */
import { describe, expect, it } from "vitest";

import { receivedEntryProblem } from "../src";

const FIELDS = [
  "id",
  "visible",
  "name",
  "type",
  "url",
  "command",
  "auth_mode",
  "auth_user",
  "auth_secret",
  "headers",
  "env",
] as const;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const textOrNothing = (v: unknown): boolean => v === undefined || v === null || typeof v === "string";

/** Whether a client may send this value for this field. */
function accepted(field: (typeof FIELDS)[number], v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (field === "id") return typeof v === "string" || (typeof v === "number" && Number.isFinite(v));
  if (field === "visible") return typeof v === "boolean";
  if (field === "headers" || field === "env")
    return (
      Array.isArray(v) && v.every((p) => isObject(p) && textOrNothing(p["name"]) && textOrNothing(p["value"]))
    );
  return typeof v === "string";
}

function generator(seed: number): () => Record<string, unknown> {
  let state = seed >>> 0;
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const pick = <T>(l: readonly T[]): T => l[Math.floor(next() * l.length)] as T;
  const scalars: unknown[] = [null, true, false, 0, 5, -1, 1.5, Number.NaN, Infinity, "", "x", "http", 10n];
  const pair = (): unknown =>
    next() < 0.7
      ? { name: pick(["X-A", "", null, 5, undefined]), value: pick(["v", "", null, true, undefined]) }
      : pick(scalars);
  const value = (field: string): unknown => {
    const r = next();
    if (r < 0.15) return undefined;
    if ((field === "headers" || field === "env") && r < 0.7)
      return Array.from({ length: Math.floor(next() * 3) }, pair);
    if (field === "visible" && r < 0.6) return next() < 0.5;
    if (r < 0.65) return pick(["", "S", " http ", "a b"]);
    if (r < 0.8) return pick([[], ["a"], {}, { a: 1 }]);
    return pick(scalars);
  };
  return () => {
    const out: Record<string, unknown> = {};
    for (const key of [...FIELDS, "__proto__", "constructor", "has_auth"])
      if (next() < 0.7)
        Object.defineProperty(out, key, {
          value: value(key),
          enumerable: true,
          writable: true,
          configurable: true,
        });
    return out;
  };
}

describe("received personal server check", () => {
  it("10000 entries: the first field a client does not send that way, never a throw, the entry untouched", () => {
    const next = generator(2026);
    let refused = 0;
    for (let i = 0; i < 10000; i++) {
      const entry = next();
      const before = structuredClone(entry);
      const problem = receivedEntryProblem(entry);
      expect(entry).toEqual(before);
      const first = FIELDS.find((f) => Object.hasOwn(entry, f) && !accepted(f, entry[f])) ?? null;
      expect(
        problem,
        JSON.stringify(entry, (_k, v: unknown) => (typeof v === "bigint" ? `${v}n` : v)),
      ).toBe(first);
      if (problem !== null) refused++;
    }
    expect(refused).toBeGreaterThan(100);
    expect(refused).toBeLessThan(9900);
  });

  it("the view a client received comes back accepted", () => {
    expect(
      receivedEntryProblem({
        id: 3,
        name: "Srv",
        type: "http",
        url: "https://x.example/mcp",
        visible: null,
        auth_mode: "bearer",
        auth_user: null,
        has_auth: true,
        headers: [{ name: "X-A", value: "", has_value: true }],
        env: [],
        secret_error: "missing",
      }),
    ).toBeNull();
    expect(receivedEntryProblem({ id: "u", name: "Gone", unreadable: true, position: 0 })).toBeNull();
  });
});
