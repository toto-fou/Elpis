// SPDX-License-Identifier: MIT
/** apps/core/test/llm/providers/debit-morceaux.test.ts — débit lu à chaque morceau du flux : timings de llama.cpp (temps du moteur), usage continu de vLLM et SGLang (temps mesuré depuis le premier delta), usage final seul d'une API distante ; jamais d'estimation. */
import "../../moteur-environnement";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { consumeLlamaSse } from "../../../src/llm/providers/llamacpp";
import { readDecodeProgress } from "../../../src/llm/usage";
import type { DecodeProgress } from "../../../src/llm/usage";
import { ThinkTagSplitter } from "../../../src/loop/balises-flux";

let horloge = 0;

beforeEach(() => {
  vi.spyOn(performance, "now").mockImplementation(() => horloge);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const morceau = (o: Record<string, unknown>): string => `data: ${JSON.stringify(o)}`;
const delta = (texte: string, extra: Record<string, unknown> = {}): string =>
  morceau({ choices: [{ index: 0, delta: { content: texte } }], ...extra });

/** Lit `lignes` ; chacune arrive à son instant (ms) : le débit vu à chaque morceau. */
async function lire(lignes: readonly [number, string][]): Promise<DecodeProgress[]> {
  const vus: DecodeProgress[] = [];
  await consumeLlamaSse(
    {
      async *aiterLines() {
        for (const [a, l] of lignes) {
          horloge = a;
          yield l;
        }
      },
      aclose: () => Promise.resolve(),
    },
    {
      tagSplitter: new ThinkTagSplitter(),
      reqId: "r1",
      userId: "u",
      onDecodeProgress: (d) => void vus.push(d),
    },
  );
  return vus;
}

describe("débit à chaque morceau", () => {
  it("llama.cpp : jetons et durée de décodage du moteur, morceau par morceau", async () => {
    const vus = await lire([
      [1000, delta("Bon", { timings: { predicted_n: 1, predicted_ms: 20 } })],
      [1500, delta("jour", { timings: { predicted_n: 2, predicted_ms: 45.5 } })],
      [
        1600,
        morceau({
          choices: [],
          usage: { completion_tokens: 2 },
          timings: { predicted_n: 2, predicted_ms: 45.5 },
        }),
      ],
    ]);
    expect(vus).toEqual([
      { tokens: 1, ms: 20, source: "engine" },
      { tokens: 2, ms: 45.5, source: "engine" },
      { tokens: 2, ms: 45.5, source: "engine" },
    ]);
  });

  it("vLLM et SGLang (usage continu) : sortie rapportée sur le temps écoulé depuis le premier delta", async () => {
    const usage = (n: number) => ({ usage: { prompt_tokens: 50, completion_tokens: n } });
    const vus = await lire([
      [1000, delta("Bon", usage(1))],
      [1250, delta("jour", usage(6))],
      [1500, delta(" !", usage(11))],
    ]);
    expect(vus).toEqual([
      { tokens: 6, ms: 250, source: "measured" },
      { tokens: 11, ms: 500, source: "measured" },
    ]);
  });

  it("API distante (usage en fin seulement) : une seule valeur, au morceau d'usage", async () => {
    const vus = await lire([
      [1000, delta("Bon")],
      [1400, delta("jour")],
      [2000, morceau({ choices: [], usage: { prompt_tokens: 50, completion_tokens: 30 } })],
    ]);
    expect(vus).toEqual([{ tokens: 30, ms: 1000, source: "measured" }]);
  });

  it("préremplissage et morceaux sans compte : rien", async () => {
    const vus = await lire([
      [900, morceau({ prompt_progress: { total: 10, processed: 10, cache: 0, time_ms: 5 } })],
      [1000, delta("Bon")],
      [1400, delta("jour", { usage: null, timings: {} })],
    ]);
    expect(vus).toEqual([]);
  });
});

describe("readDecodeProgress", () => {
  it("timings d'abord (moteur, ou mesurés par Elpis), sinon usage sur le temps mesuré ; sinon null", () => {
    expect(readDecodeProgress({ predicted_n: 4, predicted_ms: 80 }, { completion_tokens: 9 }, 10)).toEqual({
      tokens: 4,
      ms: 80,
      source: "engine",
    });
    expect(readDecodeProgress({ predicted_n: 4, predicted_ms: 80, source: "elpis" }, null, null)).toEqual({
      tokens: 4,
      ms: 80,
      source: "measured",
    });
    expect(readDecodeProgress({ predicted_n: 4, predicted_ms: 0 }, { completion_tokens: 9 }, 10)).toEqual({
      tokens: 9,
      ms: 10,
      source: "measured",
    });
    expect(readDecodeProgress(undefined, { completion_tokens: 9 }, null)).toBeNull();
    expect(readDecodeProgress(undefined, { completion_tokens: 9 }, 0)).toBeNull();
    expect(readDecodeProgress(undefined, { completion_tokens: 0 }, 10)).toBeNull();
    expect(readDecodeProgress(undefined, { completion_tokens: "9" }, 10)).toBeNull();
    expect(readDecodeProgress("x", undefined, 10)).toBeNull();
  });
});
