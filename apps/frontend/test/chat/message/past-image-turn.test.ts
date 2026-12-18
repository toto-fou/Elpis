// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/message/past-image-turn.test.ts — a conversation saved with an image turn still shows its images, description and error, without the actions that resend an image turn. */
import { createApp, h, reactive } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import ChatMessage from "../../../src/components/chat/message/ChatMessage.vue";
import { LIST_DOMAIN_KEY, THREAD_DOMAIN_KEY } from "../../../src/features/chat/page/domains";
import type { DisplayedMessage, ListContext, MessageContext } from "../../../src/features/chat/message/types";
import { CHAT_PREFERENCES_KEY } from "../../../src/features/settings/chat-display";
import { imageErrorText, isImageMessage } from "../../../src/features/images/formats";
import { t } from "../../../src/platform/i18n";
import { prefsDeroule } from "../preferences";

let app: App | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

/** Thread adapter: the real image helpers, every other action recorded as a neutral call. */
function thread(): MessageContext {
  const state = reactive({
    settings: { assistant_name: "Elpis", hide_thinking: false },
    user: { username: "alice", avatar: null },
    currentSkin: {},
    brandName: "Elpis",
    appLogo: "static/elpis-256.png",
    lastAssistantIdx: 1,
    isStreaming: false,
    editingMessageIndex: null,
    editMessageText: "",
    messageSearchQ: "",
    messageSearchActive: false,
    compressionStatus: null,
    voiceReadingIdx: null,
    voiceCanRead: false,
  });
  const fixed: Record<string, unknown> = {
    pipelineFor: () => ({ show: false }),
    segGroupsFor: () => [],
    effectLinesFor: () => [],
    diffFilesFor: () => [],
    hasDiffFiles: () => false,
    isDiffEditorEnabled: () => false,
    isImageMessage,
    statusPhase: () => null,
    imagePromptFor: () => "a lighthouse",
    imageRequestFor: () => ({ size: "1024x576", n: 1 }),
    imageReqDims: () => ({ w: 1024, h: 576, n: 1 }),
    imageRequestLabel: () => "16:9 · 1024×576",
    metricsTooltip: () => "",
    cachePctOf: () => 0,
    thinkingTokensOf: () => 0,
    fmtElapsed: (s: number) => `${s} s`,
    fmtThinkingMeta: () => "",
  };
  return new Proxy(state, {
    get(target, key: string) {
      if (key in target) return (target as Record<string, unknown>)[key];
      if (key in fixed) return fixed[key];
      return () => undefined;
    },
  }) as unknown as MessageContext;
}

function render(msg: DisplayedMessage, idx = 1): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const ctx = thread();
  app = createApp({ render: () => h(ChatMessage, { entry: { idx, msg } }) });
  app.provide(CHAT_PREFERENCES_KEY, prefsDeroule("timeline"));
  app.provide(THREAD_DOMAIN_KEY, ctx);
  app.provide(LIST_DOMAIN_KEY, ctx as ListContext);
  app.mount(host);
  return host;
}

const regenerate = `button[title="${t("chat:message.footer.regenerate")}"]`;

describe("a past image turn", () => {
  it("shows its images and the description used, with no Variants and no regenerate", () => {
    const host = render({
      role: "assistant",
      content: "",
      generated_images: [{ id: "g1", url: "/api/images/g1", width: 1024, height: 576, seed: 3 }],
      revised_prompt: "A lighthouse in a storm, at night",
      image_meta: { model: "m1", duration_s: 12 },
    } as DisplayedMessage);
    expect(host.querySelectorAll("[data-image-grid] img")).toHaveLength(1);
    expect(host.querySelector(".elpis-img-revised p")?.textContent).toBe("A lighthouse in a storm, at night");
    expect(host.querySelector("[data-image-variants]")).toBeNull();
    expect(host.querySelector(regenerate)).toBeNull();
  });

  it("shows its error text, with no Retry", () => {
    const error = { code: "timeout", message: "", retryable: true };
    const host = render({ role: "assistant", content: "", image_error: error } as DisplayedMessage);
    const tile = host.querySelector("[data-image-error]");
    expect(tile?.textContent).toContain(imageErrorText(error));
    expect(host.querySelector("[data-image-progress] button")).toBeNull();
    expect(host.querySelector(regenerate)).toBeNull();
  });

  it("shows the request line under the question", () => {
    const host = render(
      { role: "user", content: "a lighthouse", image_request: { size: "1024x576", n: 1 } },
      0,
    );
    expect(host.querySelector("[data-image-request]")?.textContent).toContain("16:9 · 1024×576");
  });

  it("a text reply keeps its regenerate button", () => {
    const host = render({ role: "assistant", content: "Hello" } as DisplayedMessage);
    expect(host.querySelector(regenerate)).not.toBeNull();
  });
});
