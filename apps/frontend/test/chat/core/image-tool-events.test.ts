// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/core/image-tool-events.test.ts — images of a chat come from the model's image tool: running tile, resulting images, error; no image turn is ever opened by the stream. */
import * as Vue from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SessionManager } from "../../../src/features/auth/session";
import { setupChat } from "../../../src/features/chat/core/chat";
import type { ChatModules } from "../../../src/features/chat/core/chat";
import type { ChatContext, ChatMessageData, ChatRootRefs } from "../../../src/features/chat/core/types";
import { isImageMessage } from "../../../src/features/images/formats";
import { clientSurFetch } from "../../aides";

type Ev = Record<string, unknown>;
type Api = Record<string, unknown> & { handleStreamEvent(e: Ev): Promise<void> };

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
    onAssistantStream: () => undefined,
    onAssistantToolStream: () => undefined,
    onAssistantFinal: () => undefined,
  }),
  images: () => ({}),
} as unknown as ChatModules;

const scopes: Vue.EffectScope[] = [];

function mount(): { api: Api; reply: () => ChatMessageData } {
  const r = {
    user: Vue.ref(null),
    settings: Vue.ref({ enable_editor: false }),
    config: Vue.ref({ active_mcp_ids: [] }),
    messages: Vue.ref([
      { role: "user", content: "Draw a lighthouse" },
      { role: "assistant", content: "", isStreaming: true },
    ] as ChatMessageData[]),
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
  return { api, reply: () => r.messages.value[1] as ChatMessageData };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
});

afterEach(() => {
  for (const s of scopes.splice(0)) s.stop();
  vi.useRealTimers();
});

describe("images of the image tool", () => {
  it("a running tile, then the images added to the reply", async () => {
    const { api, reply } = mount();
    await api.handleStreamEvent({
      type: "image_progress",
      source: "tool",
      state: "generating",
      width: 1024,
      height: 576,
      n: 1,
    });
    expect(reply()._toolImageProgress).toMatchObject({ state: "generating", width: 1024, height: 576, n: 1 });
    await api.handleStreamEvent({
      type: "image",
      source: "tool",
      items: [{ id: "t1", url: "/api/images/t1" }],
    });
    expect(reply()._toolImageProgress).toBeNull();
    expect(reply()["tool_images"]).toEqual([{ id: "t1", url: "/api/images/t1" }]);
    await api.handleStreamEvent({
      type: "image",
      source: "tool",
      items: [{ id: "t2", url: "/api/images/t2" }],
    });
    expect((reply()["tool_images"] as { id: string }[]).map((i) => i.id)).toEqual(["t1", "t2"]);
  });

  it("an error of the tool clears the running tile and leaves the reply a normal one", async () => {
    const { api, reply } = mount();
    await api.handleStreamEvent({ type: "image_progress", source: "tool", state: "queued", n: 1 });
    expect(reply()._toolImageProgress).not.toBeNull();
    await api.handleStreamEvent({ type: "image_error", source: "tool", code: "timeout", message: "" });
    expect(reply()._toolImageProgress).toBeNull();
    expect(reply()).not.toHaveProperty("image_error");
    expect(isImageMessage(reply())).toBe(false);
  });

  it("no event turns the reply into an image turn", async () => {
    const { api, reply } = mount();
    await api.handleStreamEvent({ type: "image_progress", source: "tool", state: "generating", n: 1 });
    await api.handleStreamEvent({ type: "image", source: "tool", items: [{ id: "t1" }] });
    expect(reply()).not.toHaveProperty("_imageTurn");
    expect(reply()).not.toHaveProperty("generated_images");
    expect(isImageMessage(reply())).toBe(false);
  });
});
