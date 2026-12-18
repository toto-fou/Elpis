// SPDX-License-Identifier: MIT
/** apps/core/test/turn/turn-body-schema.test.ts — proof of the turn body reader: arbitrary bodies give a typed body or the declared 400, never another throw, and are never changed. */
import { HttpError } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { parseTurnBody } from "../../src/turn/turn-body-schema";

/** The refusals the reader declares, one per malformed field. */
const REFUSALS = new Set([
  "chat_id doit être un texte",
  "messages doit être une liste",
  "thinking_mode doit être un booléen",
  "is_continue doit être un booléen",
  "resumable doit être un booléen",
]);
const KEYS = [
  "chat_id",
  "messages",
  "active_mcp_servers",
  "excluded_tools",
  "pinned_skills",
  "model",
  "connector_id",
  "thinking_mode",
  "is_continue",
  "ephemeral",
  "resumable",
  "sampling_override",
  "image_gen",
  "secrets",
  "ctx_size",
  "__proto__",
  "constructor",
];
/** JSON text of a test value, big integers and non-finite numbers included. */
const text = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    typeof x === "bigint" ? `${x}n` : typeof x === "number" && !Number.isFinite(x) ? String(x) : x,
  ) ?? "undefined";

describe("the turn body reader", () => {
  it("proof: 10,000 arbitrary bodies give a typed body or exactly a declared 400, and are never changed", () => {
    let seed = 5;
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
      () => 2 ** 53 + 2,
      () => 12345678901234567890n,
      () => "",
      () => " c1 ",
      () => "7",
      () => "1_0",
      () => "\u0661\u0662",
      () => [],
      () => ["a", 5, { id: "s" }],
      () => ({}),
      () => ({ temperature: 0.5 }),
    ];
    const pick = (): unknown => values[Math.floor(next() * values.length)]!();
    let refused = 0;
    for (let i = 0; i < 10_000; i++) {
      const body: Record<string, unknown> = {};
      for (const k of KEYS)
        if (next() < 0.25)
          Object.defineProperty(body, k, { value: pick(), enumerable: true, writable: true });
      const before = text(body);
      let r: ReturnType<typeof parseTurnBody> | null = null;
      try {
        r = parseTurnBody(body);
      } catch (e) {
        expect(e).toBeInstanceOf(HttpError);
        expect(e instanceof HttpError ? [e.statusCode, REFUSALS.has(String(e.detail))] : null).toStrictEqual([
          400,
          true,
        ]);
        refused += 1;
      }
      expect(text(body)).toBe(before);
      if (r === null) continue;
      expect(typeof r.chat_id).toBe("string");
      expect(r.chat_id).toBe(r.chat_id.trim());
      expect(Array.isArray(r.messages)).toBe(true);
      for (const l of [r.active_mcp_servers, r.excluded_tools, r.pinned_skills])
        expect(Array.isArray(l)).toBe(true);
      for (const f of [r.thinking_mode, r.is_continue, r.resumable]) expect(typeof f).toBe("boolean");
      for (const k of ["ephemeral", "ctx_size"]) expect(Object.hasOwn(r, k)).toBe(false);
      expect(r.model === null || typeof r.model === "string").toBe(true);
      expect(r.connector_id === null || (Number.isSafeInteger(r.connector_id) && r.connector_id !== 0)).toBe(
        true,
      );
      expect(
        r.sampling_override === null ||
          (typeof r.sampling_override === "object" && !Array.isArray(r.sampling_override)),
      ).toBe(true);
    }
    expect(refused).toBeGreaterThan(1000);
    expect(refused).toBeLessThan(9500);
  });

  it("an unknown field such as ephemeral is dropped, never refused", () => {
    for (const v of [true, false, null, "yes", 3, {}])
      expect(Object.hasOwn(parseTurnBody({ ephemeral: v }), "ephemeral")).toBe(false);
  });
});
