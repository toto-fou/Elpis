// SPDX-License-Identifier: MIT
/** apps/core/test/loop/reflexion-anthropic.test.ts — un tour Claude qui finit sur sa seule réflexion : elle reste réflexion, jamais la réponse visible (boucle réelle, faux serveur Anthropic). */
import "../moteur-environnement";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Dict } from "@elpis/common";

import {
  installerPortCompresseur,
  installerProfilReseau,
  installerPromptsCapacites,
} from "../../src/context/ports";
import { LlmTarget, useLlmTarget } from "../../src/llm/cible";
import { runChatMultiMcp } from "../../src/loop/orchestrateur";
import { installerDormir, installerTokenHex } from "../../src/loop/ports";
import type { OutilIntegre } from "../../src/tools/catalogue";
import { FauxServeur } from "../llm/faux-serveur";

vi.mock("../../src/llm/sante", async (orig) => ({
  ...(await orig<object>()),
  verifyLlmAvailability: async () => undefined,
}));
vi.mock("@elpis/config", async (orig) => ({
  ...(await orig<object>()),
  reloadCompressionConfigFromDisk: () => false,
}));

const PENSEE =
  "The user says a guardrail stopped me, but my last calls were actually malformed because of my own quoting errors, so the cause is on my end. I need to fix the syntax and resend them.";

const ev = (o: Dict): string => `data: ${JSON.stringify(o)}`;
const debut = (): string =>
  ev({
    type: "message_start",
    message: { id: "msg", model: "claude-sonnet-5-5", usage: { input_tokens: 40, output_tokens: 1 } },
  });
const reflexion = (i: number, t: string): string[] => [
  ev({ type: "content_block_start", index: i, content_block: { type: "thinking", thinking: "" } }),
  ev({ type: "content_block_delta", index: i, delta: { type: "thinking_delta", thinking: t } }),
  ev({ type: "content_block_delta", index: i, delta: { type: "signature_delta", signature: "S" } }),
  ev({ type: "content_block_stop", index: i }),
];
const fin = (raison: string): string[] => [
  ev({ type: "message_delta", delta: { stop_reason: raison }, usage: { output_tokens: 49 } }),
  ev({ type: "message_stop" }),
];
/** Réflexion seule puis `end_turn` : aucun bloc texte. */
const reflexionSeule = (t: string): string[] => [debut(), ...reflexion(0, t), ...fin("end_turn")];
const appelOutil = (): string[] => [
  debut(),
  ...reflexion(0, "I'll list the files first."),
  ev({
    type: "content_block_start",
    index: 1,
    content_block: { type: "tool_use", id: "tu1", name: "zeta_liste" },
  }),
  ev({ type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "{}" } }),
  ev({ type: "content_block_stop", index: 1 }),
  ...fin("tool_use"),
];

let s: FauxServeur;
let scripts: string[][] = [];
let evenements: Dict[] = [];

beforeAll(async () => {
  s = await FauxServeur.demarrer();
  s.route("POST /v1/messages", async (_r, rep) => {
    const lignes = scripts.shift() ?? [];
    rep.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    rep.end(lignes.map((l) => `${l}\n\n`).join(""));
  });
});
afterAll(async () => {
  await s.arreter();
});

beforeEach(() => {
  evenements = [];
  s.requetes.length = 0;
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
  installerTokenHex(null);
  installerDormir(null);
  installerProfilReseau(null);
  installerPromptsCapacites(null);
  installerPortCompresseur(null);
});

const zetaListe: OutilIntegre = {
  definition: {
    type: "function",
    function: {
      name: "zeta_liste",
      description: "Outil de test.",
      parameters: { type: "object", properties: {} },
    },
  },
  handler: async () => JSON.stringify({ ok: true, items: [] }),
};

/** Un tour complet sur une cible Anthropic : `[réponse finale, métriques, texte visible diffusé]`. */
async function tour(reponses: string[][]): Promise<{ final: string; metrics: Dict; visible: string }> {
  scripts = reponses.map((r) => [...r]);
  const cible = new LlmTarget({
    isDefault: false,
    providerType: "anthropic",
    wire: "anthropic",
    baseUrl: s.url,
    apiKey: "k",
    model: "claude-sonnet-5-5",
  });
  const [final, , metrics] = await useLlmTarget(cible, () =>
    runChatMultiMcp({
      messages: [
        { role: "system", content: "Tête de test." },
        { role: "user", content: "Reprends l'audit." },
      ],
      mcpConfigs: [],
      builtinTools: { zeta_liste: zetaListe },
      username: "alice",
      chatId: "c1",
      model: "claude-sonnet-5-5",
      thinkingMode: true,
      memoryEnabled: false,
      compressionEnabled: false,
      onEvent: (e) => void evenements.push(structuredClone(e)),
      deps: { recordMetric: () => undefined },
    }),
  );
  let visible = "";
  for (const e of evenements) {
    if (e["type"] === "content_replace") visible = String(e["text"] ?? "");
    if (e["type"] === "content_token") visible += String(e["text"] ?? "");
  }
  return { final: String(final ?? ""), metrics: (metrics ?? {}) as Dict, visible };
}

describe("Claude finit son tour sur sa seule réflexion", () => {
  it("sans outil : la réflexion n'est ni la réponse enregistrée ni le texte diffusé", async () => {
    const r = await tour([reflexionSeule(PENSEE)]);
    expect(s.sur("/v1/messages")).toHaveLength(1);
    expect(r.final).not.toContain("guardrail");
    expect(r.visible).not.toContain("guardrail");
    expect(r.metrics["thinking"]).toBe(PENSEE);
    expect(r.metrics["truncated_in_think"]).toBe(false);
  });

  it("après un outil : même règle au dernier appel", async () => {
    const r = await tour([
      appelOutil(),
      reflexionSeule("This part of the response was interrupted before it finished."),
    ]);
    expect(s.sur("/v1/messages")).toHaveLength(2);
    expect(r.final).not.toContain("interrupted");
    expect(r.visible).not.toContain("interrupted");
    expect(String(r.metrics["thinking"])).toContain("This part of the response was interrupted");
    expect(r.metrics["truncated_in_think"]).toBe(false);
  });
});
