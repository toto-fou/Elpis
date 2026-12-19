// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/ouverture.test.ts — Paramètres : la fenêtre s'affiche avant toute réponse, document et onglet se relisent en parallèle, une saisie faite pendant la lecture est gardée puis enregistrée. */
import { nextTick, ref } from "vue";
import * as Vue from "vue";
import { describe, expect, it } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { setupSettings } from "../../src/features/settings/settings";
import type { SettingsContext, SettingsRefs, AppSettings } from "../../src/features/settings/types";
import { HttpClient } from "../../src/platform/http/client";
import { fetchManuel, json, vider } from "../aides";

/** Réglages du compte « alice », document `initial` déjà lu une fois (démarrage de l'application). */
async function monter(initial: AppSettings) {
  const { fetch, appels } = fetchManuel();
  const settings = ref<AppSettings>(initial);
  const user = ref({ username: "alice" });
  const refs: SettingsRefs = {
    user,
    settings,
    config: ref({ active_mcp_ids: [] }),
    inputMessage: ref(""),
    inputRef: ref(null),
  };
  const toasts: string[] = [];
  const http = new HttpClient(new SessionManager(), fetch);
  const ctx: SettingsContext = {
    showToast: (m, type) => void toasts.push(`${type ?? "success"}: ${m}`),
    http,
    openConfirm: () => Promise.resolve(true),
    openPrompt: () => Promise.resolve(null),
  };
  const R = setupSettings(Vue, refs, ctx, http);
  const urls = (): string[] => appels.map((a) => `${a.init?.method ?? "GET"} ${a.url.split("?")[0]}`);
  /** Répond à la première requête encore en attente dont l'URL commence par `debut`. */
  const repondre = (debut: string, corps: unknown, methode = "GET", statut = 200): void => {
    const a = appels.find((x) => x.url.startsWith(debut) && (x.init?.method ?? "GET") === methode);
    if (!a) throw new Error(`aucune requête ${methode} ${debut}`);
    appels.splice(appels.indexOf(a), 1);
    a.repondre(json(corps, statut));
  };
  const lecture = R.loadSettingsData();
  repondre("/api/settings", initial);
  await lecture;
  return { R, settings, urls, repondre, toasts, user };
}

describe("ouverture des Paramètres", () => {
  it("affiche la fenêtre sans attendre le réseau ; document et dernier onglet partent ensemble", async () => {
    const { R, urls } = await monter({ assistant_name: "Elpis" });
    R.settingsTab.value = "usage";
    void R.openSettings();
    expect(R.showSettingsModal.value).toBe(true);
    await vider();
    expect(urls()).toContain("GET /api/settings");
    expect(urls()).toContain("GET /api/usage/me");
  });

  it("une saisie faite pendant la lecture n'est ni écrasée ni perdue", async () => {
    const { R, settings, urls, repondre } = await monter({ assistant_name: "Elpis", system_prompt: "" });
    const ouverture = R.openSettings();
    settings.value.system_prompt = "Réponds en français.";
    await nextTick();
    expect(R.settingsDirty.value).toBe(true);
    repondre("/api/settings", { assistant_name: "Zoé", system_prompt: "ancien" });
    await ouverture;
    expect(settings.value.system_prompt).toBe("Réponds en français.");
    expect(settings.value.assistant_name).toBe("Zoé");
    await vider();
    const put = urls().filter((u) => u === "PUT /api/settings");
    expect(put).toHaveLength(1);
  });

  it("l'instantané est le document reçu : une valeur changée ailleurs n'est pas une modification", async () => {
    const { R, settings, repondre } = await monter({ assistant_name: "Elpis" });
    const ouverture = R.openSettings();
    repondre("/api/settings", { assistant_name: "Zoé" });
    await ouverture;
    expect(settings.value.assistant_name).toBe("Zoé");
    expect(R.settingsDirty.value).toBe(false);
  });

  it("document changé ailleurs, onglet lent : l'instantané suit le document reçu, rien n'est réécrit", async () => {
    const { R, settings, urls, repondre, toasts } = await monter({ assistant_name: "Elpis" });
    R.settingsTab.value = "usage";
    void R.openSettings();
    await vider();
    repondre("/api/settings", { assistant_name: "Zoé" });
    await vider();
    expect(settings.value.assistant_name).toBe("Zoé");
    expect(R.settingsDirty.value).toBe(false);
    // GET /api/usage/me reste sans réponse au-delà du délai de l'enregistrement automatique.
    await new Promise((r) => setTimeout(r, 900));
    await vider();
    expect(urls().filter((u) => u === "PUT /api/settings")).toEqual([]);
    expect(toasts).toEqual([]);
  });

  it("un document identique ne remplace pas celui affiché", async () => {
    const { R, settings, repondre } = await monter({});
    const premiere = R.openSettings();
    repondre("/api/settings", { assistant_name: "Zoé" });
    await premiere;
    const affiche = settings.value;
    await R.closeSettings(true);
    const seconde = R.openSettings();
    repondre("/api/settings", { assistant_name: "Zoé" });
    await seconde;
    expect(settings.value).toBe(affiche);
  });

  it("fenêtre déjà ouverte : un autre onglet demandé garde la saisie en attente", async () => {
    const { R, settings, urls, repondre } = await monter({});
    const ouverture = R.openSettings();
    repondre("/api/settings", { system_prompt: "" });
    await ouverture;
    settings.value.system_prompt = "en cours";
    await nextTick();
    void R.openSettingsTab("usage");
    await vider();
    expect(settings.value.system_prompt).toBe("en cours");
    expect(R.settingsDirty.value).toBe(true);
    expect(urls().filter((u) => u === "GET /api/settings")).toHaveLength(0);
  });

  it("changement de compte : la fenêtre attend le document du nouveau compte", async () => {
    const { R, settings, repondre, user } = await monter({ system_prompt: "Prompt d'alice" });
    user.value = { username: "bob" };
    const ouverture = R.openSettings();
    await vider();
    expect(R.showSettingsModal.value).toBe(false);
    repondre("/api/settings", { system_prompt: "Prompt de bob" });
    await vider();
    expect(R.showSettingsModal.value).toBe(true);
    expect(settings.value.system_prompt).toBe("Prompt de bob");
    repondre("/api/settings", { system_prompt: "Prompt de bob" });
    await ouverture;
  });

  it("/memory ouvre l'onglet Mémoire sans relire l'onglet précédent", async () => {
    const { R, urls } = await monter({});
    R.settingsTab.value = "usage";
    void R.openSettingsTab("memory");
    expect(R.settingsTab.value).toBe("memory");
    expect(R.showSettingsModal.value).toBe(true);
    await vider();
    expect(urls()).toContain("GET /api/memory/state");
    expect(urls()).not.toContain("GET /api/usage/me");
  });
});

