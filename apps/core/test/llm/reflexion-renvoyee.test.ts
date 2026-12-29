// SPDX-License-Identifier: MIT
/** apps/core/test/llm/reflexion-renvoyee.test.ts — the model's reasoning kept on every step and answer, recorded with the chat and sent back under the engine's field. */
import "./environnement-fournisseurs";

import { describe, expect, it } from "vitest";
import type { Dict } from "@elpis/common";
import { schemaEvenementFlux } from "@elpis/contracts";

import { demarrerFauxMoteur } from "../../../../tests/frontend/lib/faux-moteurs.mjs";
import { moteurFrais } from "./moteur-frais";

async function monter(type: "vllm" | "sglang") {
  const faux = await demarrerFauxMoteur({ type, parseurReflexion: "qwen3" });
  const m = await moteurFrais({
    LLAMA_URL: `${faux.url}/v1/chat/completions`,
    LLAMA_PROVIDER_TYPE: type,
    LLAMA_ENGINE: type,
    LLAMA_MODEL: faux.options.modele,
  });
  return {
    m,
    async fermer(): Promise<void> {
      await m.fermer();
      await faux.arreter();
    },
  };
}

describe("tour d'outils natif : réflexion gardée sur l'étape", () => {
  it("sans réglage, quel que soit le moteur : message de travail et tool_history portent la réflexion sans balisage d'appel", async () => {
    const t = await monter("sglang");
    try {
      const D = await import("../../src/loop/dispatch-outils");
      const { RunContext, RunRecord } = await import("../../src/loop/run");
      const { LiveText } = await import("../../src/loop/texte-direct");
      const { EngineRef, useEngine } = t.m.moteurs;
      const pensee = 'je lis le fichier\n<tool_call>\n{"name": "echo", "arguments": {}}\n</tool_call>';
      const ouvrir = (moteur: InstanceType<typeof EngineRef>, iterThinking: string) =>
        useEngine(moteur, async () => {
          const ctx = new RunContext({
            onEvent: null,
            username: "alice",
            model: "m",
            chatId: "c1",
            userId: 7,
            samplingOverride: null,
            thinkingMode: false,
            isCancelled: null,
            signal: undefined,
            compressionEnabled: false,
            compactionMaxRounds: null,
            priority: "high",
            liveShell: true,
            startTime: 0,
            modelHasVision: false,
            chatKeySuffix: "c1",
            runLogTok: "tok",
            toolsPayload: [],
            toolCfgMap: new Map(),
            builtinHandlers: new Map(),
            toolsPayloadChars: 0,
            maxIter: 10,
            effectiveIterBudget: 10,
            hardIterCap: 20,
          });
          const rec = new RunRecord();
          const wm: Dict[] = [];
          await D.openNativeRound(ctx, rec, wm, {
            live: new LiveText(null),
            msg: {},
            toolCalls: [{ id: "c1", function: { name: "echo", arguments: "{}" } }],
            iterClean: "",
            iteration: 0,
            iterThinking,
          });
          return { wm, rec };
        });
      const moteurs = [
        t.m.moteurs.builtinEngine(),
        new EngineRef({ key: "conn:6", baseRoot: "http://llama", providerType: "llamacpp" }),
        new EngineRef({ key: "conn:7", baseRoot: "http://vllm", providerType: "vllm" }),
      ];
      for (const moteur of moteurs) {
        const { wm, rec } = await ouvrir(moteur, pensee);
        expect(wm[0]?.["reasoning_content"], moteur.providerType).toBe("je lis le fichier");
        expect(rec.runToolHistory[0]?.["reasoning_content"], moteur.providerType).toBe("je lis le fichier");
      }
      const { wm } = await ouvrir(moteurs[0]!, "  ");
      expect(wm[0]).not.toHaveProperty("reasoning_content");
    } finally {
      await t.fermer();
    }
  });
});

describe("corps de requête : champ de réflexion du moteur", () => {
  it("vLLM lit `reasoning`, les autres `reasoning_content` ; la liste n'est jamais modifiée", async () => {
    const t = await monter("vllm");
    try {
      const { profilDe } = await import("../../src/llm/profils");
      const { withReplayedReasoningField, buildLlamaPayload } =
        await import("../../src/llm/providers/llamacpp");
      expect(profilDe("vllm").dialecte.replayedReasoningField).toBe("reasoning");
      for (const type of ["llamacpp", "sglang", "generic"])
        expect(profilDe(type).dialecte.replayedReasoningField, type).toBe("reasoning_content");
      const msgs: Dict[] = [
        { role: "user", content: "q" },
        { role: "assistant", content: "", reasoning_content: "r1", tool_calls: [] },
        { role: "tool", tool_call_id: "c1", content: "ok", reasoning_content: "pas un assistant" },
        { role: "assistant", content: "fin" },
      ];
      const avant = structuredClone(msgs);
      expect(withReplayedReasoningField(msgs, "reasoning_content")).toBe(msgs);
      expect(withReplayedReasoningField(msgs, "reasoning")).toEqual([
        msgs[0],
        { role: "assistant", content: "", reasoning: "r1", tool_calls: [] },
        msgs[2],
        msgs[3],
      ]);
      expect(msgs).toEqual(avant);
      const corps = await buildLlamaPayload([...msgs, { role: "user", content: "suite" }], {
        targetModel: "m",
        userId: 1,
        samplingParams: {},
        llamaNative: false,
        localLlamacpp: false,
        dialecteEtendu: true,
        thinkingMode: true,
        chatId: "c",
        replayedReasoningField: "reasoning",
      });
      expect((corps["messages"] as Dict[])[1]).toEqual({
        role: "assistant",
        content: "",
        reasoning: "r1",
        tool_calls: [],
      });
    } finally {
      await t.fermer();
    }
  });
});

