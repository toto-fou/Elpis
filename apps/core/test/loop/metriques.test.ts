// SPDX-License-Identifier: MIT
/** apps/core/test/loop/metriques.test.ts — métriques d'un appel LLM (vecteurs Python : débits, réflexion ⊆ sortie, passe-plats, entrées hostiles). */
import "../moteur-environnement";

import { describe, expect, it } from "vitest";

import type { Dict } from "@elpis/common";

import { readReportedTimings, readReportedUsage } from "../../src/llm/usage";
import { calculateMetrics } from "../../src/loop/metriques";
import type { MetricsInput } from "../../src/loop/metriques";
import { decoder, lireVecteurs } from "../vecteurs-moteur";

interface Vecteurs {
  modele_defaut: string;
  cas: ({ meta: unknown; duree: number } & ({ valeur: unknown } | { erreur: string }))[];
}

const V = lireVecteurs<Vecteurs>("boucle-metriques");

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const SORTIE_KEYS = new Set([
  "usage",
  "timings",
  "model",
  "thinking",
  "thinking_tokens",
  "thinking_tokens_estimated",
]);
const TIMING_KEYS = [
  "prompt_n",
  "predicted_n",
  "cache_n",
  "prompt_ms",
  "predicted_ms",
  "prompt_per_token_ms",
  "predicted_per_token_ms",
];
const COUNT_KEYS = [
  "prompt_tokens",
  "completion_tokens",
  "cache_read_input_tokens",
  "cache_creation_input_tokens",
  "tool_input_tokens",
] as const;

/** The input the final answer builds, from a recorded meta (the keys the loop always passes default to their empty value); `null` for a meta the loop never builds (malformed values, keys it never passes, a declared reasoning to read from the usage). */
function sortieInput(meta: unknown): MetricsInput | null {
  if (!isRecord(meta) || Object.keys(meta).some((k) => !SORTIE_KEYS.has(k))) return null;
  const { usage, timings, model = V.modele_defaut, thinking = "", thinking_tokens: measured = 0 } = meta;
  const estimated = meta["thinking_tokens_estimated"] ?? false;
  if (!isRecord(usage) || typeof model !== "string" || typeof thinking !== "string") return null;
  if (!isCount(measured) || typeof estimated !== "boolean") return null;
  if (timings !== undefined && !isRecord(timings)) return null;
  if (
    isRecord(timings) &&
    Object.entries(timings).some(([k, v]) => TIMING_KEYS.includes(k) && typeof v !== "number")
  )
    return null;
  if (COUNT_KEYS.some((k) => usage[k] !== undefined && !isCount(usage[k]))) return null;
  if (Object.keys(usage).some((k) => !(COUNT_KEYS as readonly string[]).includes(k))) return null;
  if (meta["thinking_tokens"] === undefined && readReportedUsage(usage).reasoning !== null) return null;
  const n = (k: (typeof COUNT_KEYS)[number]): number => (usage[k] === undefined ? 0 : Number(usage[k]));
  return {
    usage: {
      prompt_tokens: n("prompt_tokens"),
      completion_tokens: n("completion_tokens"),
      cache_read_input_tokens: n("cache_read_input_tokens"),
      cache_creation_input_tokens: n("cache_creation_input_tokens"),
      tool_input_tokens: n("tool_input_tokens"),
    },
    timings: readReportedTimings(timings),
    model,
    thinking,
    thinking_tokens: measured,
    thinking_tokens_estimated: estimated,
  };
}

