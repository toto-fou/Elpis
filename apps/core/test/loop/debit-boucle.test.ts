// SPDX-License-Identifier: MIT
/** apps/core/test/loop/debit-boucle.test.ts — boucle réelle : `decode_progress` au plus deux fois par seconde pendant le flux, puis la valeur exacte de chaque requête à sa fin ; aucun compte inventé. */
import "../moteur-environnement";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runChatMultiMcp } from "../../src/loop/orchestrateur";
import { installerDormir, installerRegistreUsage, installerTokenHex } from "../../src/loop/ports";
import {
  installerPortCompresseur,
  installerProfilReseau,
  installerPromptsCapacites,
} from "../../src/context/ports";
import { EngineRef, useEngine } from "../../src/llm/moteurs";
import { oublierSondes } from "../../src/llm/sonde-moteur";
import type { OutilIntegre } from "../../src/tools/catalogue";
import { data, FauxClient } from "./faux-moteur";
import type { Dict } from "@elpis/common";
import type { UNKNOWN as UNKNOWNReel } from "../../src/llm/providers/llama-capacites";
import type {
  chatCompletionsUrl as chatCompletionsUrlReel,
  endpoint as endpointReel,
  headers as headersReel,
} from "../../src/llm/providers/openai-compat";

const etat = vi.hoisted(() => ({ client: null as unknown }));

vi.mock("../../src/llm/sante", async (orig) => ({
  ...(await orig<object>()),
  verifyLlmAvailability: async () => undefined,
}));
vi.mock("../../src/llm/modeles", async (orig) => ({
  ...(await orig<object>()),
  getModelContextSize: async () => 0,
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
  llamaPost: async () => ({ _status: 0, error: "indisponible (test)", error_type: "ConnectError" }),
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
vi.mock("@elpis/config", async (orig) => ({
  ...(await orig<object>()),
  reloadCompressionConfigFromDisk: () => false,
}));

const APPEL = '{"name": "zeta_shell", "arguments": {"command": "ls"}}';

/** Une réponse de llama.cpp : deux morceaux de texte avec leurs timings, puis l'usage et les timings de la requête. */
const repond = (texte: string): string[] => [
  data({
    choices: [{ delta: { content: texte.slice(0, 5) } }],
    timings: { predicted_n: 3, predicted_ms: 60 },
  }),
  data({ choices: [{ delta: { content: texte.slice(5) } }], timings: { predicted_n: 6, predicted_ms: 120 } }),
  data({
    choices: [{ delta: {}, finish_reason: "stop" }],
    usage: { prompt_tokens: 100, completion_tokens: 10 },
    timings: { prompt_n: 100, prompt_ms: 50, predicted_n: 10, predicted_ms: 250 },
  }),
  "data: [DONE]",
];

const zetaShell: OutilIntegre = {
  definition: {
    type: "function",
    function: {
      name: "zeta_shell",
      description: "Outil de test.",
      parameters: { type: "object", properties: { command: { type: "string" } } },
    },
  },
  handler: async () => JSON.stringify({ ok: true }),
};

beforeEach(() => {
  oublierSondes();
  let i = 0;
  installerTokenHex((n) =>
    (++i)
      .toString(16)
      .padStart(2 * n, "0")
      .slice(-2 * n),
  );
  installerDormir(async () => undefined);
  installerRegistreUsage(() => undefined);
  installerProfilReseau({ profilReseau: () => ({ id: "isolated", mode: "none" }) });
  installerPromptsCapacites({ capabilityWantsRuntimeContext: () => false, buildCapabilityBlock: () => null });
  installerPortCompresseur({
    userIdParNom: async () => null,
    sessionIndexMessages: async (rows) => rows.length,
    recordTurnUsage: () => undefined,
  });
  // Horloge figée : tous les morceaux d'une requête tombent dans la même demi-seconde.
  vi.spyOn(performance, "now").mockReturnValue(10_000);
});

afterEach(() => {
  vi.restoreAllMocks();
  installerTokenHex(null);
  installerDormir(null);
  installerRegistreUsage(null);
  installerProfilReseau(null);
  installerPromptsCapacites(null);
  installerPortCompresseur(null);
  etat.client = null;
  oublierSondes();
});

describe("débit du moteur dans le tour", () => {
  it("par requête : le premier morceau compté, les suivants de la même demi-seconde écartés, puis la valeur finale", async () => {
    etat.client = new FauxClient([repond(APPEL), repond("Fait, voilà.")]);
    const evenements: Dict[] = [];
    const moteur = new EngineRef({ key: "conn:8", baseRoot: "http://127.0.0.1:1", providerType: "llamacpp" });
    const [final] = await useEngine(moteur, () =>
      runChatMultiMcp({
        messages: [
          { role: "system", content: "Tête de test." },
          { role: "user", content: "Liste le dossier." },
        ],
        mcpConfigs: [],
        builtinTools: { zeta_shell: zetaShell },
        username: "alice",
        chatId: "c1",
        model: "m",
        memoryEnabled: false,
        compressionEnabled: false,
        onEvent: (ev) => void (ev["type"] === "decode_progress" && evenements.push(ev)),
        deps: { recordMetric: () => undefined },
      }),
    );
    expect(final).toBe("Fait, voilà.");
    const ev = (tokens: number, ms: number, tps: number, iter: number): Dict => ({
      type: "decode_progress",
      tokens,
      ms,
      tps,
      source: "engine",
      iter,
    });
    expect(evenements).toEqual([ev(3, 60, 50, 0), ev(10, 250, 40, 0), ev(3, 60, 50, 1), ev(10, 250, 40, 1)]);
  });
});
