// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/page/thread-opening.test.ts — fil de conversation : inerte et occupé tant qu'une autre conversation s'ouvre, normal sinon. */
import type { InjectionKey } from "vue";
import { nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import ChatThread from "../../../src/components/chat/page/ChatThread.vue";
import { CHAT_DOMAIN_KEY } from "../../../src/features/chat/page/domains";
import { demonter, etat, monter } from "./montage";

const { bouchon } = vi.hoisted(() => ({
  bouchon: async (nom: string) => {
    const { defineComponent, h } = await import("vue");
    return { default: defineComponent({ name: nom, render: () => h("div", { "data-bouchon": nom }) }) };
  },
}));
vi.mock("../../../src/components/chat/list/MessageList.vue", () => bouchon("ListeMessages"));
vi.mock("../../../src/components/chat/page/ChatWelcome.vue", () => bouchon("AccueilChat"));
vi.mock("../../../src/components/chat/page/MessageSearch.vue", () => bouchon("RechercheMessages"));

afterEach(demonter);

describe("fil de conversation pendant l'ouverture d'une autre", () => {
  it("inerte et occupé tant que la conversation s'ouvre, rendu à la normale ensuite", async () => {
    const conv = etat({
      messages: [{ role: "user" }],
      showEditor: false,
      settings: { chat_width: 70 },
      messageSearchActive: false,
      chatBottomPad: 0,
      openingChat: null,
    });
    const hote = monter(ChatThread, [[CHAT_DOMAIN_KEY as InjectionKey<object>, conv]]);
    const fil = hote.firstElementChild as HTMLElement;
    expect(fil.hasAttribute("inert")).toBe(false);
    expect(fil.hasAttribute("aria-busy")).toBe(false);
    conv.openingChat = "c2";
    await nextTick();
    expect(fil.hasAttribute("inert")).toBe(true);
    expect(fil.getAttribute("aria-busy")).toBe("true");
    conv.openingChat = null;
    await nextTick();
    expect(fil.hasAttribute("inert")).toBe(false);
    expect(fil.hasAttribute("aria-busy")).toBe(false);
  });
});
