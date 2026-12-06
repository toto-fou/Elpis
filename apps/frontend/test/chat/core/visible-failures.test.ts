// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/core/visible-failures.test.ts — failures that used to be swallowed now reach the user (stop request, saved tools). */
import * as Vue from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GestionnaireSession } from "../../../src/features/auth/session";
import { setupChat } from "../../../src/features/chat/core/chat";
import type { ModulesChat } from "../../../src/features/chat/core/chat";
import type { CtxChat, MessageChat, RefsRacineChat } from "../../../src/features/chat/core/types";
import { clientSurFetch, sessionDeTest } from "../../aides";

type Api = Record<string, unknown> & { stopGeneration(): void };

// Modules du chat simulés (échantillonnage, voix, images) : le cœur ne lit que ces membres.
const MODULES = {
  echantillonnage: () => ({
    showSamplingPanel: Vue.ref(false),
    samplingOverride: Vue.ref({}),
    loadEffectiveParams: () => undefined,
    _cleanSamplingOverride: () => null,
  }),
  voix: () => ({
    voiceState: Vue.ref("arrete"),
    cancelVoice: () => undefined,
    stopDictation: () => undefined,
    onAssistantStart: () => undefined,
    onAssistantStream: () => undefined,
    onAssistantToolStream: () => undefined,
    onAssistantFinal: () => undefined,
  }),
  images: () => ({
    imageMode: Vue.ref(false),
    imageAvailable: Vue.ref(false),
    imageViewer: Vue.ref(null),
    imageGallery: Vue.ref(null),
    imagePop: Vue.ref(null),
    imageEscape: () => false,
    closeImageViewer: () => undefined,
    closeImageGallery: () => undefined,
    toggleImageMode: async () => false,
    closeImageMode: () => undefined,
    buildImageRequest: () => ({}),
    clearImageEditRef: () => undefined,
    loadImageStatus: async () => null,
  }),
} as unknown as ModulesChat;

function makeRefs(messages: MessageChat[] = []): RefsRacineChat {
  return {
    user: Vue.ref({ id: 1 }),
    settings: Vue.ref({ enable_editor: false }),
    config: Vue.ref({ active_mcp_ids: [] }),
    messages: Vue.ref(messages),
    currentChatId: Vue.ref("c1"),
    inputMessage: Vue.ref(""),
    inputRef: Vue.ref(null),
    isStreaming: Vue.ref(false),
    currentView: Vue.ref("chat"),
    isUserScrolling: Vue.ref(false),
    features: Vue.ref({}),
  } as RefsRacineChat;
}

function makeCtx(toasts: string[] = []): CtxChat {
  return {
    showToast: (m: string, t?: string) => void toasts.push((t || "") + ":" + m),
    http: clientSurFetch(async () => new Response("{}", { status: 404 })),
    openConfirm: async () => true,
    openPrompt: async () => null,
    systemAlert: Vue.ref(null),
    liveLogs: Vue.ref(null),
  } as unknown as CtxChat;
}

function mount(
  r: RefsRacineChat,
  c: CtxChat = makeCtx(),
  session: GestionnaireSession = sessionDeTest(),
): { api: Api; scope: Vue.EffectScope; session: GestionnaireSession } {
  const scope = Vue.effectScope();
  const api = scope.run(() => setupChat(session, r, c, MODULES)) as unknown as Api;
  return { api, scope, session };
}

const scopes: Vue.EffectScope[] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  for (const s of scopes.splice(0)) s.stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function mountWith(
  statut: number | "null",
  toasts: string[],
  delayMs = 0,
): { api: Api; r: RefsRacineChat; session: GestionnaireSession } {
  const c = makeCtx(toasts);
  const session = sessionDeTest();
  c.http = clientSurFetch(async (): Promise<Response | null> => {
    if (delayMs) await new Promise((ok) => setTimeout(ok, delayMs));
    if (statut === "null") return null;
    return new Response("{}", { status: statut });
  }, session);
  const r = makeRefs([{ role: "user", content: "Q" }]);
  const m = mount(r, c, session);
  scopes.push(m.scope);
  return { api: m.api as Api, r, session: m.session };
}

describe("stop request", () => {
  it("shows a message when the server fails to take the stop request", async () => {
    const toasts: string[] = [];
    const { api } = mountWith(500, toasts);
    api.stopGeneration();
    await vi.advanceTimersByTimeAsync(0);
    expect(toasts.filter((t) => t.includes("L'arrêt n'a pas pu être demandé"))).toHaveLength(1);
    expect(toasts[0]).toContain("demandez à votre administrateur");
  });

  it("shows a message when the stop request gets no response", async () => {
    const toasts: string[] = [];
    const { api } = mountWith("null", toasts);
    api.stopGeneration();
    await vi.advanceTimersByTimeAsync(0);
    expect(toasts.some((t) => t.startsWith("error:L'arrêt n'a pas pu être demandé"))).toBe(true);
  });

  it("stays quiet when the run is already gone (404)", async () => {
    const toasts: string[] = [];
    const { api } = mountWith(404, toasts);
    api.stopGeneration();
    await vi.advanceTimersByTimeAsync(0);
    expect(toasts.filter((t) => t.includes("L'arrêt"))).toEqual([]);
  });
});

describe("session ended (401 or logout)", () => {
  it("does not toast a stop request that gets no response once the user is gone", async () => {
    const toasts: string[] = [];
    const { api, session } = mountWith("null", toasts, 50);
    api.stopGeneration();
    session.fermer("expiration");
    await vi.advanceTimersByTimeAsync(100);
    expect(toasts).toEqual([]);
  });

  it("does not toast a stop request issued during logout", async () => {
    const toasts: string[] = [];
    const { api, session } = mountWith("null", toasts);
    session.fermer("expiration");
    api.stopGeneration();
    await vi.advanceTimersByTimeAsync(0);
    expect(toasts).toEqual([]);
  });

  it("does not toast the saved tools when the session ended before the answer", async () => {
    const toasts: string[] = [];
    const { api, session } = mountWith("null", toasts, 5000);
    const outils = api["localTools"] as Vue.Ref<Record<string, boolean>>;
    outils.value = { ...outils.value, shell: true };
    await vi.advanceTimersByTimeAsync(700);
    session.fermer("expiration");
    await vi.advanceTimersByTimeAsync(6000);
    expect(toasts.filter((t) => t.includes("outils choisis"))).toEqual([]);
  });
});

describe("saved tools", () => {
  it("warns when the tool selection gets no response", async () => {
    const toasts: string[] = [];
    const { api } = mountWith("null", toasts);
    const outils = api["localTools"] as Vue.Ref<Record<string, boolean>>;
    outils.value = { ...outils.value, shell: true };
    await vi.advanceTimersByTimeAsync(700);
    expect(toasts.filter((t) => t.includes("Erreur réseau"))).toHaveLength(1);
  });

  it("warns once when the tool selection of a chat cannot be saved", async () => {
    const toasts: string[] = [];
    const { api } = mountWith(500, toasts);
    const outils = api["localTools"] as Vue.Ref<Record<string, boolean>>;
    outils.value = { ...outils.value, shell: true };
    await vi.advanceTimersByTimeAsync(700);
    outils.value = { ...outils.value, web: true };
    await vi.advanceTimersByTimeAsync(700);
    expect(toasts.filter((t) => t.includes("outils choisis"))).toHaveLength(1);
  });
});
