// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/core/waiting-phrase-calls.test.ts — a turn's first model call keeps the phrase drawn with its bubble; the model's call after each tool draws a new one, never the previous, whether or not the engine reports its prefill. */
import * as Vue from "vue";
import { afterEach, describe, expect, it } from "vitest";

import { SessionManager } from "../../../src/features/auth/session";
import { setupChat } from "../../../src/features/chat/core/chat";
import type { ChatModules } from "../../../src/features/chat/core/chat";
import type { ChatContext, ChatMessageData, ChatRootRefs } from "../../../src/features/chat/core/types";
import { WAITING_PHRASES } from "../../../src/features/chat/core/waiting-phrase";
import { clientSurFetch } from "../../aides";

type Event = Record<string, unknown>;
type Api = { handleStreamEvent(e: Event): Promise<void> };

const MODULES = {
  sampling: () => ({
    showSamplingPanel: Vue.ref(false),
    samplingOverride: Vue.ref({}),
    loadEffectiveParams: () => undefined,
  }),
  voice: () => ({
    voiceState: Vue.ref("stopped"),
    cancelVoice: () => undefined,
    stopDictation: () => undefined,
  }),
  images: () => ({}),
} as unknown as ChatModules;

const scopes: Vue.EffectScope[] = [];
afterEach(() => scopes.splice(0).forEach((s) => s.stop()));

function mount(): { api: Api; bubble: () => ChatMessageData } {
  const r = {
    user: Vue.ref(null),
    settings: Vue.ref({ enable_editor: false }),
    config: Vue.ref({ active_mcp_ids: [] }),
    messages: Vue.ref<ChatMessageData[]>([
      { role: "user", content: "Q" },
      {
        role: "assistant",
        content: "",
        isStreaming: true,
        _statusKind: "think",
        _waitPhrase: WAITING_PHRASES.draw(),
      },
    ]),
    currentChatId: Vue.ref("c1"),
    inputMessage: Vue.ref(""),
    inputRef: Vue.ref(null),
    isStreaming: Vue.ref(true),
    currentView: Vue.ref("chat"),
    isUserScrolling: Vue.ref(false),
    features: Vue.ref({}),
  } as ChatRootRefs;
  const ctx = {
    showToast: () => undefined,
    http: clientSurFetch(async () => new Response("{}", { status: 404 })),
    openConfirm: async () => true,
    openPrompt: async () => null,
    systemAlert: Vue.ref(null),
    liveLogs: Vue.ref(null),
  } as unknown as ChatContext;
  const scope = Vue.effectScope();
  scopes.push(scope);
  const api = scope.run(() => setupChat(new SessionManager(), r, ctx, MODULES)) as unknown as Api;
  return { api, bubble: () => r.messages.value[1] as ChatMessageData };
}

const prefill = (processed: number, iter: number): Event => ({
  type: "prompt_progress",
  total: 100,
  processed,
  cache: 0,
  time_ms: 5,
  iter,
});
const tool = async (api: Api, id: string): Promise<void> => {
  await api.handleStreamEvent({ type: "tool_call", name: "read_file", call_id: id, args: { path: "a" } });
  await api.handleStreamEvent({ type: "tool_result", name: "read_file", call_id: id, result: "{}" });
};

describe("waiting phrase per model call", () => {
  it("the first call keeps the bubble's phrase; each call after a tool draws another, held for its whole wait", async () => {
    const { api, bubble } = mount();
    const first = bubble()._waitPhrase;
    await api.handleStreamEvent(prefill(30, 0));
    await api.handleStreamEvent(prefill(80, 0));
    expect(bubble()._waitPhrase).toBe(first);

    const seen = [first];
    for (const [i, id] of ["a", "b", "c"].entries()) {
      await tool(api, id);
      await api.handleStreamEvent(prefill(20, i + 1));
      const drawn = bubble()._waitPhrase;
      await api.handleStreamEvent(prefill(70, i + 1));
      expect(bubble()._waitPhrase).toBe(drawn);
      expect(drawn).not.toBe(seen.at(-1));
      seen.push(drawn);
    }
  });

  it("an engine that reports no prefill: the wait after each tool still shows a new phrase, kept while it thinks", async () => {
    const { api, bubble } = mount();
    let prev = bubble()._waitPhrase;
    for (const id of ["a", "b", "c", "d"]) {
      await tool(api, id);
      const drawn = bubble()._waitPhrase;
      expect(drawn).not.toBe(prev);
      await api.handleStreamEvent({ type: "thinking_token", text: "hm", n: 1 });
      expect(bubble()._waitPhrase).toBe(drawn);
      prev = drawn;
    }
  });
});
