// SPDX-License-Identifier: MIT
/** packages/config/test/context-config-schema.test.ts — the context_config.json parser: arbitrary files give a typed, frozen view and declared fallbacks, never a throw nor a change of the input; unreadable limits never read as unbounded; switches, entries and gates as documented; the forms both apps agree on. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { readJsonFile } from "../src/brut";
import { UNREADABLE } from "../src/config-file-schema";
import {
  BUDGET_DEFAUTS,
  parseContextConfig,
  toolsSwitchedOff,
  windowBudget,
} from "../src/context-config-schema";
import type { TextNode } from "../src/context-config-schema";
import { AGREED, AGREEMENT_FILES, AGREEMENT_TOOLS } from "./context-config-agreement";

const DIR = mkdtempSync(path.join(tmpdir(), "context-config-schema-"));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));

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
    "output_reserve_ratio",
    "keep_recent_msgs",
    "emit_cap_min_tokens",
    "head_split",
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

function deeplyFrozen(v: unknown): boolean {
  if (typeof v !== "object" || v === null) return true;
  return Object.isFrozen(v) && Object.values(v).every(deeplyFrozen);
}

const isNode = (n: TextNode | undefined): boolean =>
  n === undefined ||
  (n.kind === "text"
    ? typeof n.text === "string"
    : (n.file === null || typeof n.file === "string") && (n.inline === null || typeof n.inline === "string"));

describe("context_config.json parser", () => {
  it("10,000 arbitrary files: a typed, deep-frozen view and declared fallbacks, never a throw nor a change of the input", () => {
    const next = generator(2029);
    for (let i = 0; i < 10_000; i++) {
      const raw = deepFreeze(next());
      const before = JSON.stringify(raw);
      const { file, fallbacks } = parseContextConfig(raw);
      expect(JSON.stringify(raw)).toBe(before);
      expect(deeplyFrozen(file)).toBe(true);
      const b = file.budgets;
      for (const n of [b.tokens_per_char, ...Object.values(windowBudget(file))])
        expect(Number.isFinite(n)).toBe(true);
      for (const n of [
        b.warn_system_total,
        b.warn_compression_summary,
        b.keep_recent_msgs,
        b.emit_cap_min_tokens,
      ])
        expect(Number.isSafeInteger(n)).toBe(true);
      expect(typeof b.fail_on_overrun === "boolean" && typeof file.tool_gating.enabled === "boolean").toBe(
        true,
      );
      for (const n of [file.system_prompt, file.compression.system_prompt, file.context.sandbox_prefix])
        expect(isNode(n)).toBe(true);
      for (const t of Object.values(file.tools)) {
        expect(typeof t.enabled).toBe("boolean");
        expect(Number.isFinite(t.timeout_s) && t.timeout_s >= 0).toBe(true);
        expect(isNode(t.description)).toBe(true);
      }
      const gated = file.tool_gating.gated;
      if (gated !== UNREADABLE)
        for (const rule of Object.values(gated))
          expect(typeof rule === "string" || rule === UNREADABLE).toBe(true);
      for (const l of Object.values(file.errors))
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
      const keys = [
        "output_reserve_ratio",
        "output_reserve_min",
        "reserve_ceiling_ratio",
        "keep_recent_msgs",
        "emit_cap_min_tokens",
        "emit_cap_ratio",
        "emit_cap_max_tokens",
        "sanitize_tool_max_tokens",
        "head_split",
      ];
      const { file } = parseContextConfig({ budgets: Object.fromEntries(keys.map((k) => [k, bad])) });
      expect(windowBudget(file), String(bad)).toStrictEqual(BUDGET_DEFAUTS);
    }
    expect(BUDGET_DEFAUTS.emitCapMaxTokens).toBe(25_000);
  });

  it("an integer limit beyond the safe integers takes its default", () => {
    const { file } = parseContextConfig({
      budgets: { keep_recent_msgs: 2 ** 64, emit_cap_min_tokens: 1e20 },
    });
    expect([file.budgets.keep_recent_msgs, file.budgets.emit_cap_min_tokens]).toStrictEqual([16, 2400]);
  });

  it("each key falls back alone, traced by its path and reason", () => {
    const { file, fallbacks } = parseContextConfig({
      budgets: { output_reserve_ratio: "x", keep_recent_msgs: 7 },
    });
    expect([file.budgets.output_reserve_ratio, file.budgets.keep_recent_msgs]).toStrictEqual([0.18, 7]);
    expect(fallbacks).toStrictEqual([
      { path: "budgets.output_reserve_ratio", reason: "expected a number", restrictive: false },
    ]);
  });

  it("a switch: an absent `enabled` is on; null and blank are off; an unreadable value is off; an entry that is a boolean form is the switch", () => {
    const { file, fallbacks } = parseContextConfig({
      tools: {
        absent: {},
        nul: { enabled: null },
        blank: { enabled: " " },
        word: { enabled: "off" },
        odd: { enabled: "nope", timeout_s: "inf" },
        on: true,
        off: false,
        oui: "oui",
        text: "x",
        list: [],
        unset: null,
        _tool: { enabled: false },
        _comment: "not a tool",
      },
    });
    expect(Object.entries(file.tools).map(([n, t]) => [n, t.enabled, t.timeout_s])).toStrictEqual([
      ["absent", true, 0],
      ["nul", false, 0],
      ["blank", false, 0],
      ["word", false, 0],
      ["odd", false, 0],
      ["on", true, 0],
      ["off", false, 0],
      ["oui", true, 0],
      ["text", false, 0],
      ["list", false, 0],
      ["_tool", false, 0],
    ]);
    expect(fallbacks.map((f) => f.reason)).toStrictEqual([
      "expected a boolean",
      "expected a number",
      "expected an object or a boolean; the tool is off",
      "expected an object or a boolean; the tool is off",
    ]);
  });

  it("an unreadable gate keeps gated what it would gate", () => {
    const rules = parseContextConfig({
      tool_gating: { gated: { git: 5, fs: "keyword:file", _c: "note", n: null } },
    });
    expect(rules.file.tool_gating.gated).toStrictEqual({ git: UNREADABLE, fs: "keyword:file" });
    expect(parseContextConfig({ tool_gating: { gated: ["git"] } }).file.tool_gating.gated).toBe(UNREADABLE);
    expect(parseContextConfig({ tool_gating: { gated: null } }).file.tool_gating.gated).toStrictEqual({});
  });
});

describe("the forms both apps agree on", () => {
  it("the parser's switch set and floor of each file", () => {
    const read = AGREEMENT_FILES.map(([label, text], i) => {
      const file = path.join(DIR, `agreement-${i}.json`);
      writeFileSync(file, text);
      const view = parseContextConfig(readJsonFile(file)).file;
      const off = [...toolsSwitchedOff(view)].filter((n) => AGREEMENT_TOOLS.includes(n)).sort();
      return [label, { off, cap: view.budgets.emit_cap_min_tokens }] as const;
    });
    expect(Object.fromEntries(read)).toStrictEqual(AGREED);
  });
});
