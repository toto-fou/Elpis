// SPDX-License-Identifier: MIT
/** apps/core/test/loop/metriques.test.ts — métriques d'un appel LLM (enregistrement : débits, réflexion ⊆ sortie, passe-plats ; les nombres sont finis). */
import "../moteur-environnement";

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import type { Dict } from "@elpis/common";

import { readReportedTimings } from "../../src/llm/usage";
import { calculateMetrics } from "../../src/loop/metriques";
import type { MetricsInput } from "../../src/loop/metriques";

type CountKey =
  | "prompt_tokens"
  | "completion_tokens"
  | "cache_read_input_tokens"
  | "cache_creation_input_tokens"
  | "tool_input_tokens";

interface Meta {
  usage: Partial<Record<CountKey, number>>;
  timings?: unknown;
  model?: string;
  thinking?: string;
  thinking_tokens?: number;
  thinking_tokens_estimated?: boolean;
}

interface Recording {
  default_model: string;
  cases: { meta: Meta; duration: number; value: Dict }[];
}

/** A non-finite number is written in the recording as the text "NaN", "Infinity" or "-Infinity"; read back as the number. */
const NON_FINITE: Record<string, number> = { NaN: Number.NaN, Infinity: Infinity, "-Infinity": -Infinity };

const V = JSON.parse(
  readFileSync(new URL("../vecteurs/boucle-metriques.json", import.meta.url), "utf-8"),
  (key, v: unknown) => (key === "meta" || typeof v !== "string" ? v : (NON_FINITE[v] ?? v)),
) as Recording;

/** The input the final answer builds from a recorded meta: the keys the loop always passes default to their empty value. */
function finalAnswerInput(meta: Meta): MetricsInput {
  const n = (k: CountKey): number => meta.usage[k] ?? 0;
  return {
    usage: {
      prompt_tokens: n("prompt_tokens"),
      completion_tokens: n("completion_tokens"),
      cache_read_input_tokens: n("cache_read_input_tokens"),
      cache_creation_input_tokens: n("cache_creation_input_tokens"),
      tool_input_tokens: n("tool_input_tokens"),
    },
    timings: readReportedTimings(meta.timings),
    model: meta.model ?? V.default_model,
    thinking: meta.thinking ?? "",
    thinking_tokens: meta.thinking_tokens ?? 0,
    thinking_tokens_estimated: meta.thinking_tokens_estimated ?? false,
  };
}

describe("recorded metrics", () => {
  it("every recorded meta gives the recorded metrics, speeds and durations rounded half up", () => {
    expect(V.cases.length).toBeGreaterThan(100);
    for (const c of V.cases) {
      const contexte = `${JSON.stringify(c.meta)} / ${c.duration}`;
      const obtenu = calculateMetrics(finalAnswerInput(c.meta), c.duration);
      expect(obtenu, contexte).toEqual(c.value);
      expect(Object.keys(obtenu), contexte).toEqual(Object.keys(c.value));
    }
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

  it("write speed stays 0 without timings: never the output over the duration of the whole run", () => {
    const m = calculateMetrics(input({ usage: { ...usage, completion_tokens: 10 } }), 4.0);
    expect(m["write_tps"]).toBe(0);
    expect(m["model"]).toBe("m");
  });
});
