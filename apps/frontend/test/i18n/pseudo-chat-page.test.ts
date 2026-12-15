// SPDX-License-Identifier: MIT
/** apps/frontend/test/i18n/pseudo-chat-page.test.ts — chat page and composer in the en-XA pseudo-language: every visible text, title and label of the main components comes from a catalogue. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nextTick } from "vue";
import type { InjectionKey } from "vue";

import AccountMenu from "../../src/components/chat/page/AccountMenu.vue";
import AboutModal from "../../src/components/chat/modals/AboutModal.vue";
import AttachmentChips from "../../src/components/chat/composer/AttachmentChips.vue";
import ChatMenu from "../../src/components/chat/page/ChatMenu.vue";
import ChatSidebar from "../../src/components/chat/page/ChatSidebar.vue";
import ChatWelcome from "../../src/components/chat/page/ChatWelcome.vue";
import ContextAlert from "../../src/components/chat/page/ContextAlert.vue";
import MentionMenu from "../../src/components/chat/composer/MentionMenu.vue";
import MessageSearch from "../../src/components/chat/page/MessageSearch.vue";
import MorePagesMenu from "../../src/components/chat/page/MorePagesMenu.vue";
import PlusCatalog from "../../src/components/chat/page/PlusCatalog.vue";
import QuestionnaireChip from "../../src/components/chat/page/QuestionnaireChip.vue";
import SendButtons from "../../src/components/chat/page/SendButtons.vue";
import ToolInfo from "../../src/components/chat/modals/ToolInfo.vue";
import {
  BAR_DOMAIN_KEY,
  CHAT_DOMAIN_KEY,
  COMPOSER_DOMAIN_KEY,
  PAGE_DOMAIN_KEY,
} from "../../src/features/chat/page/domains";
import { MODALS_DOMAIN_KEY } from "../../src/features/chat/modals/domain";
import { changeLanguage } from "../../src/platform/i18n";
import { barre, demonter, etat, monter } from "../chat/page/montage";
import { unmarked } from "./pseudo";

beforeEach(async () => {
  await changeLanguage("en-XA");
});
afterEach(async () => {
  demonter();
  await changeLanguage("fr");
});

const cle = (k: InjectionKey<unknown>): InjectionKey<object> => k as InjectionKey<object>;

describe("pseudo-language, chat page and composer", () => {
  it("welcome, context alert, search bar", async () => {
    const chat = etat({
      mascotVisible: false,
      welcomeConfig: null,
      user: { username: "alice" },
      messages: [],
      messageSearchActive: true,
      messageSearch: "pg",
      messageSearchQ: "pg",
      messageSearchCount: 2,
    });
    const welcome = monter(ChatWelcome, [[cle(CHAT_DOMAIN_KEY), chat]]);
    await nextTick();
    expect(unmarked(welcome, ["alice"])).toEqual([]);
    demonter();
    const search = monter(MessageSearch, [[cle(CHAT_DOMAIN_KEY), chat]]);
    await nextTick();
    expect(unmarked(search, ["pg"])).toEqual([]);
  });

  it("context alert and send buttons", async () => {
    const comp = etat({
      conversationTooLong: true,
      ctxRealPct: 93,
      currentChatId: "c1",
      isStreaming: false,
      askUserPanel: null,
      imageMode: false,
      inputMessage: "Bonjour",
      attachedFiles: [],
      noEngineAllowed: false,
    });
    const alert = monter(ContextAlert, [[cle(COMPOSER_DOMAIN_KEY), comp]]);
    await nextTick();
    expect(unmarked(alert, [])).toEqual([]);
    demonter();
    const send = monter(SendButtons, [[cle(COMPOSER_DOMAIN_KEY), comp]]);
    await nextTick();
    expect(unmarked(send, [])).toEqual([]);
    demonter();
    const chip = monter(QuestionnaireChip, [
      [
        cle(COMPOSER_DOMAIN_KEY),
        etat({ askUserPanel: { idx: 0, open: false, items: [{}, {}] }, askUserAnswered: 1 }),
      ],
    ]);
    await nextTick();
    expect(unmarked(chip, [])).toEqual([]);
  });

  it("chat menu, account menu and More menu", async () => {
    const menu = monter(ChatMenu, []);
    await nextTick();
    expect(unmarked(menu, ["F2", "JSON", "PDF", "Markdown"])).toEqual([]);
    demonter();
    const bar = barre({ pagesMenuOpen: true });
    const account = monter(AccountMenu, [[cle(BAR_DOMAIN_KEY), bar]]);
    (account.querySelector("[data-menu-compte]") as HTMLElement).click();
    await nextTick();
    expect(unmarked(account, ["alice", "AL"])).toEqual([]);
    demonter();
    const more = monter(MorePagesMenu, [[cle(BAR_DOMAIN_KEY), bar]], { props: { compact: false } });
    await nextTick();
    expect(unmarked(more, [])).toEqual([]);
  });

  it("sidebar", async () => {
    const hote = monter(ChatSidebar, [[cle(BAR_DOMAIN_KEY), barre()]]);
    await nextTick();
    expect(
      unmarked(hote, ["alice", "AL", "Elpis", "Migration Postgres 16", "Revue PR", "Aujourd'hui"]),
    ).toEqual([]);
  });

  it("plus catalog", async () => {
    const comp = etat({
      showComposerPlus: true,
      showSharedPrompts: false,
      inboxCount: 2,
      isStreaming: false,
      currentChatId: "c1",
      planMode: false,
      pinnedSkills: [],
      secretsAttaches: [],
      catalogueSkills: [{ name: "revue-code" }],
      cataloguePrompts: [{ id: 1, title: "Résumé", content: "Résume ce fil." }],
      templatesAll: [{ name: "bug", title: "Rapport de bug", content: "{{x}}" }],
      secretsMenu: [],
      sharedPromptsList: [],
      sharedSelected: [],
      sharedSelectMode: false,
    });
    const hote = monter(PlusCatalog, [
      [cle(COMPOSER_DOMAIN_KEY), comp],
      [cle(PAGE_DOMAIN_KEY), etat({ inputMessage: "", inputRef: null })],
    ]);
    await nextTick();
    expect(unmarked(hote, ["/skills", "/prompt", "/template", "/secret", "/plan", "/compact"])).toEqual([]);
  });

  it("mention list and attachment chips", async () => {
    const mention = monter(MentionMenu, [], {
      props: {
        open: true,
        query: "src",
        files: [{ path: "src/a.ts", name: "a.ts" }],
        index: 0,
        recents: 1,
        loading: false,
        hasMore: true,
      },
    });
    await nextTick();
    expect(unmarked(mention, ["src", "a.ts", "src/a.ts", "src/"])).toEqual([]);
    demonter();
    const chips = monter(AttachmentChips, [], {
      props: { files: [{ name: "notes.txt", content: "a\nb", isMention: false }] },
    });
    await nextTick();
    expect(unmarked(chips, ["notes.txt", "notes", "txt"])).toEqual([]);
  });

  it("modals: tool info and about", async () => {
    const info = monter(ToolInfo, [
      [
        cle(MODALS_DOMAIN_KEY),
        etat({
          toolInfo: { name: "shell", title: "Shell", cat: "sandbox", read_only: true, description: "" },
        }),
      ],
    ]);
    await nextTick();
    expect(unmarked(info, ["Shell", "shell", "sandbox"])).toEqual([]);
    demonter();
    const about = monter(AboutModal, [
      [
        cle(MODALS_DOMAIN_KEY),
        etat({
          showInfoModal: true,
          appInfo: { name: "Elpis", version: "0.3.2", teamName: "Ops", engine: "llama.cpp", description: "" },
        }),
      ],
    ]);
    await nextTick();
    expect(unmarked(about, ["Elpis", "Ops", "llama.cpp", "v0.3.2"])).toEqual([]);
  });
});
