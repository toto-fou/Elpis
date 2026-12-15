// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/affichage-chat.test.ts — préférences d'affichage du chat : lecture normalisée, compatibilité de « Masquer le raisonnement », domaine injecté, classe de densité, liste de l'écran. */
/* eslint-disable vue/one-component-per-file -- racine et enfant sonde du test d'injection */
import { createApp, defineComponent, h, nextTick, reactive } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import {
  COMPACT_THREAD_CLASS,
  CONTEXT_DISPLAYS,
  DENSITIES,
  WORKFLOWS,
  provideChatPreferences,
  readChatPreferences,
  METRICS_DISPLAYS,
  DEFAULT_CHAT_PREFERENCES,
  useChatPreferences,
  THINKING_DISPLAYS,
  DISPLAY_SETTINGS,
} from "../../src/features/settings/chat-display";
import type { ChatPreferences } from "../../src/features/settings/chat-display";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.className = "";
});

/** Monte une racine qui fournit (ou non) les préférences et un enfant qui les lit. */
function monter(reglages: Record<string, unknown>, fournir = true): () => ChatPreferences {
  let lu: ChatPreferences | null = null;
  const Enfant = defineComponent({
    setup() {
      lu = useChatPreferences();
      return () => h("span");
    },
  });
  const Racine = defineComponent({
    setup() {
      if (fournir) provideChatPreferences(() => reglages);
      return () => h(Enfant);
    },
  });
  app = createApp(Racine);
  app.mount(document.createElement("div"));
  return () => lu as unknown as ChatPreferences;
}

describe("readChatPreferences", () => {
  it("par défaut : déroulé chronologie, contexte en jetons, réflexions repliées, métriques complètes, confortable", () => {
    for (const s of [undefined, null, "x", 3, {}])
      expect(readChatPreferences(s)).toEqual({
        workflow: "timeline",
        context: "tokens",
        thinking: "collapsed",
        metrics: "full",
        density: "comfortable",
      });
  });

  it("lit chaque valeur permise, et ramène toute autre au défaut", () => {
    const p = readChatPreferences({
      chat_workflow: "terminal",
      context_display: "ring",
      thinking_display: "expanded",
      footer_metrics: "essential",
      thread_density: "compact",
    });
    expect(p).toMatchObject({
      workflow: "terminal",
      context: "ring",
      thinking: "expanded",
      metrics: "essential",
      density: "compact",
    });
    const q = readChatPreferences({
      chat_workflow: "Terminal",
      context_display: 1,
      thinking_display: null,
      footer_metrics: ["full"],
      thread_density: true,
    });
    expect(q).toEqual(DEFAULT_CHAT_PREFERENCES);
  });

  it("« Masquer le raisonnement » coché masque les réflexions tant qu'aucun choix n'est fait", () => {
    expect(readChatPreferences({ hide_thinking: true }).thinking).toBe("hidden");
    expect(readChatPreferences({ hide_thinking: "oui" }).thinking).toBe("collapsed");
    expect(readChatPreferences({ hide_thinking: true, thinking_display: "expanded" }).thinking).toBe(
      "expanded",
    );
  });

  it("l'ancienne clé « Masquer les captures web » n'a plus d'effet sur l'affichage", () => {
    expect(readChatPreferences({ hide_web_screenshots: true })).toEqual(DEFAULT_CHAT_PREFERENCES);
  });
});

describe("provideChatPreferences", () => {
  it("suit les réglages et pose la classe compacte sur le body", async () => {
    const reglages = reactive<Record<string, unknown>>({});
    const lu = monter(reglages);
    expect(lu().workflow).toBe("timeline");
    expect(document.body.classList.contains(COMPACT_THREAD_CLASS)).toBe(false);
    reglages["chat_workflow"] = "work_block";
    reglages["thread_density"] = "compact";
    await nextTick();
    expect(lu().workflow).toBe("work_block");
    expect(document.body.classList.contains(COMPACT_THREAD_CLASS)).toBe(true);
    reglages["thread_density"] = "comfortable";
    await nextTick();
    expect(document.body.classList.contains(COMPACT_THREAD_CLASS)).toBe(false);
  });

  it("hors racine, un composant lit les valeurs par défaut", () => {
    expect(monter({ chat_workflow: "terminal" }, false)()).toEqual(DEFAULT_CHAT_PREFERENCES);
  });
});

describe("DISPLAY_SETTINGS", () => {
  it("chaque réglage propose exactement les valeurs permises, et le déroulé une aide par valeur", () => {
    const attendu: Record<string, readonly string[]> = {
      chat_workflow: WORKFLOWS,
      context_display: CONTEXT_DISPLAYS,
      thinking_display: THINKING_DISPLAYS,
      footer_metrics: METRICS_DISPLAYS,
      thread_density: DENSITIES,
    };
    expect(DISPLAY_SETTINGS.map((r) => r.key)).toEqual(Object.keys(attendu));
    for (const r of DISPLAY_SETTINGS) {
      expect(r.choices.map((c) => c.value)).toEqual([...(attendu[r.key] ?? [])]);
      expect(r.choices.every((c) => c.label.trim().length > 0)).toBe(true);
    }
    const deroule = DISPLAY_SETTINGS[0]!;
    expect(Object.keys(deroule.helps ?? {})).toEqual([...WORKFLOWS]);
  });

  it("lire renvoie la valeur normalisée de chaque réglage", () => {
    const p = readChatPreferences({ chat_workflow: "timeline", footer_metrics: "hidden" });
    expect(DISPLAY_SETTINGS.map((r) => r.read(p))).toEqual([
      "timeline",
      "tokens",
      "collapsed",
      "hidden",
      "comfortable",
    ]);
  });
});
