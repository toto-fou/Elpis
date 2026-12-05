// SPDX-License-Identifier: MIT
/** apps/core/test/loop/chat-commun.test.ts — aides reprises du chemin classique : raisonnement dans le texte, system unique, refus 4xx. */
import "../moteur-environnement";

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  coalesceSystemMessages,
  extractThinking,
  http4xx,
  splitOrphanThinkClose,
} from "../../src/loop/chat-commun";
import { HTTPStatusError, ReponseHttp } from "../../src/llm/client-http";
import { providerHttpError } from "../../src/llm/reprises";

const V = JSON.parse(
  readFileSync(new URL("../vecteurs/boucle-chat-commun.json", import.meta.url), "utf-8"),
) as {
  extraction: [string, [string, string], [string, string], [string, string] | null][];
  fusion: [unknown[], unknown[], boolean][];
};

describe("aides reprises du chemin classique", () => {
  it("raisonnement dans le texte (avec et sans troncature), fermante orpheline", () => {
    // A think tag spelled with U+0130 or U+0131 (İ, ı) stays text: JavaScript's case-insensitive matching does not fold it.
    for (const [t, normal, tronque, orpheline] of V.extraction) {
      expect(extractThinking(t), t).toStrictEqual(normal);
      expect(extractThinking(t, { truncated: true }), t).toStrictEqual(tronque);
      expect(splitOrphanThinkClose(t), t).toStrictEqual(orpheline);
    }
  });

  it("astral text: the thinking-prefix threshold counts UTF-16 units", () => {
    expect(extractThinking("😀Voici la réponse : <think>y")).toStrictEqual(["y", "😀Voici la réponse :"]);
  });

  it("un seul system en tête ; liste conforme rendue telle quelle", () => {
    for (const [liste, attendu, inchangee] of V.fusion) {
      const sortie = coalesceSystemMessages(liste);
      expect(sortie).toStrictEqual(attendu);
      expect(sortie === liste).toBe(inchangee);
    }
  });

  it("refus 4xx définitif", () => {
    const refus = (code: number): HTTPStatusError =>
      new HTTPStatusError(`HTTP ${code}`, {
        request: { method: "POST", url: "http://m/v1/chat/completions" },
        response: new ReponseHttp({
          statusCode: code,
          request: { method: "POST", url: "http://m/v1/chat/completions" },
        }),
      });
    expect([400, 404, 499].map((c) => http4xx(refus(c)))).toEqual([true, true, true]);
    expect([408, 429, 500, 399].map((c) => http4xx(refus(c)))).toEqual([false, false, false, false]);
    expect(http4xx(providerHttpError(400, "refus dans le flux"))).toBe(false);
    expect(http4xx(new Error("x"))).toBe(false);
  });
});
