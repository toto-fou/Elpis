// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/echecs-clients.test.ts — Settings failures read through the typed client: one message per failure, the server detail only where the screen shows it, nothing more once the session has ended. */
import { DEFAUTS_REGLAGES_AGENTS } from "@elpis/contracts";
import * as Vue from "vue";
import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";

import { creerAgents } from "../../src/features/settings/agents";
import { creerPersistance } from "../../src/features/settings/persistance";
import { creerPrompts } from "../../src/features/settings/prompts";
import type { CtxReglages, RefsReglages, ReglagesApp, VueReglages } from "../../src/features/settings/types";
import { clientSurFetch, json, texte } from "../aides";

function ctxAvec(reponse: () => Response | null) {
  const toasts: { message: string; type?: string }[] = [];
  const ctx = {
    showToast: (message: string, type?: string) => void toasts.push({ message, type }),
    openConfirm: async () => true,
    openPrompt: async () => "Titre",
    http: clientSurFetch(async () => reponse()),
  } as unknown as CtxReglages;
  return { ctx, toasts };
}

describe("persistance : écriture des clés", () => {
  const ecrire = async (reponse: () => Response | null) => {
    const { ctx, toasts } = ctxAvec(reponse);
    const settings = ref({ assistant_name: "A" } as unknown as ReglagesApp);
    const rollback = vi.fn();
    const p = creerPersistance(Vue as unknown as VueReglages, settings, ctx);
    const ok = await p.persistKeys(["assistant_name"], { rollback });
    return { ok, toasts, rollback };
  };

  it.each([
    ["réseau coupé", () => null, "Erreur réseau : modification non enregistrée."],
    [
      "erreur serveur",
      () => texte("boom", 500),
      "Paramètres non enregistrés : réessayez, ou demandez à votre administrateur si le problème persiste.",
    ],
    [
      "trop volumineux",
      () => json({ detail: "x" }, 413),
      "Données trop volumineuses : raccourcissez le prompt système.",
    ],
    ["refus avec détail", () => json({ detail: "Nom trop long" }, 400), "Nom trop long"],
    [
      "refus sans détail",
      () => texte("nope", 400),
      "Paramètres non enregistrés : vérifiez les valeurs puis réessayez.",
    ],
  ])("%s : un seul message, la valeur est rétablie", async (_nom, reponse, message) => {
    const { ok, toasts, rollback } = await ecrire(reponse);
    expect(ok).toBe(false);
    expect(toasts).toEqual([{ message, type: "error" }]);
    expect(rollback).toHaveBeenCalledOnce();
  });

  it("session finie (401) : valeur rétablie, aucun message de plus", async () => {
    const { ok, toasts, rollback } = await ecrire(() => json({ detail: "x" }, 401));
    expect(ok).toBe(false);
    expect(toasts).toEqual([]);
    expect(rollback).toHaveBeenCalledOnce();
  });

  it("succès : enregistré", async () => {
    const { ok, toasts } = await ecrire(() => json({ ok: true }));
    expect(ok).toBe(true);
    expect(toasts.map((t) => t.message)).toEqual(["Enregistré"]);
  });
});

