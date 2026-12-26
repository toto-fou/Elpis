// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/composer/slash-chat.test.ts — the "/" menu in the whole chat: what leaves for the server, the chat opened meanwhile, the end of a session or of a model's load. */
import * as Vue from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SessionManager } from "../../../src/features/auth/session";
import { setupChat } from "../../../src/features/chat/core/chat";
import type { ChatModules } from "../../../src/features/chat/core/chat";
import type { ChatContext, ChatRootRefs } from "../../../src/features/chat/core/types";
import { clientSurFetch, json, vider } from "../../aides";

const MODULES = {
  sampling: () => ({
    showSamplingPanel: Vue.ref(false),
    samplingOverride: Vue.ref({}),
    loadEffectiveParams: () => undefined,
    _cleanSamplingOverride: () => null,
  }),
  voice: () => ({
    voiceState: Vue.ref("stopped"),
    cancelVoice: () => undefined,
    stopDictation: () => undefined,
    onAssistantStart: () => undefined,
    onAssistantFinal: () => undefined,
  }),
  images: () => ({}),
} as unknown as ChatModules;

interface Api {
  handleInputInput(): Promise<void>;
  handleStreamEvent(e: Record<string, unknown>): Promise<void>;
  sendMessage(): Promise<void>;
  loadChat(id: string, options?: { force: boolean }): Promise<void>;
  resetOnLogout(explicit: boolean): void;
  slashDismiss(outside: boolean): void;
  toggleSkill(skill: { name: string; description: string; domain: string }): void;
  readonly showSlash: Vue.Ref<boolean>;
  readonly planMode: Vue.Ref<boolean>;
  readonly selectedConnector: Vue.Ref<string>;
  readonly pinnedSkills: Vue.Ref<readonly unknown[]>;
}

const scopes: Vue.EffectScope[] = [];
afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

function mount(isStreaming = false) {
  const el = document.createElement("textarea");
  document.body.append(el);
  const messages = isStreaming
    ? [{ role: "assistant", content: "", isStreaming }]
    : [{ role: "user", content: "a" }];
  const r = {
    user: Vue.ref(null),
    settings: Vue.ref({ enable_editor: false }),
    config: Vue.ref({ active_mcp_ids: [] }),
    messages: Vue.ref(messages),
    currentChatId: Vue.ref("c1"),
    inputMessage: Vue.ref(""),
    inputRef: Vue.ref(el),
    isStreaming: Vue.ref(isStreaming),
    currentView: Vue.ref("chat"),
    isUserScrolling: Vue.ref(false),
    features: Vue.ref({}),
  } as unknown as ChatRootRefs;
  const requests: string[] = [];
  /** Requests held until the test lets them go. */
  let hold: Promise<void> = Promise.resolve();
  const answer = async (url: string, init?: RequestInit): Promise<Response> => {
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const [path = ""] = url.split("?");
    if (path.endsWith("/plan-mode")) {
      requests.push(`plan ${String(body["plan_mode"])}`);
      await hold;
      return json({ ok: true, plan_mode: body["plan_mode"] });
    }
    if (path.endsWith("stream3"))
      requests.push(`send ${String((body["messages"] as { content: string }[]).at(-1)?.content)}`);
    if (path === "/api/llm/models") requests.push("models");
    if (path === "/api/llm/connectors/7/models") requests.push("connector 7");
    const chat = /\/api\/saved\/chats\/(c\d)$/.exec(path)?.[1];
    return chat
      ? json({ id: chat, title: chat, messages: [{ role: "user", content: chat }] })
      : json({}, 404);
  };
  // The reply is read as a stream, outside the client.
  vi.stubGlobal("fetch", answer);
  const ctx = {
    http: clientSurFetch(answer),
    showToast: () => undefined,
    openConfirm: async () => true,
    openPrompt: async () => null,
    systemAlert: Vue.ref(null),
    liveLogs: Vue.ref(null),
  } as unknown as ChatContext;
  const scope = Vue.effectScope();
  scopes.push(scope);
  const api = scope.run(() => setupChat(new SessionManager(), r, ctx, MODULES)) as unknown as Api;
  function type(text: string): void {
    r.inputMessage.value = el.value = text;
    el.setSelectionRange(text.length, text.length);
    void api.handleInputInput();
  }
  const send = async (): Promise<void> => {
    void api.sendMessage();
    await vider();
  };
  return { api, r, requests, type, send, holdWith: (p: Promise<void>) => void (hold = p) };
}

describe("the / menu in the chat", () => {
  it("never sends a typed /plan without its mode, even after a click elsewhere", async () => {
    const b = mount();
    b.type("/plan range le dépôt");
    b.api.slashDismiss(true);
    await b.send();
    expect(b.requests).toEqual(["plan true", "send range le dépôt"]);
    expect(b.api.planMode.value).toBe(true);
  });

  it("sends nothing to the chat opened while the mode was switching, nor shows it the mode", async () => {
    const b = mount();
    let release = (): void => undefined;
    b.holdWith(new Promise<void>((done) => (release = done)));
    b.type("/plan range le dépôt");
    void b.send();
    await vider();
    await b.api.loadChat("c2");
    release();
    await vider();
    expect(b.requests).toEqual(["plan true"]);
    expect(b.r.currentChatId.value).toBe("c2");
    expect(b.api.planMode.value).toBe(false);
  });

  it("keeps what is being prepared when the same chat is read again, not in another one", async () => {
    const b = mount();
    b.type("/comp");
    b.api.toggleSkill({ name: "code-review", description: "", domain: "" });
    await b.api.loadChat("c1", { force: true });
    expect(b.api.showSlash.value).toBe(true);
    expect(b.api.pinnedSkills.value).toHaveLength(1);
    await b.api.loadChat("c2");
    expect(b.api.showSlash.value).toBe(false);
    expect(b.api.pinnedSkills.value).toEqual([]);
  });

  it("closes with the session", () => {
    const b = mount();
    b.type("/");
    expect(b.api.showSlash.value).toBe(true);
    b.api.resetOnLogout(false);
    expect(b.api.showSlash.value).toBe(false);
  });

  it("reads again which model is loaded as soon as it is, before the end of the reply", async () => {
    const b = mount(true);
    await b.api.handleStreamEvent({ type: "queue_status", kind: "loading", model: "muse" });
    expect(b.requests).toEqual([]);
    await b.api.handleStreamEvent({ type: "queue_cleared" });
    await vider();
    expect(b.requests).toEqual(["models"]);
  });

  it("reads again the models of the selected connector once it has loaded one", async () => {
    const b = mount(true);
    b.api.selectedConnector.value = "7";
    await b.api.handleStreamEvent({ type: "queue_cleared" });
    await b.api.handleStreamEvent({ type: "queue_cleared" });
    await vider();
    expect(b.requests).toContain("connector 7");
  });
});
