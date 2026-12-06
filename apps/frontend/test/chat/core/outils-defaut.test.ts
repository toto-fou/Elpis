// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/core/outils-defaut.test.ts — outils cochés par défaut : appliqués à l'accueil dès le chargement du compte, comme « Nouveau chat » ; jamais sur un chat ouvert ou repris, ni quand le panneau MCP relit la liste. */
import * as Vue from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import { creerEtatChat } from "../../../src/features/chat/core/etat";
import type { CoeurChat } from "../../../src/features/chat/core/liens";
import { creerOutilsChat } from "../../../src/features/chat/core/outils-chat";
import type { MessageChat, RefsRacineChat, Utilisateur } from "../../../src/features/chat/core/types";
import { COMPTE_A, faireClient, json } from "../../aides";

const CATEGORIES = [
  { name: "fs", label: "Fichiers", default_on: true },
  { name: "chart", label: "Graphiques", default_on: true },
  { name: "web", label: "Web", default_on: false },
];
const SERVEURS = [
  { name: "wiki", default_on: true },
  { name: "tickets", default_on: false },
];

let portee: Vue.EffectScope | null = null;
afterEach(() => {
  portee?.stop();
  portee = null;
});

function monter(chat: string | null = null, messages: MessageChat[] = []) {
  const { http, session, appels } = faireClient({
    "/api/mcp/categories": json({ ok: true, categories: CATEGORIES }),
    "/api/mcp/manifest-servers": json({ ok: true, servers: SERVEURS }),
  });
  const r = {
    user: Vue.ref<Utilisateur | null>(null),
    settings: Vue.ref({}),
    config: Vue.ref({ active_mcp_ids: ["ancien"] }),
    messages: Vue.ref(messages),
    currentChatId: Vue.ref(chat),
  } as unknown as RefsRacineChat;
  const e = creerEtatChat();
  portee = Vue.effectScope();
  portee.run(() =>
    creerOutilsChat({ r, ctx: { http, showToast: () => undefined }, e } as unknown as CoeurChat, session),
  );
  const connecter = async (): Promise<void> => {
    r.user.value = COMPTE_A as unknown as Utilisateur;
    await vi.waitFor(() => expect(appels.map((a) => a.url)).toContain("/api/mcp/manifest-servers"));
    await new Promise((ok) => setTimeout(ok, 0));
  };
  return { r, e, connecter, appels };
}

describe("outils cochés par défaut au chargement", () => {
  it("accueil vierge : dès l'arrivée du compte, les catégories et serveurs du manifeste par défaut sont cochés", async () => {
    const { r, e, connecter } = monter();
    await connecter();
    expect(e.localTools.value).toEqual({ fs: true, chart: true, web: false });
    expect(e.manifestTools.value).toEqual({ wiki: true, tickets: false });
    expect(r.config.value.active_mcp_ids).toEqual([]);
  });

  it("chat ouvert ou repris : rien n'est coché d'office, ses propres outils s'appliquent", async () => {
    for (const [chat, messages] of [
      ["c1", []],
      [null, [{ role: "user", content: "Bonjour" }]],
    ] as const) {
      const { r, e, connecter } = monter(chat, [...messages]);
      await connecter();
      expect(e.localTools.value).toEqual({ fs: false, chart: false, web: false });
      expect(r.config.value.active_mcp_ids).toEqual(["ancien"]);
      portee?.stop();
    }
  });

  it("le panneau MCP relit la liste sans recocher ce que l'utilisateur a décoché", async () => {
    const { e, connecter, appels } = monter();
    await connecter();
    e.localTools.value = { ...e.localTools.value, fs: false };
    const avant = appels.length;
    e.showMcpPanel.value = true;
    await vi.waitFor(() => expect(appels.length).toBeGreaterThanOrEqual(avant + 2));
    await new Promise((ok) => setTimeout(ok, 0));
    expect(e.localTools.value).toEqual({ fs: false, chart: true, web: false });
  });
});
