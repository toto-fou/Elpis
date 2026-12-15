// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/message/web-captures.test.ts — captures du navigateur sous la réponse : celles du message toujours affichées (historique compris), rien sans capture. */
import { createApp, h, reactive } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import WebCaptures from "../../../src/components/chat/message/WebCaptures.vue";
import type { MessageContext, DisplayedMessage } from "../../../src/features/chat/message/types";
import { THREAD_DOMAIN_KEY } from "../../../src/features/chat/page/domains";
import { CHAT_PREFERENCES_KEY } from "../../../src/features/settings/chat-display";
import { prefsDeroule } from "../preferences";

let app: App | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

function monter(captures: DisplayedMessage["webScreenshots"]): HTMLElement {
  const msg = { role: "assistant", content: "r", webScreenshots: captures } as DisplayedMessage;
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp({ render: () => h(WebCaptures, { entry: { idx: 1, msg } }) });
  app.provide(
    THREAD_DOMAIN_KEY,
    reactive({ settings: { hide_web_screenshots: true } }) as unknown as MessageContext,
  );
  app.provide(CHAT_PREFERENCES_KEY, prefsDeroule("classic"));
  app.mount(hote);
  return hote;
}

describe("CapturesWeb", () => {
  it("affiche les captures du message, même avec l'ancien « Masquer les captures web »", () => {
    const hote = monter([
      { tool: "browser_navigate", blobUrl: "blob:capture-1" },
    ] as DisplayedMessage["webScreenshots"]);
    expect(hote.querySelector("img")?.getAttribute("src")).toBe("blob:capture-1");
  });

  it("ne rend rien pour un message sans capture (captures d'étape éteintes)", () => {
    for (const caps of [undefined, []]) {
      const hote = monter(caps);
      expect(hote.querySelector("img")).toBeNull();
      expect(hote.textContent?.trim()).toBe("");
      app?.unmount();
      app = null;
    }
  });
});
