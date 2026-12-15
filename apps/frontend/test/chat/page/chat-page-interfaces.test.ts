// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/page/chat-page-interfaces.test.ts — disposition de ChatPage : en-tête « Conversation », rangée du composeur avec ses puces, rien au-dessus de la saisie. */
import type { InjectionKey } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import ChatPage from "../../../src/components/chat/page/ChatPage.vue";
import {
  COMPOSER_DOMAIN_KEY,
  CHAT_DOMAIN_KEY,
  PAGE_DOMAIN_KEY,
} from "../../../src/features/chat/page/domains";
import { demonter, etat, monter } from "./montage";

const { bouchon } = vi.hoisted(() => ({
  bouchon: async (nom: string) => {
    const { defineComponent, h } = await import("vue");
    return { default: defineComponent({ name: nom, render: () => h("div", { "data-bouchon": nom }) }) };
  },
}));
vi.mock("../../../src/components/mascot/PerchedMascot.vue", () => bouchon("PerchedMascot"));
vi.mock("../../../src/components/voice/MicButton.vue", () => bouchon("MicButton"));
vi.mock("../../../src/components/chat/composer/MentionMenu.vue", () => bouchon("MenuMention"));
vi.mock("../../../src/components/chat/composer/AttachmentChips.vue", () => bouchon("PiecesJointes"));
vi.mock("../../../src/components/chat/composer/InputArea.vue", () => bouchon("ZoneSaisie"));
vi.mock("../../../src/components/chat/page/ContextAlert.vue", () => bouchon("AlerteContexte"));
vi.mock("../../../src/components/chat/page/ComposerBar.vue", () => bouchon("BarreComposeur"));
vi.mock("../../../src/components/chat/page/ImageBar.vue", () => bouchon("BarreImage"));
vi.mock("../../../src/components/chat/page/ScrollDownButton.vue", () => bouchon("BoutonBas"));
vi.mock("../../../src/components/chat/page/SendButtons.vue", () => bouchon("BoutonsEnvoi"));
vi.mock("../../../src/components/chat/page/ChatHeader.vue", () => bouchon("EnteteConversation"));
vi.mock("../../../src/components/chat/page/ComposerPins.vue", () => bouchon("EpinglesComposeur"));
vi.mock("../../../src/components/chat/page/ChatThread.vue", () => bouchon("FilConversation"));
vi.mock("../../../src/components/chat/page/CompactionInfo.vue", () => bouchon("InfoCompression"));
vi.mock("../../../src/components/chat/page/SlashMenu.vue", () => bouchon("MenuSlash"));
vi.mock("../../../src/components/chat/page/ModelProgress.vue", () => bouchon("ProgressionModele"));
vi.mock("../../../src/components/chat/page/ComposerChips.vue", () => bouchon("PucesComposeur"));
vi.mock("../../../src/components/chat/page/AssistantQuestionnaire.vue", () =>
  bouchon("QuestionnaireAssistant"),
);
vi.mock("../../../src/components/chat/page/QuestionnaireFooter.vue", () => bouchon("PiedQuestionnaire"));
vi.mock("../../../src/components/chat/page/QuestionnaireChip.vue", () => bouchon("PuceQuestionnaire"));
vi.mock("../../../src/components/chat/page/DropOverlay.vue", () => bouchon("SurvolDepot"));

afterEach(demonter);

const cle = (k: InjectionKey<unknown>): InjectionKey<object> => k as InjectionKey<object>;

function rendre(panneau: unknown = null): string[] {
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
  const comp = etat({ showSlash: false, slashIdx: 0, askUserPanel: panneau });
  const hote = monter(ChatPage, [
    [cle(PAGE_DOMAIN_KEY), p],
    [cle(COMPOSER_DOMAIN_KEY), comp],
    [cle(CHAT_DOMAIN_KEY), etat({ isUserScrolling: false })],
  ]);
  return [...hote.querySelectorAll("[data-bouchon]")].map((e) => (e as HTMLElement).dataset.bouchon ?? "");
}

describe("disposition de la page de chat", () => {
  it("en-tête « Conversation », rangée du composeur ; rien au-dessus de la saisie", () => {
    const vus = rendre();
    expect(vus).toEqual(expect.arrayContaining(["EnteteConversation", "BarreComposeur"]));
    // Les puces d'état vivent dans la rangée du composeur (BarreComposeur), plus au-dessus de la saisie.
    expect(vus).not.toContain("PucesComposeur");
    expect(
      document.querySelector("[data-barre-activite], [role='region'][aria-label='Activité']"),
    ).toBeNull();
  });

  it("questionnaire ouvert : « + » et micro dans le pied, région d'annonce hors du questionnaire", () => {
    const q = (idx: number, ouvert = true) => ({
      items: [
        { q: "Quoi ?", options: [], multi: false, _sel: [], _free: "" },
        { q: "Outils ?", options: [], multi: false, _sel: [], _free: "" },
      ],
      idx,
      open: ouvert,
      draft: "",
    });
    const vus = rendre(q(1));
    expect(vus).toContain("PiedQuestionnaire");
    expect(vus).not.toContain("BarreComposeur");
    expect(document.querySelector("[role='status'][aria-live='polite']")!.textContent).toBe(
      "Question 2 sur 2 : Outils ?",
    );
    demonter();
    rendre(q(0, false));
    const region = document.querySelector("[role='status'][aria-live='polite']");
    expect(region).not.toBeNull();
    expect(region!.textContent).toBe("");
  });
});
