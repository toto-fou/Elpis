// SPDX-License-Identifier: MIT
/** apps/core/test/context/context-config-schema.test.ts — the context_config.json parser: arbitrary files give a typed view and declared fallbacks, never a throw nor a change of the input; unreadable limits never read as unbounded. */
import { describe, expect, it } from "vitest";

import { BUDGET_DEFAUTS, ContextBudget } from "../../src/context/budget";
import { BUDGET_KEYS, parseContextConfig } from "../../src/context/context-config-schema";
import type { TextNode } from "../../src/context/context-config-schema";

function generator(seed: number): () => unknown {
  let s = seed >>> 0;
  const rnd = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const KEYS = [
    "budgets",
    "tools",
    "tool_gating",
    "errors",
    "system_prompt",
    "compression",
    "context",
    "vision",
    "memory",
    "skills",
    "assembly",
    "result_formatting",
    "gated",
    "enabled",
    "timeout_s",
    "description",
    "file",
    "inline",
    "message",
    "fix",
    "read_file",
    "_comment",
    "__proto__",
    ...BUDGET_KEYS.map(([, key]) => key),
    "tokens_per_char",
    "warn_system_total",
    "fail_on_overrun",
  ];
  const scalar = (): unknown =>
    pick([
      null,
      true,
      false,
      0,
      1,
      -4,
      2.9,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      2 ** 64,
      "",
      "  ",
      "x",
      "5",
      "0.5",
      "nan",
      "inf",
      "false",
      "oui",
      "﻿5",
      "keyword:git",
    ]);
  const value = (depth: number): unknown => {
    const r = rnd();
    if (depth > 3 || r < 0.45) return scalar();
    if (r < 0.6) return Array.from({ length: Math.floor(rnd() * 3) }, () => value(depth + 1));
    const o: Record<string, unknown> = {};
    for (let i = Math.floor(rnd() * 5); i > 0; i--)
      Object.defineProperty(o, pick(KEYS), {
        value: value(depth + 1),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    return o;
  };
  return () => (rnd() < 0.9 ? value(0) : scalar());
}

function deepFreeze<T>(v: T): T {
  if (typeof v === "object" && v !== null) {
    for (const x of Object.values(v)) deepFreeze(x);
    Object.freeze(v);
  }
  return v;
}

const isNode = (n: TextNode): boolean =>
  n.kind === "text"
    ? typeof n.text === "string"
    : (n.file === null || typeof n.file === "string") && (n.inline === null || typeof n.inline === "string");

describe("context_config.json parser", () => {
  it("10,000 arbitrary files: a typed view and declared fallbacks, never a throw nor a change of the input", () => {
    const next = generator(2029);
    for (let i = 0; i < 10_000; i++) {
      const raw = deepFreeze(next());
      const before = JSON.stringify(raw);
      const { view, fallbacks } = parseContextConfig(raw);
      expect(JSON.stringify(raw)).toBe(before);
      expect(Number.isFinite(view.tokensPerChar)).toBe(true);
      expect(
        Number.isSafeInteger(view.warnSystemTotal) && Number.isSafeInteger(view.warnCompressionSummary),
      ).toBe(true);
      expect(typeof view.failOnOverrun === "boolean" && typeof view.gatingEnabled === "boolean").toBe(true);
      for (const [name, key, kind] of BUDGET_KEYS) {
        const v = view.budget[name];
        if (v === undefined) continue;
        expect(kind === "integer" ? Number.isSafeInteger(v) : Number.isFinite(v), key).toBe(true);
      }
      for (const n of view.texts.values()) expect(isNode(n)).toBe(true);
      for (const t of view.tools.values()) {
        expect(typeof t.enabled).toBe("boolean");
        expect(Number.isFinite(t.timeoutS) && t.timeoutS >= 0).toBe(true);
        if (t.description !== null) expect(isNode(t.description)).toBe(true);
      }
      for (const rule of view.gated.values()) expect(typeof rule).toBe("string");
      for (const l of view.errors.values())
        expect(
          (l.message === null || typeof l.message === "string") &&
            (l.fix === null || typeof l.fix === "string"),
        ).toBe(true);
      for (const f of fallbacks)
        expect(typeof f.path === "string" && typeof f.reason === "string").toBe(true);
    }
  });

  it("an unreadable limit of the window budget takes its default, never an unbounded or empty value", () => {
    for (const bad of ["inf", "nan", Number.POSITIVE_INFINITY, Number.NaN, "1e400", true, [], "x"]) {
      const { view } = parseContextConfig({
        budgets: Object.fromEntries(BUDGET_KEYS.map(([, key]) => [key, bad])),
      });
      expect(view.budget, String(bad)).toStrictEqual({});
      const budget = new ContextBudget(view.budget);
      expect(budget.reserveTokens(32_768, 4096)).toBe(
        new ContextBudget(BUDGET_DEFAUTS).reserveTokens(32_768, 4096),
      );
      expect(budget.emitCapMaxTokens).toBe(25_000);
    }
  });

  it("a window size that is not a finite number fails loudly instead of leaving the window unbounded", () => {
    const budget = new ContextBudget();
    for (const n of [Number.POSITIVE_INFINITY, Number.NaN])
      expect(() => budget.reserveTokens(n, 4096)).toThrow(RangeError);
    expect(() => budget.promptBudget(32_768, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => budget.promptBudget(32_768, 4096, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    // A NaN generation cap or overhead reads as none, as in the base (`n || 0`).
    expect(budget.promptBudget(32_768, Number.NaN, Number.NaN)).toBe(budget.promptBudget(32_768, 0, 0));
  });

  it("an integer limit beyond the safe integers takes its default", () => {
    const { view } = parseContextConfig({
      budgets: Object.fromEntries(
        BUDGET_KEYS.filter(([, , kind]) => kind === "integer").map(([, key]) => [key, 2 ** 64]),
      ),
    });
    expect(view.budget).toStrictEqual({});
  });

  it("each key falls back alone", () => {
    const { view, fallbacks } = parseContextConfig({
      budgets: { output_reserve_ratio: "x", keep_recent_msgs: 7 },
    });
    expect(view.budget).toStrictEqual({ keepRecentMsgs: 7 });
    expect(fallbacks).toStrictEqual([
      { path: "budgets.output_reserve_ratio", reason: "expected a finite number; the default applies" },
    ]);
  });

  it("an unreadable tool switch, or a declared tool entry that is not an object, keeps the tool off; an infinite timeout is no override", () => {
    const { view } = parseContextConfig({
      tools: {
        a: { enabled: "nope" },
        b: "off",
        c: { enabled: null },
        d: { timeout_s: "inf" },
        e: { enabled: true },
      },
    });
    expect([...view.tools].map(([n, t]) => [n, t.enabled, t.timeoutS])).toStrictEqual([
      ["a", false, 0],
      ["b", false, 0],
      ["c", false, 0],
      ["d", true, 0],
      ["e", true, 0],
    ]);
  });
});
