// SPDX-License-Identifier: MIT
/** apps/core/test/observability/figures.test.ts — figures read from stored cells and usage reports: absent when unreadable, never NaN, never a failed scrape. */
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import { describe, expect, it, vi } from "vitest";

import { storedAmount, storedCount, storedFigure, storedLabel } from "../../src/observability/figures-schema";
import { textePrometheus } from "../../src/observability/prometheus";
import { usageTotals } from "../../src/observability/usage-registre";
import { normalizeUsage } from "../../src/observability/usage-contexte";

describe("storedFigure", () => {
  it.each([
    ["number", 12.5, 12.5],
    ["integer text", " 7 ", 7],
    ["bigint", 2n ** 60n, 2 ** 60],
    ["float wrapper", { valeur: 3 }, 3],
    ["null", null, undefined],
    ["NaN", Number.NaN, undefined],
    ["Infinity", Number.POSITIVE_INFINITY, undefined],
    ["decimal text", "1.5", undefined],
    ["integer text above 2^53", "99999999999999999999", 1e20],
    ["integer text past the doubles", "9".repeat(400), undefined],
    ["boolean", true, undefined],
    ["list", [1], undefined],
  ])("%s", (_name, value, expected) => {
    expect(storedFigure(value, "test")).toBe(expected);
  });

  it("counts and amounts take 0 for an absent figure, labels their fallback", () => {
    expect(storedCount("x")).toBe(0);
    expect(storedCount(-0.5)).toBe(0);
    expect(Object.is(storedCount(-0.5), 0)).toBe(true);
    expect(storedAmount(undefined)).toBe(0);
    expect([
      storedLabel("", "f"),
      storedLabel(5, "f"),
      storedLabel(null, "f"),
      storedLabel("a", "f"),
    ]).toEqual(["f", "5", "f", "a"]);
  });
});

describe("normalizeUsage", () => {
  it("never throws, never mutates, and gives non-negative integers for 10,000 arbitrary values", () => {
    let seed = 42;
    const next = (): number => {
      seed = (seed * 1664525 + 1013904223) % 2 ** 32;
      return seed / 2 ** 32;
    };
    const scalars = [
      null,
      undefined,
      true,
      "12",
      "x",
      "",
      -3,
      4.7,
      Number.NaN,
      Infinity,
      2n ** 70n,
      [],
      {},
      "١٢",
    ];
    const keys = [
      "prompt_tokens",
      "completion_tokens",
      "cache_read_input_tokens",
      "tool_input_tokens",
      "__proto__",
    ];
    for (let i = 0; i < 10_000; i++) {
      const pick = (): unknown => scalars[Math.floor(next() * scalars.length)];
      const details: unknown = next() < 0.5 ? { reasoning_tokens: pick() } : pick();
      const raw: Record<string, unknown> = Object.fromEntries(keys.map((k) => [k, pick()]));
      raw["completion_tokens_details"] = details;
      const before = JSON.stringify(raw, (_k, v: unknown) => (typeof v === "bigint" ? String(v) : v));
      const input: unknown = next() < 0.1 ? pick() : raw;
      const report = normalizeUsage(input);
      for (const n of Object.values(report)) expect(Number.isSafeInteger(n) && n >= 0).toBe(true);
      expect(JSON.stringify(raw, (_k, v: unknown) => (typeof v === "bigint" ? String(v) : v))).toBe(before);
    }
  });
});

describe("a figure that does not read never fails a report", () => {
  it("usage totals and the scrape text carry no NaN when every cell is unreadable", async () => {
    const t = ouvrirBaseDeTest("sqlite");
    try {
      await initialiserBase(t.base);
      const bad = vi.spyOn(t.base, "valeurs").mockResolvedValue([[Number.NaN, "abc", { x: 1 }, "abc"]]);
      const texte = await textePrometheus({
        base: t.base,
        systeme: {
          virtualMemory: () => ({ total: 8, available: 4, percent: 50, used: 4 }) as never,
          diskUsage: () => ({ total: 10, used: 2, free: 8, percent: 20 }) as never,
        },
        cpuPourcent: () => 1,
        echantillons: [],
        pid: 1,
        santeLlm: async () => ({ server_reachable: true, kv_cache: { used: "abc", total: 10 } }),
      });
      bad.mockRestore();
      expect(texte).not.toMatch(/NaN|None|undefined/u);
      expect(texte).toContain("# TYPE elpis_users_total gauge");
      expect(texte).not.toMatch(/^elpis_users_total /mu);
      vi.spyOn(t.base, "get").mockResolvedValue({
        turns: "abc",
        input_tokens: Number.NaN,
        output_tokens: {},
      });
      const totals = await usageTotals(t.base, 0);
      expect(totals["total_tokens"]).toBe(0);
      expect(totals["response_tokens"]).toBe(0);
    } finally {
      vi.restoreAllMocks();
      await t.fermer();
    }
  });
});

describe("reasoning tokens are read wherever an engine reports them", () => {
  it.each([
    [
      "flat key (compression endpoint)",
      { prompt_tokens: 800, completion_tokens: 120, reasoning_tokens: 30 },
      30,
    ],
    [
      "completion details (SGLang, vLLM, OpenAI)",
      { completion_tokens: 90, completion_tokens_details: { reasoning_tokens: 25 } },
      25,
    ],
    [
      "output details (Responses style)",
      { input_tokens: 70, output_tokens: 80, output_tokens_details: { reasoning_tokens: 40 } },
      40,
    ],
    ["none reported", { prompt_tokens: 5, completion_tokens: 6 }, 0],
  ])("%s", (_name, report, thinking) => {
    expect(normalizeUsage(report).thinking_tokens).toBe(thinking);
  });
});

describe("a null cell keeps its base reading in the scrape", () => {
  it("counts 0, ages -1", async () => {
    const t = ouvrirBaseDeTest("sqlite");
    try {
      await initialiserBase(t.base);
      vi.spyOn(t.base, "valeurs").mockResolvedValue([[null]]);
      const texte = await textePrometheus({
        base: t.base,
        systeme: {
          virtualMemory: () => ({ total: 8, available: 4, percent: 50, used: 4 }) as never,
          diskUsage: () => ({ total: 10, used: 2, free: 8, percent: 20 }) as never,
        },
        cpuPourcent: () => 1,
        echantillons: [],
        pid: 1,
        santeLlm: async () => ({}),
      });
      expect(texte).toContain("\nelpis_users_total 0\n");
      expect(texte).toContain("\nelpis_avg_tps 0\n");
      expect(texte).toContain("\nelpis_maintenance_last_run_seconds -1\n");
    } finally {
      vi.restoreAllMocks();
      await t.fermer();
    }
  });
});
