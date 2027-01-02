// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/page/chat-page-interfaces.test.ts — layout of ChatPage: chat header, composer bar with its chips, nothing above the text area. */
import type { InjectionKey } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import ChatPage from "../../../src/components/chat/page/ChatPage.vue";
import {
  COMPOSER_DOMAIN_KEY,
  CHAT_DOMAIN_KEY,
  PAGE_DOMAIN_KEY,
} from "../../../src/features/chat/page/domains";
import { demonter, etat, monter } from "./montage";

const { stub } = vi.hoisted(() => ({
  stub: async (name: string) => {
    const { defineComponent, h } = await import("vue");
    return { default: defineComponent({ name, render: () => h("div", { "data-stub": name }) }) };
  },
}));
vi.mock("../../../src/components/mascot/PerchedMascot.vue", () => stub("PerchedMascot"));
vi.mock("../../../src/components/voice/MicButton.vue", () => stub("MicButton"));
vi.mock("../../../src/components/chat/composer/MentionMenu.vue", () => stub("MentionMenu"));
vi.mock("../../../src/components/chat/composer/AttachmentChips.vue", () => stub("AttachmentChips"));
vi.mock("../../../src/components/chat/composer/InputArea.vue", () => stub("InputArea"));
vi.mock("../../../src/components/chat/page/ContextAlert.vue", () => stub("ContextAlert"));
vi.mock("../../../src/components/chat/page/ComposerBar.vue", () => stub("ComposerBar"));
vi.mock("../../../src/components/chat/page/ScrollDownButton.vue", () => stub("ScrollDownButton"));
vi.mock("../../../src/components/chat/page/SendButtons.vue", () => stub("SendButtons"));
vi.mock("../../../src/components/chat/page/ChatHeader.vue", () => stub("ChatHeader"));
vi.mock("../../../src/components/chat/page/ComposerPins.vue", () => stub("ComposerPins"));
vi.mock("../../../src/components/chat/page/ChatThread.vue", () => stub("ChatThread"));
vi.mock("../../../src/components/chat/page/CompactionInfo.vue", () => stub("CompactionInfo"));
vi.mock("../../../src/components/chat/page/SlashMenu.vue", () => stub("SlashMenu"));
vi.mock("../../../src/components/chat/page/ModelProgress.vue", () => stub("ModelProgress"));
vi.mock("../../../src/components/chat/page/ComposerChips.vue", () => stub("ComposerChips"));
vi.mock("../../../src/components/chat/page/AssistantQuestionnaire.vue", () => stub("AssistantQuestionnaire"));
vi.mock("../../../src/components/chat/page/QuestionnaireFooter.vue", () => stub("QuestionnaireFooter"));
vi.mock("../../../src/components/chat/page/QuestionnaireChip.vue", () => stub("QuestionnaireChip"));
vi.mock("../../../src/components/chat/page/DropOverlay.vue", () => stub("DropOverlay"));

afterEach(demonter);

const key = (k: InjectionKey<unknown>): InjectionKey<object> => k as InjectionKey<object>;

function render(panel: unknown = null): string[] {
  const p = etat({
    messages: [{ role: "user" }],
    settings: {},
    showEditor: false,
    planMode: true,
    todoList: [{ content: "a", status: "pending" }],
    jobsChat: [],
    jobsWakeQueue: [],
    jobsOpen: false,
    jobsLimits: { chat: 3, account: 5 },
    voiceCanDictate: false,
    mentionFiles: [],
    showMentionDropdown: false,
    inputMessage: "",
    attachedFiles: [],
  });
  const comp = etat({ slashView: null, askUserPanel: panel, pendingApproval: null });
  const host = monter(ChatPage, [
    [key(PAGE_DOMAIN_KEY), p],
    [key(COMPOSER_DOMAIN_KEY), comp],
    [key(CHAT_DOMAIN_KEY), etat({ isUserScrolling: false })],
  ]);
  return [...host.querySelectorAll("[data-stub]")].map((e) => (e as HTMLElement).dataset.stub ?? "");
}

describe("layout of the chat page", () => {
  it("has a header and the composer bar, and nothing above the text area", () => {
    const seen = render();
    expect(seen).toEqual(expect.arrayContaining(["ChatHeader", "ComposerBar"]));
    // The state chips live in the composer bar, no longer above the text area.
    expect(seen).not.toContain("ComposerChips");
    expect(
      document.querySelector("[data-barre-activite], [role='region'][aria-label='Activité']"),
    ).toBeNull();
  });

  it('moves "+" and the microphone to the footer of an open questionnaire, and announces its question outside of it', () => {
    const q = (idx: number, open = true) => ({
      items: [
        { q: "Quoi ?", options: [], multi: false, _sel: [], _free: "" },
        { q: "Outils ?", options: [], multi: false, _sel: [], _free: "" },
      ],
      idx,
      open: open,
      draft: "",
    });
    const seen = render(q(1));
    expect(seen).toContain("QuestionnaireFooter");
    expect(seen).not.toContain("ComposerBar");
    expect(document.querySelector("[role='status'][aria-live='polite']")!.textContent).toBe(
      "Question 2 sur 2 : Outils ?",
    );
    demonter();
    render(q(0, false));
    const region = document.querySelector("[role='status'][aria-live='polite']");
    expect(region).not.toBeNull();
    expect(region!.textContent).toBe("");
  });
});