describe("recorded calculate_metrics vectors", () => {
  it("same metrics for every meta the final answer builds; the others are retired", () => {
    expect(V.cas.length).toBeGreaterThan(500);
    let replayed = 0;
    // Retired: a speed or a duration exactly halfway between two roundings (12.25, 1.125): toFixed rounds it up, Python's round() to even.
    const ties = new Set([5, 25, 45, 65, 105, 125, 602, 603, 604, 605]);
    for (const [i, c] of V.cas.entries()) {
      if (ties.has(i)) continue;
      // Retired: recorded errors (TypeError, ValueError, ZeroDivisionError on malformed values) and metas the loop never builds.
      const input = "valeur" in c ? sortieInput(c.meta) : null;
      if (input === null || !("valeur" in c)) continue;
      replayed += 1;
      const contexte = `${JSON.stringify(c.meta)} / ${c.duree}`;
      const obtenu = calculateMetrics(input, c.duree);
      const attendu = decoder(c.valeur) as Dict;
      // Retired fields: the loop sets the finish and truncation flags itself.
      for (const k of ["finish_reason", "truncated", "truncated_in_think"]) delete attendu[k];
      const sans = { ...obtenu };
      for (const k of ["finish_reason", "truncated", "truncated_in_think"]) delete sans[k];
      expect(sans, contexte).toEqual(attendu);
      expect(Object.keys(sans), contexte).toEqual(Object.keys(attendu));
    }
    expect(replayed).toBeGreaterThan(40);
  });
});

describe("metrics of the final answer", () => {
  const usage = {
    prompt_tokens: 1000,
    completion_tokens: 800,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
    tool_input_tokens: 0,
  };
  const input = (over: Partial<MetricsInput> = {}): MetricsInput => ({
    usage,
    timings: readReportedTimings(undefined),
    model: "m",
    thinking: "",
    thinking_tokens: 0,
    thinking_tokens_estimated: false,
    ...over,
  });

  it("output splits into thinking and answer, input does not move", () => {
    const m = calculateMetrics(input({ thinking_tokens: 600, thinking_tokens_estimated: true }), 1.0);
    expect([m["output_tokens"], m["thinking_tokens"], m["response_tokens"], m["input_tokens"]]).toEqual([
      800, 600, 200, 1000,
    ]);
    expect(m["thinking_tokens_estimated"]).toBe(true);
  });

  it("without a measure all the output is answer; an absurd measure is capped by the output", () => {
    const sans = calculateMetrics(
      input({ usage: { ...usage, prompt_tokens: 10, completion_tokens: 90 } }),
      1.0,
    );
    expect([sans["thinking_tokens"], sans["response_tokens"], sans["thinking_tokens_estimated"]]).toEqual([
      0,
      90,
      false,
    ]);
    const borne = calculateMetrics(
      input({ usage: { ...usage, prompt_tokens: 10, completion_tokens: 40 }, thinking_tokens: 999 }),
      1.0,
    );
    expect([borne["thinking_tokens"], borne["response_tokens"]]).toEqual([40, 0]);
  });

  it("the tools share of the input and the cache counts show when above 0", () => {
    const m = calculateMetrics(input({ usage: { ...usage, tool_input_tokens: 1200 } }), 1.0);
    expect(m["tool_input_tokens"]).toBe(1200);
    expect(m).not.toHaveProperty("cache_read_input_tokens");
  });

  it("read speed from the per-token duration, else count over duration; null and zero fall through", () => {
    const t = (timings: unknown): number =>
      Number(calculateMetrics(input({ timings: readReportedTimings(timings) }), 1.0)["read_tps"]);
    expect(t({ prompt_per_token_ms: 0.5, prompt_ms: 999, prompt_n: 1 })).toBe(2000);
    expect(t({ prompt_per_token_ms: 0, prompt_ms: 100, prompt_n: 10 })).toBe(100);
    expect(t({ prompt_per_token_ms: null, prompt_ms: 100, prompt_n: 10 })).toBe(100);
    expect(t({ prompt_ms: 100 })).toBe(0);
    expect(t({ prompt_ms: 0, prompt_n: 10 })).toBe(0);
  });

  it("write speed falls back to output over duration when the server gives no timings", () => {
    const m = calculateMetrics(input({ usage: { ...usage, completion_tokens: 10 } }), 4.0);
    expect(m["write_tps"]).toBe(2.5);
    expect(m["model"]).toBe("m");
  });
});
