// SPDX-License-Identifier: MIT
/** apps/frontend/test/secrets/first-turn.test.ts — chat core and attached secrets: selection of a new chat sent with its first turn (`secrets`), absent from the next ones, chips reread from the server; chat loaded with its secrets; new chat without a chip. */
import * as Vue from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { setupChat } from "../../src/features/chat/core/chat";
import type { ChatModules } from "../../src/features/chat/core/chat";
import type { ChatContext, ChatMessageData, ChatRootRefs } from "../../src/features/chat/core/types";
import type { SecretsChat } from "../../src/features/secrets/chat";
import { fauxServeur, json, secret } from "./helpers";
import { clientSurFetch } from "../aides";

type Api = Record<string, unknown> & {
  sendMessage(): Promise<void>;
  loadChat(id: string): Promise<void>;
  startNewChat(): Promise<void>;
  secretsChat: SecretsChat;
};

const INTRANET = secret(1, { name: "intranet-admin" });
const PROXY = secret(2, { name: "proxy", kind: "http-auth" });
const ACCOUNT = [INTRANET, PROXY];

function modules(api: ReturnType<typeof fauxServeur>["api"]): ChatModules {
  return {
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
      onAssistantStream: () => undefined,
      onAssistantToolStream: () => undefined,
      onAssistantFinal: () => undefined,
    }),
    images: () => ({}),
    secrets: () => api,
  } as unknown as ChatModules;
}

function refs(chat: string | null): ChatRootRefs {
  return {
    user: Vue.ref({ username: "alice" }),
    settings: Vue.ref({ enable_editor: false }),
    config: Vue.ref({ active_mcp_ids: [] }),
    messages: Vue.ref<ChatMessageData[]>([]),
    currentChatId: Vue.ref(chat),
    inputMessage: Vue.ref(""),
    inputRef: Vue.ref(null),
    isStreaming: Vue.ref(false),
    currentView: Vue.ref("chat"),
    isUserScrolling: Vue.ref(false),
    features: Vue.ref({}),
  } as ChatRootRefs;
}

function ctx(chats: Record<string, unknown> = {}): ChatContext {
  return {
    showToast: () => undefined,
    http: clientSurFetch(async (url: string) => {
      if (url.startsWith("/api/saved/chats/new")) return new Response(JSON.stringify({ id: "n1" }));
      const id = /^\/api\/saved\/chats\/([^/?]+)$/u.exec(url)?.[1];
      if (id && chats[id]) return new Response(JSON.stringify(chats[id]));
      return new Response("{}", { status: 404 });
    }),
    openConfirm: async () => true,
    openPrompt: async () => null,
    systemAlert: Vue.ref(null),
    liveLogs: Vue.ref(null),
  } as unknown as ChatContext;
}

function stream(signal: AbortSignal, chatId: unknown): Response {
  const lines = [
    { type: "content_token", text: "Ok", n: 1 },
    { type: "final", assistant: "Ok", chat_id: chatId, run_ids: [], metrics: null, persisted: true },
  ].map((e) => JSON.stringify(e) + "\n");
  let i = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      start(ctl) {
        signal?.addEventListener("abort", () => ctl.error(new DOMException("Aborted", "AbortError")));
      },
      pull(ctl) {
        if (i < lines.length) ctl.enqueue(new TextEncoder().encode(lines[i++] ?? ""));
        else ctl.close();
      },
    }),
    { status: 200 },
  );
}

async function until(done: () => boolean): Promise<void> {
  for (let k = 0; k < 400 && !done(); k++) await vi.advanceTimersByTimeAsync(25);
}

let scope: Vue.EffectScope;

/** Real chat over a fake vault; `turns` keeps the body of each turn sent. */
function mount(chat: string | null, chats: Record<string, unknown> = {}) {
  const server = fauxServeur((url, method, body) => {
    if (url === "/api/secrets") return json({ secrets: ACCOUNT });
    const ids = method === "PUT" ? (body as { ids: number[] }).ids : [1];
    return json({ secrets: ACCOUNT.filter((s) => ids.includes(s.id)) });
  });
  const turns: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (_u: string, init: { body: string; signal: AbortSignal }) => {
    const turn = JSON.parse(init.body) as Record<string, unknown>;
    turns.push(turn);
    return stream(init.signal, turn["chat_id"]);
  });
  const r = refs(chat);
  scope = Vue.effectScope();
  const api = scope.run(() =>
    setupChat(new SessionManager(), r, ctx(chats), modules(server.api)),
  ) as unknown as Api;
  const send = async (text: string): Promise<void> => {
    r.inputMessage.value = text;
    let done = false;
    void api.sendMessage().then(() => (done = true));
    await until(() => done);
  };
  return { api, r, turns, send, calls: server.appels };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  localStorage.clear();
});

afterEach(() => {
  scope.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("secrets and turns", () => {
  it("sends the selection of a new chat with its first turn, not with the next ones; the chips are reread", async () => {
    const { api, r, turns, send, calls } = mount(null);
    await api.secretsChat.toggle(INTRANET);
    expect(calls).toEqual([]);
    await send("Sign in to the intranet");
    expect(r.currentChatId.value).toBe("n1");
    expect(turns[0]).toMatchObject({ chat_id: "n1", secrets: [1] });
    expect(calls.at(-1)).toMatchObject({ url: "/api/chats/n1/secrets", methode: "GET" });
    expect(api.secretsChat.pending()).toBeNull();
    await send("And now?");
    expect(turns).toHaveLength(2);
    expect(turns[1]).not.toHaveProperty("secrets");
  });

  it("sends no secrets with the turn of an existing chat: they were attached by a PUT", async () => {
    const { api, turns, send, calls } = mount("c1");
    await api.secretsChat.toggle(PROXY);
    expect(calls.at(-1)).toEqual({ url: "/api/chats/c1/secrets", methode: "PUT", corps: { ids: [2] } });
    await send("Hello");
    expect(turns[0]).not.toHaveProperty("secrets");
  });

  it("shows the secrets of a loaded chat as chips, and none on a new chat", async () => {
    const { api, calls } = mount(null, {
      c7: { id: "c7", title: "Intranet", messages: [], secrets: [1] },
    });
    await api.loadChat("c7");
    await until(() => api.secretsChat.attached.value.length > 0);
    expect(calls.some((a) => a.url === "/api/chats/c7/secrets")).toBe(true);
    expect((api["secretsAttaches"] as Vue.Ref<{ name: string }[]>).value.map((s) => s.name)).toEqual([
      "intranet-admin",
    ]);
    await api.startNewChat();
    expect(api.secretsChat.attached.value).toEqual([]);
  });
});