describe("historique : réflexion enregistrée et rejouée", () => {
  it("le client la renvoie, elle repart avec chaque étape de la tool_history et avec la réponse", async () => {
    const H = await import("../../src/turn/historique");
    const [, persistables] = H.normalizeClientMessages([
      { role: "user", content: "q", reasoning_content: "jamais pour un user" },
      {
        role: "assistant",
        content: "réponse",
        reasoning_content: "r-final",
        tool_history: [
          {
            role: "assistant",
            content: null,
            reasoning_content: "r-1",
            tool_calls: [{ id: "c1", type: "function", function: { name: "f", arguments: "{}" } }],
          },
          { role: "tool", tool_call_id: "c1", content: "ok" },
        ],
      },
      { role: "assistant", content: "sans outils", reasoning_content: "r-seul" },
      { role: "user", content: "et ensuite ?" },
    ]);
    expect(persistables[0]).not.toHaveProperty("reasoning_content");
    expect(persistables[1]?.["reasoning_content"]).toBe("r-final");
    const rejoue = H.expandHistoryForLlm(persistables);
    expect(rejoue.filter((m) => m["role"] === "assistant").map((m) => m["reasoning_content"])).toEqual([
      "r-1",
      "r-final",
      "r-seul",
    ]);
    expect(rejoue.filter((m) => m["role"] !== "assistant").every((m) => !("reasoning_content" in m))).toBe(
      true,
    );
  });

  it("budget de la tool_history d'un run : les plus vieilles réflexions partent en dernier recours, les 8 dernières étapes la gardent", async () => {
    const { capRunToolHistory, toolMsgWeight } = await import("../../src/loop/run");
    const etape = (i: number): Dict => ({
      role: "assistant",
      content: `e${i}`,
      reasoning_content: "r".repeat(1000),
    });
    const hist = Array.from({ length: 12 }, (_, i) => etape(i));
    expect(toolMsgWeight(hist[0]!)).toBe(1002);
    const borne = capRunToolHistory(hist, 9000);
    expect(borne.map((m) => "reasoning_content" in m)).toEqual([
      ...Array(4).fill(false),
      ...Array(8).fill(true),
    ]);
    expect(hist.every((m) => "reasoning_content" in m)).toBe(true);
  });

  it("réponse finale : sa réflexion va sur le message et dans l'événement final, jamais dans les métriques", async () => {
    const { messageAssistant } = await import("../../src/turn/persistance");
    const { payloadFinal } = await import("../../src/turn/execution");
    const metrics: Dict = { iterations: 1, final_reasoning: "r-final" };
    const [msg] = messageAssistant("ok", "", metrics, {
      execId: "e",
      taskUsage: {},
      filesChanged: new Map(),
      compactions: [],
      msgs: [{ role: "user", content: "q" }],
      isContinue: false,
      ctxSnap: null,
      pruneKeys: [],
    });
    expect(msg["reasoning_content"]).toBe("r-final");
    expect(msg["metrics"]).not.toHaveProperty("final_reasoning");
    const final = payloadFinal("ok", msg, "", metrics, {
      execId: "e",
      chatId: "c",
      planDone: false,
      titleWasGenerated: false,
      finalTitle: "",
      persisted: true,
      persistError: null,
    });
    expect(final["reasoning_content"]).toBe("r-final");
    expect(schemaEvenementFlux.safeParse(final).error).toBeUndefined();
    expect(final["metrics"]).not.toHaveProperty("final_reasoning");
  });
});

describe("comptage : réflexion renvoyée au moteur", () => {
  it("comptée dans les caractères, l'estimation et le texte à tokeniser seulement quand le message la porte", async () => {
    const T = await import("../../src/llm/tokens");
    const sans: Dict = { role: "assistant", content: "ok", tool_calls: [] };
    const avec: Dict = { ...sans, reasoning_content: "x".repeat(400) };
    expect(T.payloadChars([avec])).toBeGreaterThan(T.payloadChars([sans]) + 300);
    expect(T.estTokensMessageMeasured(avec)).toBeGreaterThan(T.estTokensMessageMeasured(sans));
    expect(T.messageTextForTokenize(avec)).toContain("x".repeat(400));
  });
});
