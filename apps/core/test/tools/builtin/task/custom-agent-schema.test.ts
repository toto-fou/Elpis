// SPDX-License-Identifier: MIT
/** apps/core/test/tools/builtin/task/custom-agent-schema.test.ts — proof of the stored custom agent reader: arbitrary entry lists never throw, are never changed, and read as the declared types, one entry per object. */
import { describe, expect, it } from "vitest";

import { readCustomAgents } from "../../../../src/tools/builtin/task/custom-agent-schema";

const KEYS = [
  "name",
  "description",
  "prompt",
  "tool_categories",
  "mcp_server_ids",
  "max_iters",
  "enabled",
  "read_only",
  "thinking",
  "user_browser_session",
  "__proto__",
  "x",
];
/** JSON text of a test value, big integers and non-finite numbers included. */
const text = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    typeof x === "bigint" ? `${x}n` : typeof x === "number" && !Number.isFinite(x) ? String(x) : x,
  ) ?? "undefined";

describe("stored custom agents", () => {
  it("proof: 10,000 arbitrary lists never throw, are never changed, and read one typed entry per object", () => {
    let seed = 3;
    const next = (): number => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
    const values: (() => unknown)[] = [
      () => null,
      () => true,
      () => false,
      () => 0,
      () => 7,
      () => 1.5,
      () => Number.NaN,
      () => Infinity,
      () => 12345678901234567890n,
      () => "",
      () => "helper",
      () => "on",
      () => "1_0",
      () => [],
      () => ["fs", 5, " id "],
      () => ({}),
    ];
    const pick = (): unknown => values[Math.floor(next() * values.length)]!();
    for (let i = 0; i < 10_000; i++) {
      const entries = Array.from({ length: Math.floor(next() * 4) }, (): unknown => {
        if (next() < 0.15) return pick();
        const o: Record<string, unknown> = {};
        for (const k of KEYS)
          if (next() < 0.5) Object.defineProperty(o, k, { value: pick(), enumerable: true, writable: true });
        return o;
      });
      const before = text(entries);
      const read = readCustomAgents(entries);
      expect(text(entries)).toBe(before);
      expect(read).toHaveLength(
        entries.filter((e) => typeof e === "object" && e !== null && !Array.isArray(e)).length,
      );
      for (const a of read) {
        for (const s of [a.name, a.description, a.prompt]) expect(typeof s).toBe("string");
        expect(Array.isArray(a.tool_categories) && Array.isArray(a.mcp_server_ids)).toBe(true);
        expect(
          a.max_iters === undefined ||
            typeof a.max_iters === "string" ||
            (typeof a.max_iters === "number" && Number.isFinite(a.max_iters)),
        ).toBe(true);
        expect([typeof a.enabled, typeof a.user_browser_session]).toStrictEqual(["boolean", "boolean"]);
        expect(a.read_only === null || typeof a.read_only === "boolean").toBe(true);
        expect(a.thinking === null || ["off", "on", "inherit"].includes(a.thinking)).toBe(true);
      }
    }
  });
});
