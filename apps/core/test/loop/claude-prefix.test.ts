// SPDX-License-Identifier: MIT
/** apps/core/test/loop/claude-prefix.test.ts — over two real Claude turns, each request starts with the whole previous one, signed thinking included (fake Anthropic server). */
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
import { expandHistoryForLlm } from "../../src/turn/historique";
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

const ev = (o: Dict): string => `data: ${JSON.stringify(o)}`;
const start = (): string =>
  ev({
    type: "message_start",
    message: { id: "msg", model: "claude-opus-5-6", usage: { input_tokens: 40, output_tokens: 1 } },
  });
const thinking = (i: number, t: string): string[] => [
  ev({ type: "content_block_start", index: i, content_block: { type: "thinking", thinking: "" } }),
  ev({ type: "content_block_delta", index: i, delta: { type: "thinking_delta", thinking: t } }),
  ev({ type: "content_block_delta", index: i, delta: { type: "signature_delta", signature: `S-${t}` } }),
  ev({ type: "content_block_stop", index: i }),
];
const end = (reason: string): string[] => [
  ev({ type: "message_delta", delta: { stop_reason: reason }, usage: { output_tokens: 49 } }),
  ev({ type: "message_stop" }),
];
let s: FauxServeur;
let scripts: string[][] = [];

beforeAll(async () => {
  s = await FauxServeur.demarrer();
  s.route("POST /v1/messages", async (_r, rep) => {
    const lines = scripts.shift() ?? [];
    rep.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    rep.end(lines.map((l) => `${l}\n\n`).join(""));
  });
});
afterAll(async () => {
  await s.arreter();
});

beforeEach(() => {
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

const zetaList: OutilIntegre = {
  definition: {
    type: "function",
    function: {
      name: "zeta_liste",
      description: "Test tool.",
      parameters: { type: "object", properties: {} },
    },
  },
  handler: async () => JSON.stringify({ ok: true, items: [] }),
};

const toolCall = (id: string): string[] => [
  start(),
  ...thinking(0, `plan ${id}`),
  ev({ type: "content_block_start", index: 1, content_block: { type: "tool_use", id, name: "zeta_liste" } }),
  ev({ type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "{}" } }),
  ev({ type: "content_block_stop", index: 1 }),
  ...end("tool_use"),
];
const answer = (text: string): string[] => [
  start(),
  ...thinking(0, "wrap up"),
  ev({ type: "content_block_start", index: 1, content_block: { type: "text", text: "" } }),
  ev({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text } }),
  ev({ type: "content_block_stop", index: 1 }),
  ...end("end_turn"),
];

async function turn(messages: Dict[], replies: string[][]): Promise<Dict> {
  scripts = replies;
  const target = new LlmTarget({
    isDefault: false,
    providerType: "anthropic",
    wire: "anthropic",
    baseUrl: s.url,
    apiKey: "k",
    model: "claude-opus-5-6",
  });
  const [, , metrics] = await useLlmTarget(target, () =>
    runChatMultiMcp({
      messages: [{ role: "system", content: "Test head." }, ...messages],
      mcpConfigs: [],
      builtinTools: { zeta_liste: zetaList },
      username: "alice",
      chatId: "c1",
      model: "claude-opus-5-6",
      thinkingMode: true,
      memoryEnabled: false,
      compressionEnabled: false,
      // Small budget: its status lines join the tool results.
      samplingOverride: { max_tool_iterations: 4 },
      onEvent: () => undefined,
      deps: { recordMetric: () => undefined },
    }),
  );
  return (metrics ?? {}) as Dict;
}

/** The blocks of a request in order, with their role and without the cache marks. */
function blocks(body: Dict): string[] {
  return (body["messages"] as { role: string; content: Dict[] }[]).flatMap((m) =>
    m.content.map(({ cache_control: _mark, ...b }) => JSON.stringify([m.role, b])),
  );
}

describe("Claude prompt prefix", () => {
  it("each request starts with the previous one, within a turn and from one question to the next", async () => {
    const q1 = { role: "user", content: "First question." };
    const metrics = await turn([q1], [toolCall("tu1"), toolCall("tu2"), answer("Done.")]);
    // What the browser stores and sends back.
    const stored = JSON.parse(
      JSON.stringify({
        role: "assistant",
        content: "Done.",
        tool_history: metrics["tool_history"],
        tool_history_delta: metrics["tool_history_delta"],
      }),
    ) as Dict;
    await turn(expandHistoryForLlm([q1, stored, { role: "user", content: "Second question." }]), [
      toolCall("tu3"),
      answer("Done again."),
    ]);
    const requests = s.sur("/v1/messages");
    const bodies = requests.map((r) => r.json() as Dict);
    expect(bodies).toHaveLength(5);
    for (const [i, body] of bodies.slice(1).entries()) {
      const before = blocks(bodies[i]!);
      expect(blocks(body).slice(0, before.length)).toEqual(before);
      expect([body["system"], body["tools"]]).toEqual([bodies[i]!["system"], bodies[i]!["tools"]]);
    }
    const last = JSON.stringify(bodies.at(-1));
    expect(last).toContain("<harness_status>");
    for (const id of ["tu1", "tu2", "tu3"]) expect(last).toContain(`"signature":"S-plan ${id}"`);
    expect(requests[0]!.entetes["anthropic-beta"]).toBe("thinking-binding-controls-2026-08-01");
  });
});
