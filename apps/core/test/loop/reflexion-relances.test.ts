// SPDX-License-Identifier: MIT
/** apps/core/test/loop/reflexion-relances.test.ts — tour réel contre un faux vLLM : relance automatique d'une réflexion coupée selon la limite `max_tokens` de l'utilisateur. */
import "../moteur-environnement";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { surchargerConfig } from "@elpis/config";
import type { Dict } from "@elpis/common";

import {
  installerPortCompresseur,
  installerProfilReseau,
  installerPromptsCapacites,
} from "../../src/context/ports";
import { runChatMultiMcp } from "../../src/loop/orchestrateur";
import { installerDormir, installerTokenHex } from "../../src/loop/ports";
import { oublierSondes } from "../../src/llm/sonde-moteur";
import { data, FauxClient } from "./faux-moteur";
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

const pense = (t: string): string => data({ choices: [{ index: 0, delta: { reasoning: t } }] });
const ecrit = (t: string): string => data({ choices: [{ index: 0, delta: { content: t } }] });
const fin = (raison: string): string[] => [
  data({
    choices: [{ index: 0, delta: {}, finish_reason: raison }],
    usage: { prompt_tokens: 42, completion_tokens: 64 },
  }),
  "data: [DONE]",
];

let evenements: Dict[] = [];
let remettre: (() => void) | null = null;

beforeEach(() => {
  evenements = [];
  oublierSondes();
  remettre = surchargerConfig({ LLAMA_PROVIDER_TYPE: "vllm" });
  let i = 0;
  installerTokenHex((n) =>
    (++i)
      .toString(16)
      .padStart(2 * n, "0")
      .slice(-2 * n),
  );
  installerDormir(async () => undefined);
  installerProfilReseau({ profilReseau: () => ({ id: "isolated", mode: "none" }) });
  installerPromptsCapacites({ capabilityWantsRuntimeContext: () => false, buildCapabilityBlock: () => null });
  installerPortCompresseur({
    userIdParNom: async () => null,
    sessionIndexMessages: async (rows) => rows.length,
    recordTurnUsage: () => undefined,
  });
});

afterEach(() => {
  remettre?.();
  installerTokenHex(null);
  installerDormir(null);
  installerProfilReseau(null);
  installerPromptsCapacites(null);
  installerPortCompresseur(null);
  etat.client = null;
  oublierSondes();
});

/** Un tour de la boucle réelle : `scripts[i]` répond au i-ème appel du moteur. */
async function tour(
  scripts: readonly (readonly string[])[],
  samplingOverride: Dict | null = null,
): Promise<{ final: string; metrics: Dict; payloads: Dict[]; visible: string }> {
  const client = new FauxClient(scripts);
  etat.client = client;
  const [final, , metrics] = await runChatMultiMcp({
    messages: [{ role: "user", content: "Quelle est la capitale de la France ?" }],
    mcpConfigs: [],
    builtinTools: {},
    username: "alice",
    chatId: "c1",
    model: "Qwen/Qwen3.6-27B",
    thinkingMode: true,
    samplingOverride,
    memoryEnabled: false,
    compressionEnabled: false,
    onEvent: (e) => void evenements.push(structuredClone(e)),
    deps: { recordMetric: () => undefined },
  });
  let visible = "";
  for (const e of evenements) {
    if (e["type"] === "content_replace") visible = String(e["text"] ?? "");
    if (e["type"] === "content_token") visible += String(e["text"] ?? "");
  }
  return { final, metrics, payloads: client.payloads as Dict[], visible };
}

const COUPE = [pense("Je compare Paris et Lyon, puis je vérifie"), ...fin("length")];
const REPRISE = [ecrit("Paris."), ...fin("stop")];

describe("réflexion coupée par la longueur", () => {
  it("limite max_tokens posée par l'utilisateur : aucune relance, « Continuer » proposé", async () => {
    const r = await tour([COUPE, REPRISE], { max_tokens: 64 });
    expect(r.payloads).toHaveLength(1);
    expect(r.payloads[0]!["max_tokens"]).toBe(64);
    expect(r.final).toBe("");
    expect(r.metrics["truncated_in_think"]).toBe(true);
  });

  it("sans limite de l'utilisateur : la relance automatique reste active", async () => {
    const r = await tour([COUPE, REPRISE]);
    expect(r.payloads).toHaveLength(2);
    expect(r.final).toBe("Paris.");
  });
});