describe("fermeture des Paramètres", () => {
  it("Échap ferme dans la même tâche ; l'écriture en attente part, la relecture attend sa fin, l'échec est signalé", async () => {
    const { R, settings, urls, repondre, toasts } = await monter({});
    const ouverture = R.openSettings();
    repondre("/api/settings", { assistant_name: "Elpis" });
    await ouverture;
    settings.value.assistant_name = "Vite";
    await nextTick();
    void R.closeSettings();
    expect(R.showSettingsModal.value).toBe(false);
    await vider();
    const surDocument = (): string[] => urls().filter((u) => u.endsWith(" /api/settings"));
    expect(surDocument()).toEqual(["PUT /api/settings"]);
    repondre("/api/settings", { detail: "non" }, "PUT", 500);
    await vider();
    expect(settings.value.assistant_name).toBe("Elpis");
    expect(toasts.at(-1)).toMatch(/^error: /);
    expect(surDocument()).toEqual(["GET /api/settings"]);
  });

  it("un gabarit en cours de saisie, qui ne s'enregistre pas seul, demande encore de confirmer", async () => {
    const { R, repondre } = await monter({});
    const ouverture = R.openSettings();
    repondre("/api/settings", {});
    await ouverture;
    await R.startNewTemplate();
    if (R.templateForm.value) R.templateForm.value.name = "brouillon";
    const fermeture = R.closeSettings();
    expect(R.showSettingsModal.value).toBe(true);
    await fermeture;
    expect(R.showSettingsModal.value).toBe(false);
    expect(R.templateForm.value).toBeNull();
  });

  it("a saved template with copies of a list opens with a name for each, without a change to save", async () => {
    const { R } = await monter({});
    const list = '{{step | select:options=["a","b"]}}';
    await R.editTemplate({ id: 5, name: "flow", title: "Flow", content: `${list} ${list}` } as never);
    expect(R.templateForm.value?.content).toBe(`${list} {{step_2 | select:options=["a","b"]}}`);
    expect(R.templateDirty.value).toBe(false);
  });

  it("an example keeps what the form holds: the template being edited, its title, the question before leaving", async () => {
    const { R } = await monter({});
    const example = { name: "resume", title: "Résumé", content: "Résume {{texte}}" };
    await R.editTemplate({ id: 5, name: "mine", title: "Mine", content: "a\r\nb" } as never);
    expect(R.templateForm.value?.content).toBe("a\nb");
    expect(R.templateDirty.value).toBe(false);
    if (R.templateForm.value) R.templateForm.value.content = "";
    R.useTemplateExample(example);
    expect(R.templateForm.value).toEqual({ id: 5, name: "mine", title: "Mine", content: "Résume {{texte}}" });
    expect(R.templateDirty.value).toBe(true);
    await R.startNewTemplate();
    if (R.templateForm.value) R.templateForm.value.title = "Ma synthèse";
    R.useTemplateExample(example);
    expect(R.templateForm.value).toMatchObject({ id: null, name: "ma-synthese", title: "Ma synthèse" });
    await R.cancelTemplateEdit();
    expect(R.templateForm.value).toBeNull();
    R.useTemplateExample(example);
    expect(R.templateForm.value).toEqual({ id: null, ...example });
    expect(R.templateDirty.value).toBe(false);
  });
});
