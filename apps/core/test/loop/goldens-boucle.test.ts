// SPDX-License-Identifier: MIT
/** apps/core/test/loop/goldens-boucle.test.ts — rejeu des goldens boucle_*, payload_* et events_* (chemin outillé ; payload_classic hors E23) contre le faux moteur. */
import "../moteur-environnement";

import { readdirSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import { llamaChatWithToolsStream } from "../../src/loop/flux-llm";
import { ProviderRefusal } from "../../src/llm/reprises";
import type { FluxFn } from "../../src/loop/run";
import type { Dict } from "@elpis/common";
import { lireGolden, RACINE_GOLDENS, rejouer } from "./harnais-boucle";
import type { EtatHarnais } from "./harnais-boucle";
import type { UNKNOWN as UNKNOWNReel } from "../../src/llm/providers/llama-capacites";
import type {
  chatCompletionsUrl as chatCompletionsUrlReel,
  endpoint as endpointReel,
  headers as headersReel,
} from "../../src/llm/providers/openai-compat";
import type {
  countTokensForMessages as countTokensForMessagesReel,
  noteRealUsage as noteRealUsageReel,
} from "../../src/context/tokens";
import type { categorize as categorizeReel } from "../../src/tools/categories";

const etat = vi.hoisted(() => ({
  client: null as unknown,
  ctx: 0,
  ratioGele: false,
  comptageFactice: false,
  categories: null as Record<string, string> | null,
}));

vi.mock("../../src/llm/sante", async (orig) => ({
  ...(await orig<object>()),
  verifyLlmAvailability: async () => undefined,
}));
vi.mock("../../src/llm/modeles", async (orig) => ({
  ...(await orig<object>()),
  getModelContextSize: async () => etat.ctx,
}));
vi.mock("../../src/llm/parametres", async (orig) => ({
  ...(await orig<object>()),
  resolveSampling: async () => ({}),
}));
vi.mock("../../src/llm/constantes", async (orig) => ({
  ...(await orig<object>()),
  resolveSlotIdAsync: async () => -1,
}));
vi.mock("../../src/llm/providers/llama-capacites", async (orig) => {
  const reel = await orig<{ UNKNOWN: typeof UNKNOWNReel }>();
  return { ...reel, engineCaps: async () => reel.UNKNOWN };
});
vi.mock("../../src/llm/llama-http", async (orig) => ({
  ...(await orig<object>()),
  llamaPost: async () => ({ _status: 0, error: "indisponible (goldens)", error_type: "ConnectError" }),
}));
vi.mock("../../src/llm/providers/openai-compat", async (orig) => {
  const reel = await orig<{
    chatCompletionsUrl: typeof chatCompletionsUrlReel;
    endpoint: typeof endpointReel;
    headers: typeof headersReel;
  }>();
  return {
    ...reel,
    endpoint: (t: Parameters<typeof reel.endpoint>[0]) => [
      etat.client,
      reel.chatCompletionsUrl(t),
      reel.headers(t),
    ],
  };
});
vi.mock("../../src/context/tokens", async (orig) => {
  const reel = await orig<{
    countTokensForMessages: typeof countTokensForMessagesReel;
    noteRealUsage: typeof noteRealUsageReel;
  }>();
  return {
    ...reel,
    noteRealUsage: (...a: Parameters<typeof reel.noteRealUsage>) =>
      etat.ratioGele ? undefined : reel.noteRealUsage(...a),
    countTokensForMessages: async (messages: readonly unknown[], ...reste: unknown[]) => {
      if (!etat.comptageFactice) return reel.countTokensForMessages(messages, ...(reste as [null]));
      let total = 0;
      for (const m of messages) {
        const c = (m as Dict)["content"];
        if (typeof c === "string") total += Array.from(c).length;
      }
      return Math.max(1, Math.floor(total / 3));
    },
  };
});
vi.mock("../../src/tools/categories", async (orig) => {
  const reel = await orig<{ categorize: typeof categorizeReel }>();
  return {
    ...reel,
    categorize: (n: string | null | undefined) =>
      etat.categories ? (etat.categories[n ?? ""] ?? "other") : reel.categorize(n),
  };
});
vi.mock("@elpis/config", async (orig) => ({
  ...(await orig<object>()),
  reloadCompressionConfigFromDisk: () => false,
}));

/** Goldens du chemin classique (E23) : non rejoués en TS. */
const NON_REJOUES = new Set(["payload_classic"]);

const NOMS = readdirSync(RACINE_GOLDENS)
  .filter((f) => /^(boucle|payload|events)_.*\.json$/u.test(f))
  .map((f) => f.slice(0, -5))
  .filter((n) => !NON_REJOUES.has(n))
  .sort();

describe("goldens du harnais boucle", () => {
  it("aucun golden ne dit encore le rootfs du bac en lecture seule", () => {
    for (const nom of NOMS)
      expect([nom, JSON.stringify(lireGolden(nom)).includes("rootfs is READ-ONLY")]).toEqual([nom, false]);
  });

  it("aucun golden ne dit encore que tout chemin est relatif ni ne refuse ~/file", () => {
    for (const nom of NOMS) {
      const texte = JSON.stringify(lireGolden(nom));
      expect([nom, texte.includes("PATHS — all relative"), texte.includes('path=\\"~/file\\"')]).toEqual([
        nom,
        false,
        false,
      ]);
    }
  });

  it("aucun golden ne nomme encore le profil réseau au modèle", () => {
    for (const nom of NOMS) {
      const texte = JSON.stringify(lireGolden(nom));
      expect([nom, texte.includes("(profile '"), texte.includes("via profile '")]).toEqual([
        nom,
        false,
        false,
      ]);
    }
  });

  it.each(NOMS)(
    "%s",
    async (nom) => {
      const golden = lireGolden(nom);
      const { entrees, ...attendu } = golden;
      const obtenu = await rejouer(
        structuredClone(entrees) as Dict,
        etat as EtatHarnais,
        llamaChatWithToolsStream,
      );
      const vu = JSON.parse(JSON.stringify(obtenu)) as unknown;
      expect(vu).toStrictEqual(attendu);
    },
    30_000,
  );
});

/** The recorded fatal-error scenario with its engine failure replaced by `stream`. */
async function replayWith(stream: FluxFn): Promise<Dict> {
  const { entrees } = lireGolden("boucle_erreur_fatale");
  const withoutFailure = { ...(structuredClone(entrees) as Dict), pannes: [] };
  return JSON.parse(JSON.stringify(await rejouer(withoutFailure, etat as EtatHarnais, stream))) as Dict;
}

const errorEvent = (out: Dict): Dict =>
  (out["evenements"] as Dict[]).find((e) => e["type"] === "error") ?? {};

describe("a reply the provider declines", () => {
  it("ends the turn as refused, never retried, its streamed text discarded", async () => {
    let calls = 0;
    const out = await replayWith(async (_m, _t, o) => {
      calls += 1;
      await o?.onContentToken?.("declined start");
      throw new ProviderRefusal("cyber", "Declined.");
    });
    const ev = errorEvent(out);
    expect([ev["kind"], calls, out["final"]]).toEqual(["refused", 1, ""]);
    expect(String(ev["text"])).toContain("« category cyber: Declined »");
  });
});

describe("the detail under a failed answer when the engine call throws something that is not an LLM failure", () => {
  it.each([
    ["a plain Error", () => new Error("boom"), "Error: boom"],
    ["a TypeError", () => new TypeError("fetch failed"), "TypeError: fetch failed"],
    ["a RangeError", () => new RangeError("bad range"), "RangeError: bad range"],
    ["a named error", () => Object.assign(new Error("slow"), { name: "TimeoutError" }), "TimeoutError: slow"],
    ["a 400-character message", () => new Error("x".repeat(400)), `Error: ${"x".repeat(300)}`],
  ])("%s: the error event carries `<name>: <message>` and kind unknown", async (_n, make, detail) => {
    const out = await replayWith(async () => {
      throw make();
    });
    const ev = errorEvent(out);
    expect([ev["detail"], ev["kind"]]).toEqual([detail, "unknown"]);
    expect((out["metrics"] as Dict)["ended_with_error"]).toBe(true);
  });
});

describe("a tool call written in the reasoning with an object as its name, in a whole turn", () => {
  const BLOCK = (name: string): string => `<tool_call>{"name": ${name}, "arguments": {}}</tool_call>`;
  it("in a whole turn the dropped call is handled like an unknown tool name: no stream failure", async () => {
    const { entrees } = lireGolden("boucle_erreur_fatale");
    const sseLines = (name: string): string[] => [
      `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: BLOCK(name) } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } })}`,
      "data: [DONE]",
    ];
    const playTurn = async (name: string): Promise<Dict> =>
      (await rejouer(
        { ...(structuredClone(entrees) as Dict), pannes: [], appels: [sseLines(name)] },
        etat as EtatHarnais,
        llamaChatWithToolsStream,
      )) as Dict;
    const objectName = await playTurn('["zeta_echo"]');
    const unknownName = await playTurn('"autre"');
    for (const out of [objectName, unknownName])
      expect((out["evenements"] as Dict[]).map((e) => e["type"])).not.toContain("error");
    expect((objectName["evenements"] as Dict[]).map((e) => e["type"])).toEqual(
      (unknownName["evenements"] as Dict[]).map((e) => e["type"]),
    );
    expect(objectName["final"]).toBe(unknownName["final"]);
  });
});
