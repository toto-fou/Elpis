// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/core/send-assistants.test.ts — ouverture et lancement des assistants de création : champ requis, prérequis absents (réglage, fonction de l'instance), fermeture, catégories cochées, skill épinglé une fois, lignes envoyées ; jamais d'avis « Skills » (famille native). */
import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";

import { createSend } from "../../../src/features/chat/core/send";

function monter(
  outils: Record<string, boolean>,
  reglages: Record<string, unknown> = {},
  fonctions: Record<string, unknown> | null = null,
) {
  const toasts: { m: string; t?: string }[] = [];
  const generateResponse = vi.fn(() => Promise.resolve());
  const messages = ref<{ content?: string }[]>([]);
  const c = {
    r: {
      currentView: ref("settings"),
      settings: ref(reglages),
      features: ref(fonctions),
      inputMessage: ref(""),
      isStreaming: ref(false),
      currentChatId: ref("c1"),
      messages,
      inputRef: ref(null),
    },
    ctx: {
      showToast: (m: string, t?: string) => void toasts.push({ m, t }),
      closeSettings: vi.fn(),
      loadSettingsData: vi.fn(),
    },
    e: {
      localTools: ref({ ...outils }),
      assistantForm: ref({ open: false, id: "", values: {} as Record<string, string> }),
      planMode: ref(false),
      attachedFiles: ref([]),
    },
    f: { composeRestoreDraft: null },
    l: {
      autoResize: () => undefined,
      generateResponse,
      ragEnAttente: () => [],
      voice: () => ({ stopDictation: () => undefined }),
    },
  };
  const pinnedSkills = { value: [] as { name: string }[] };
  const startNewChat = vi.fn(() => Promise.resolve());
  const envoi = createSend(
    c as never,
    {
      closeMentionDropdown: () => undefined,
      pinnedSkills,
      images: { imageMode: ref(false) },
      ensureServerChat: () => Promise.resolve("c1"),
      startNewChat,
    } as never,
  );
  return { c, envoi, toasts, generateResponse, pinnedSkills, startNewChat };
}

describe("openAssistant", () => {
  it("ouvre le formulaire préremplit, ignore un id inconnu", () => {
    const { c, envoi } = monter({});
    envoi.openAssistant("routine", { objectif: "Veille" });
    expect(c.e.assistantForm.value).toMatchObject({
      open: true,
      id: "routine",
      values: { objectif: "Veille" },
    });
    envoi.openAssistant("inconnu");
    expect(c.e.assistantForm.value.id).toBe("routine");
  });
});

describe("launchAssistantForm", () => {
  it("champ requis vide : toast d'erreur, formulaire resté ouvert, rien envoyé", async () => {
    const { c, envoi, toasts, generateResponse } = monter({ skill: false, routine: false });
    envoi.openAssistant("routine");
    await envoi.launchAssistantForm();
    expect(toasts).toEqual([{ m: "Objectif requis", t: "error" }]);
    expect(c.e.assistantForm.value.open).toBe(true);
    expect(generateResponse).not.toHaveBeenCalled();
  });

  it("ferme le formulaire, épingle le skill et envoie les lignes ; aucune catégorie à cocher pour une routine", async () => {
    const { c, envoi, toasts, generateResponse, pinnedSkills, startNewChat } = monter({ fs: false });
    envoi.openAssistant("routine", { objectif: "Résumer les tickets", quand: "lundi 8 h" });
    await envoi.launchAssistantForm();
    expect(c.e.assistantForm.value.open).toBe(false);
    expect(c.r.currentView.value).toBe("chat");
    expect(startNewChat).toHaveBeenCalledOnce();
    expect(c.e.localTools.value).toEqual({ fs: false });
    expect(pinnedSkills.value.map((s) => s.name)).toEqual(["create-a-routine"]);
    expect(toasts).toEqual([]);
    const envoye = c.r.messages.value[0]?.content ?? "";
    expect(envoye).toContain("**Objectif :** Résumer les tickets");
    expect(envoye).toContain("**Quand :** lundi 8 h");
    expect(generateResponse).toHaveBeenCalledOnce();
  });

  it("double clic sur « Commencer l'entretien » : le second lancement ne relance rien", async () => {
    const { envoi, startNewChat, generateResponse } = monter({ skill: true });
    envoi.openAssistant("routine", { objectif: "Résumer", quand: "lundi" });
    await Promise.all([envoi.launchAssistantForm(), envoi.launchAssistantForm()]);
    expect(startNewChat).toHaveBeenCalledOnce();
    expect(generateResponse).toHaveBeenCalledOnce();
  });

  it("skill épinglé une seule fois ; la catégorie Fichiers est cochée, sans avis", async () => {
    const { c, envoi, toasts, pinnedSkills } = monter({ fs: false });
    envoi.openAssistant("skill", { sujet: "Déployer" });
    await envoi.launchAssistantForm();
    envoi.openAssistant("skill", { sujet: "Déployer encore" });
    await envoi.launchAssistantForm();
    expect(pinnedSkills.value).toHaveLength(1);
    expect(c.e.localTools.value).toEqual({ fs: true });
    expect(toasts).toEqual([]);
  });

  it("routine : réglage « Créer des routines » coupé, toast ; sinon silence, même sans aucune catégorie", async () => {
    const coupe = monter({ skill: true }, { routine_tool_enabled: false });
    coupe.envoi.openAssistant("routine", { objectif: "Veille" });
    await coupe.envoi.launchAssistantForm();
    expect(coupe.toasts.map((x) => x.m)).toEqual([
      "Création de routines coupée (Paramètres › Fonctionnalités) : l’assistant rédigera la routine sans pouvoir l’enregistrer",
    ]);
    const sansSkill = monter({}, {});
    sansSkill.envoi.openAssistant("routine", { objectif: "Veille" });
    await sansSkill.envoi.launchAssistantForm();
    expect(sansSkill.toasts).toEqual([]);
    const ok = monter({ skill: true }, { routine_tool_enabled: true });
    ok.envoi.openAssistant("routine", { objectif: "Veille" });
    await ok.envoi.launchAssistantForm();
    expect(ok.toasts).toEqual([]);
  });

  it("agent : sous-agents coupés par l'administrateur, toast ; fonction présente ou inconnue, silence", async () => {
    const coupe = monter({ skill: true }, {}, { agents: false });
    coupe.envoi.openAssistant("agent", { nom: "revue-sql", mission: "Relire" });
    await coupe.envoi.launchAssistantForm();
    expect(coupe.toasts.map((x) => x.m)).toEqual([
      "Sous-agents coupés par l’administrateur : l’assistant rédigera l’agent sans pouvoir l’enregistrer",
    ]);
    expect(coupe.pinnedSkills.value.map((s) => s.name)).toEqual(["create-an-agent"]);
    for (const fonctions of [{ agents: true }, null]) {
      const ok = monter({ skill: true }, {}, fonctions);
      ok.envoi.openAssistant("agent", { nom: "revue-sql", mission: "Relire" });
      await ok.envoi.launchAssistantForm();
      expect(ok.toasts).toEqual([]);
    }
  });

  it("une catégorie absente sans message propre reste silencieuse", async () => {
    const { envoi, toasts } = monter({ skill: true });
    envoi.openAssistant("skill", { sujet: "X" });
    await envoi.launchAssistantForm();
    expect(toasts).toEqual([]);
  });
});