describe("prompts", () => {
  function monter(reponse: () => Response | null) {
    const { ctx, toasts } = ctxAvec(reponse);
    const refs = {
      inputMessage: ref(""),
      inputRef: ref(null),
    } as unknown as RefsReglages;
    const p = creerPrompts(Vue as unknown as VueReglages, refs, ctx, ref(false), {
      closeSettings: async () => undefined,
    } as never);
    return { p, toasts };
  }

  it("liste en erreur serveur : message pour l'administrateur ; réseau coupé : message simple", async () => {
    const a = monter(() => texte("boom", 500));
    await a.p.loadSavedPrompts();
    expect(a.toasts.map((t) => t.message)).toEqual([
      "Liste des prompts indisponible : demandez à votre administrateur.",
    ]);
    const b = monter(() => null);
    await b.p.loadSavedPrompts();
    expect(b.toasts.map((t) => t.message)).toEqual(["Erreur réseau"]);
  });

  it("liste : session finie sans message ; corps inattendu signalé", async () => {
    const a = monter(() => json({ detail: "x" }, 401));
    await a.p.loadSavedPrompts();
    expect(a.toasts).toEqual([]);
    const b = monter(() => json({ items: "x" }));
    await b.p.loadSavedPrompts();
    expect(b.toasts).toHaveLength(1);
  });

  it("partage refusé : le détail du serveur ; échec technique : texte fixe", async () => {
    const a = monter(() => json({ detail: "Destinataire inconnu" }, 400));
    a.p.promptToShare.value = { id: 1 } as never;
    a.p.shareTargetUsers.value = [2];
    await a.p.confirmShare();
    expect(a.toasts).toEqual([{ message: "Destinataire inconnu", type: "error" }]);
    expect(a.p.shareSending.value).toBe(false);
    const b = monter(() => texte("boom", 500));
    b.p.promptToShare.value = { id: 1 } as never;
    b.p.shareTargetUsers.value = [2];
    await b.p.confirmShare();
    expect(b.toasts).toEqual([
      {
        message:
          "Partage non confirmé : vérifiez auprès des destinataires ou demandez à votre administrateur.",
        type: "error",
      },
    ]);
  });

  it("template save or delete: a server failure is unconfirmed, a refusal gives its detail", async () => {
    const UNCONFIRMED = "non confirmé : vérifiez la liste ou demandez à votre administrateur.";
    const form = { id: null, name: "bug", title: "", content: "x" };
    const a = monter(() => texte("boom", 500));
    a.p.templateForm.value = { ...form };
    await a.p.saveTemplate();
    expect(a.p.templateFormError.value).toBe("Enregistrement " + UNCONFIRMED);
    await a.p.deleteTemplate({ id: 3, name: "bug" } as never);
    expect(a.toasts.map((t) => t.message)).toEqual([
      "Suppression non confirmée : vérifiez la liste ou demandez à votre administrateur.",
    ]);
    const b = monter(() => json({ detail: "Nom déjà pris" }, 409));
    b.p.templateForm.value = { ...form };
    await b.p.saveTemplate();
    expect(b.p.templateFormError.value).toBe("Nom déjà pris");
  });

  it("sauvegarde d'un prompt en échec : un message", async () => {
    const a = monter(() => texte("boom", 500));
    await a.p.saveThisPrompt("contenu");
    expect(a.toasts.map((t) => t.message)).toEqual([
      "Sauvegarde du prompt impossible : demandez à votre administrateur.",
    ]);
  });
});

describe("agent templates", () => {
  const load = async (answer: () => Response | null) => {
    const { ctx, toasts } = ctxAvec(answer);
    const settings = ref({} as ReglagesApp);
    const vue = Vue as unknown as VueReglages;
    const agents = creerAgents(vue, settings, ctx, creerPersistance(vue, settings, ctx));
    await agents.loadAgentTemplates(true);
    return toasts.map((t) => t.message);
  };

  it("a server failure refers to the administrator; a lost network keeps its text; a session end adds nothing", async () => {
    expect(await load(() => texte("boom", 500))).toEqual([
      "Modèles d'agents indisponibles (capacités affichées comme inconnues) : demandez à votre administrateur.",
    ]);
    expect(await load(() => null)).toEqual([
      "Modèles d'agents indisponibles : capacités affichées comme inconnues.",
    ]);
    expect(await load(() => json({ detail: "x" }, 401))).toEqual([]);
  });

  it("an answer without any template refers to the administrator", async () => {
    const empty = {
      templates: [],
      read_only_policy: DEFAUTS_REGLAGES_AGENTS.read_only,
      thinking_policy: DEFAUTS_REGLAGES_AGENTS.thinking,
      user_browser_session_allowed: true,
    };
    expect(await load(() => json(empty))).toEqual([
      "Modèles d'agents indisponibles (capacités affichées comme inconnues) : demandez à votre administrateur.",
    ]);
  });
});
