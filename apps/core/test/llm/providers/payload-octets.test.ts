// SPDX-License-Identifier: MIT
/** apps/core/test/llm/providers/payload-octets.test.ts — corps llama.cpp envoyé octet pour octet, sondes simulées des deux côtés. */
import "../environnement-fournisseurs";

import { readFileSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { moteurFrais } from "../moteur-frais";
import type { Moteur } from "../moteur-frais";
import type { engineCaps as engineCapsReel } from "../../../src/llm/providers/llama-capacites";
import type { getModelContextSize as getModelContextSizeReel } from "../../../src/llm/modeles";
import type {
  getPreserveReasoningSupport as getPreserveReasoningSupportReel,
  getReasoningEffortValues as getReasoningEffortValuesReel,
} from "../../../src/llm/parametres";
import type { resolveSlotIdAsync as resolveSlotIdAsyncReel } from "../../../src/llm/constantes";

vi.mock("../../../src/llm/providers/llama-capacites", async (importOriginal) => {
  const o = await importOriginal<{ engineCaps: typeof engineCapsReel }>();
  return { ...o, engineCaps: vi.fn(o.engineCaps) };
});
vi.mock("../../../src/llm/modeles", async (importOriginal) => {
  const o = await importOriginal<{ getModelContextSize: typeof getModelContextSizeReel }>();
  return { ...o, getModelContextSize: vi.fn(o.getModelContextSize) };
});
vi.mock("../../../src/llm/parametres", async (importOriginal) => {
  const o = await importOriginal<{
    getPreserveReasoningSupport: typeof getPreserveReasoningSupportReel;
    getReasoningEffortValues: typeof getReasoningEffortValuesReel;
  }>();
  return {
    ...o,
    getReasoningEffortValues: vi.fn(o.getReasoningEffortValues),
    getPreserveReasoningSupport: vi.fn(o.getPreserveReasoningSupport),
  };
});
vi.mock("../../../src/llm/constantes", async (importOriginal) => {
  const o = await importOriginal<{ resolveSlotIdAsync: typeof resolveSlotIdAsyncReel }>();
  return { ...o, resolveSlotIdAsync: vi.fn(o.resolveSlotIdAsync) };
});

interface CasPayload {
  nom: string;
  natif: boolean;
  local: boolean;
  pense: boolean;
  caps: { known: boolean; build: number; is_router: boolean } | null;
  ctx: number;
  slot: number;
  slot_evite: number;
  efforts: string[];
  conserve: boolean;
  effort: string | null;
  conserve_demande: boolean | null;
  evite: boolean;
  chat: string | null;
  modele: string;
  user: unknown;
  sampling: Record<string, unknown>;
  messages: unknown[];
  corps: string;
}

const V = JSON.parse(
  readFileSync(new URL("../../vecteurs/moteur-fournisseurs.json", import.meta.url), "utf-8"),
) as {
  payloads: CasPayload[];
};
let m: Moteur;

beforeAll(async () => {
  m = await moteurFrais();
});

afterAll(async () => {
  await m.fermer();
});

describe("corps de requête llama.cpp (enregistrements : octets envoyés)", () => {
  it("ordre des champs, flottants, UTF-8 brut, kwargs de gabarit, budget, slot : octets identiques", async () => {
    expect(V.payloads.length).toBeGreaterThanOrEqual(7);
    for (const c of V.payloads) {
      const caps =
        c.caps === null
          ? m.caps.UNKNOWN
          : new m.caps.EngineCaps({ known: c.caps.known, build: c.caps.build, isRouter: c.caps.is_router });
      vi.mocked(m.caps.engineCaps).mockResolvedValue(caps);
      vi.mocked(m.modeles.getModelContextSize).mockResolvedValue(c.ctx);
      vi.mocked(m.parametres.getReasoningEffortValues).mockResolvedValue([...c.efforts]);
      vi.mocked(m.parametres.getPreserveReasoningSupport).mockResolvedValue(c.conserve);
      vi.mocked(m.constantes.resolveSlotIdAsync).mockImplementation((_chat, o) =>
        Promise.resolve(o?.avoidOwn ? c.slot_evite : c.slot),
      );
      const p = await m.llamacpp.buildLlamaPayload(structuredClone(c.messages), {
        targetModel: c.modele,
        // The loop names a missing user "guest".
        userId: typeof c.user === "string" || typeof c.user === "number" ? c.user : "guest",
        samplingParams: structuredClone(c.sampling),
        llamaNative: c.natif,
        localLlamacpp: c.local,
        thinkingMode: c.pense,
        chatId: c.chat,
        reasoningEffort: c.effort,
        preserveReasoning: c.conserve_demande,
        slotAvoidOwn: c.evite,
      });
      expect(m.client.corpsJson(p).toString("utf-8"), c.nom).toBe(c.corps);
    }
  });
});
