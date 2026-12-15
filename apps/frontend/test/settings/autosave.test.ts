// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/enregistrement-auto.test.ts — Paramètres : chaque réglage s'enregistre à la modification, « Annuler » le rétablit, une écriture refusée rétablit la valeur. */
import { nextTick, ref } from "vue";
import * as Vue from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createToasts } from "../../src/app/root/chrome";
import { SessionManager } from "../../src/features/auth/session";
import { setupSettings } from "../../src/features/settings/settings";
import type { SettingsContext, SettingsRefs, AppSettings } from "../../src/features/settings/types";
import { HttpClient } from "../../src/platform/http/client";
import { json } from "../aides";

interface ToastVu {
  message: string;
  type?: string;
  onAction?: () => void;
  actionLabel?: string;
}

function monter(refuser: { valeur: boolean }, showToast?: SettingsContext["showToast"]) {
  const puts: Record<string, unknown>[] = [];
  const fetchFaux = (url: string, init?: RequestInit): Promise<Response> => {
    if (url === "/api/settings" && init?.method === "PUT") {
      puts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return Promise.resolve(refuser.valeur ? json({ detail: "non" }, 500) : json({ ok: true }));
    }
    if (url === "/api/settings")
      return Promise.resolve(json({ assistant_name: "Elpis", system_prompt: "Avant" }));
    if (url === "/api/mcp/shared-servers")
      return Promise.resolve(json({ ok: true, servers: [], can_publish: false }));
    // Listes lues à l'ouverture : un corps invalide serait signalé à l'utilisateur.
    return Promise.resolve(json({ items: [] }));
  };
  const toasts: ToastVu[] = [];
  const settings = ref<AppSettings>({});
  const refs: SettingsRefs = {
    user: ref({ username: "alice" }),
    settings,
    config: ref({ active_mcp_ids: [] }),
    inputMessage: ref(""),
    inputRef: ref(null),
  };
  const http = new HttpClient(new SessionManager(), fetchFaux);
  const ctx: SettingsContext = {
    showToast: showToast ?? ((message, type, o) => toasts.push({ message, type, ...o })),
    http,
    openConfirm: () => Promise.resolve(true),
    openPrompt: () => Promise.resolve(null),
  };
  const R = setupSettings(Vue, refs, ctx, http);
  return { R, puts, settings, toasts };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("enregistrement automatique des Paramètres", () => {
  it("écrit la clé modifiée après une pause, pas à chaque touche, avec un toast Annuler", async () => {
    const { R, puts, settings, toasts } = monter({ valeur: false });
    await R.openSettings();
    settings.value.assistant_name = "E";
    await nextTick();
    await vi.advanceTimersByTimeAsync(300);
    settings.value.assistant_name = "El";
    await nextTick();
    await vi.advanceTimersByTimeAsync(500);
    expect(puts).toEqual([]);
    await vi.advanceTimersByTimeAsync(500);
    expect(puts).toEqual([{ assistant_name: "El" }]);
    expect(R.settingsDirty.value).toBe(false);
    expect(toasts.at(-1)?.actionLabel).toBe("Annuler");
  });

  it("une rafale de saisies garde un seul toast ; Annuler ramène la valeur d'avant la rafale", async () => {
    const pile = createToasts();
    const { R, puts, settings } = monter({ valeur: false }, pile.showToast);
    await R.openSettings();
    for (const texte of ["Un", "Un deux", "Un deux trois"]) {
      settings.value.system_prompt = texte;
      await nextTick();
      await vi.advanceTimersByTimeAsync(1300);
    }
    expect(puts).toHaveLength(3);
    expect(pile.toasts.value).toHaveLength(1);
    const toast = pile.toasts.value[0];
    expect(toast?.message).toBe("Enregistré");
    expect(toast?.actionLabel).toBe("Annuler");
    toast?.onAction?.();
    await vi.advanceTimersByTimeAsync(50);
    expect(settings.value.system_prompt).toBe("Avant");
    expect(puts.at(-1)).toEqual({ system_prompt: "Avant" });
    await vi.advanceTimersByTimeAsync(6000);
    expect(pile.toasts.value).toHaveLength(0);
  });

  it("rafale sur deux champs : Annuler ramène les deux à leur valeur d'avant la rafale", async () => {
    const pile = createToasts();
    const { R, puts, settings } = monter({ valeur: false }, pile.showToast);
    await R.openSettings();
    settings.value.system_prompt = "Après";
    await nextTick();
    await vi.advanceTimersByTimeAsync(1300);
    settings.value.assistant_name = "Zoé";
    await nextTick();
    await vi.advanceTimersByTimeAsync(1300);
    expect(pile.toasts.value).toHaveLength(1);
    pile.toasts.value[0]?.onAction?.();
    await vi.advanceTimersByTimeAsync(50);
    expect(settings.value.system_prompt).toBe("Avant");
    expect(settings.value.assistant_name).toBe("Elpis");
    expect(puts.at(-1)).toEqual({ system_prompt: "Avant", assistant_name: "Elpis" });
  });

  it("Annuler rétablit la valeur précédente et la réécrit", async () => {
    const { R, puts, settings, toasts } = monter({ valeur: false });
    await R.openSettings();
    settings.value.assistant_name = "Zed";
    await nextTick();
    await vi.advanceTimersByTimeAsync(900);
    toasts.at(-1)?.onAction?.();
    await vi.advanceTimersByTimeAsync(50);
    expect(settings.value.assistant_name).toBe("Elpis");
    expect(puts.at(-1)).toEqual({ assistant_name: "Elpis" });
    await vi.advanceTimersByTimeAsync(2000);
    expect(puts).toHaveLength(2);
  });

  it("une écriture refusée est signalée et la valeur rétablie", async () => {
    const refuser = { valeur: true };
    const { R, settings, toasts } = monter(refuser);
    await R.openSettings();
    settings.value.assistant_name = "Zed";
    await nextTick();
    await vi.advanceTimersByTimeAsync(900);
    expect(settings.value.assistant_name).toBe("Elpis");
    expect(toasts.at(-1)?.type).toBe("error");
  });

  it("la fermeture est immédiate et enregistre quand même ce qui est en attente", async () => {
    const { R, puts, settings } = monter({ valeur: false });
    await R.openSettings();
    settings.value.assistant_name = "Vite";
    await nextTick();
    void R.closeSettings();
    expect(R.showSettingsModal.value).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(puts).toEqual([{ assistant_name: "Vite" }]);
  });

  it("rien n'est écrit tant que la fenêtre est fermée", async () => {
    const { R, puts, settings } = monter({ valeur: false });
    await R.loadSettingsData();
    settings.value.assistant_name = "Ailleurs";
    await nextTick();
    await vi.advanceTimersByTimeAsync(2000);
    expect(puts).toEqual([]);
  });
});
