// SPDX-License-Identifier: MIT
/** apps/core/test/loop/usage-last-reply.test.ts — the usage of the LAST reply (context gauge, `last_*_tokens`): a reply without usage reads 0, never the previous reply's figures; an explicit null count is stored as null. */
import "../moteur-environnement";

import { describe, expect, it, vi } from "vitest";

import { llamaChatWithToolsStream } from "../../src/loop/flux-llm";
import type { Dict } from "@elpis/common";
import { rejouer } from "./harnais-boucle";
import type { EtatHarnais } from "./harnais-boucle";

const etat = vi.hoisted(() => ({
  client: null as unknown,
  ctx: 0,
  ratioGele: false,
  comptageFactice: false,
  categories: null as Record<string, string> | null,
}));

vi.mock("../../src/llm/sante", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  verifyLlmAvailability: async () => undefined,
}));
vi.mock("../../src/llm/modeles", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getModelContextSize: async () => etat.ctx,
}));
vi.mock("../../src/llm/parametres", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  resolveSampling: async () => ({}),
}));
vi.mock("../../src/llm/constantes", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  resolveSlotIdAsync: async () => -1,
}));
vi.mock("@elpis/config", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  reloadCompressionConfigFromDisk: () => false,
}));

const OUTILS = [
  {
    definition: {
      type: "function",
      function: {
        name: "zeta_echo",
        description: "echo",
        parameters: { type: "object", properties: { msg: { type: "string" } } },
      },
    },
    comportement: "echo",
  },
];
const MESSAGES = [
  { role: "system", content: "Test." },
  { role: "user", content: "Go." },
];
const toolReply = (id: string, usage?: Dict): Dict => ({
  choices: [
    {
      index: 0,
      finish_reason: "tool_calls",
      message: {
        role: "assistant",
        content: null,
        tool_calls: [{ id, type: "function", function: { name: "zeta_echo", arguments: '{"msg":"a"}' } }],
      },
    },
  ],
  ...(usage ? { usage } : {}),
});
const textReply = (usage?: Dict): Dict => ({
  choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "Fin." } }],
  ...(usage ? { usage } : {}),
});

async function run(...replies: Dict[]): Promise<{ metrics: Dict; iterations: Dict[] }> {
  const out = await rejouer(
    {
      harnais: "boucle",
      messages: MESSAGES,
      outils: OUTILS,
      options: {},
      appels: [],
      pannes: replies.map((reponse, appel) => ({ appel, reponse })),
    },
    etat as EtatHarnais,
    llamaChatWithToolsStream,
  );
  return {
    metrics: out["metrics"] as Dict,
    iterations: (out["evenements"] as Dict[]).filter((e) => e["type"] === "iteration"),
  };
}

describe("usage of the last reply", () => {
  it("a reply without usage reads 0 in the gauge and in last_*_tokens, not the previous reply's figures", async () => {
    const r = await run(
      toolReply("c1", { prompt_tokens: 100, completion_tokens: 20 }),
      toolReply("c2"),
      textReply(),
    );
    expect(r.iterations.map((e) => e["context_tokens"])).toEqual([0, 120, 0]);
    expect([r.metrics["last_prompt_tokens"], r.metrics["last_completion_tokens"]]).toEqual([0, 0]);
  });

  it("a count sent as an explicit null is stored as null, an absent one as 0", async () => {
    const nul = await run(textReply({ prompt_tokens: null, completion_tokens: 3900 }));
    expect([nul.metrics["last_prompt_tokens"], nul.metrics["last_completion_tokens"]]).toEqual([null, 3900]);
    const absent = await run(textReply({ completion_tokens: 5 }));
    expect([absent.metrics["last_prompt_tokens"], absent.metrics["last_completion_tokens"]]).toEqual([0, 5]);
  });
});
