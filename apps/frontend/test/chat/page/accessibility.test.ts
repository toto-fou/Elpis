// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/page/accessibility.test.ts — composer with a keyboard and a screen reader: text area as a combobox, "/" and "@" menus as listboxes, named icon buttons, focus trap of "Details". */
import { nextTick, reactive, ref } from "vue";
import type { InjectionKey } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import { createKeyboard } from "../../../src/app/root/keyboard";
import type { KeyboardState } from "../../../src/app/root/keyboard";
import ScrollDownButton from "../../../src/components/chat/page/ScrollDownButton.vue";
import ComposerPins from "../../../src/components/chat/page/ComposerPins.vue";
import SlashMenu from "../../../src/components/chat/page/SlashMenu.vue";
import MentionMenu from "../../../src/components/chat/composer/MentionMenu.vue";
import InputArea from "../../../src/components/chat/composer/InputArea.vue";
import {
  COMPOSER_DOMAIN_KEY,
  CHAT_DOMAIN_KEY,
  PAGE_DOMAIN_KEY,
} from "../../../src/features/chat/page/domains";
import { demonter, etat, monter } from "./montage";

afterEach(demonter);

const key = (k: InjectionKey<unknown>): InjectionKey<object> => k as InjectionKey<object>;

describe("text area and menus of the composer", () => {
  it("describes the text area by the question while the questionnaire is open", () => {
    const host = monter(InputArea, [], {
      props: { text: "", placeholder: "Message", describedBy: "elpis-ask-question" },
    });
    expect(host.querySelector("textarea")!.getAttribute("aria-describedby")).toBe("elpis-ask-question");
    demonter();
    const without = monter(InputArea, [], { props: { text: "", placeholder: "Message" } });
    expect(without.querySelector("textarea")!.hasAttribute("aria-describedby")).toBe(false);
  });

  it("makes the text area a combobox tied to the open list and its active option", async () => {
    const host = monter(InputArea, [], {
      props: { text: "/", placeholder: "Message", listId: "slash-list", optionActive: "slash-opt-2" },
    });
    const area = host.querySelector("textarea") as HTMLTextAreaElement;
    expect(area.getAttribute("role")).toBe("combobox");
    expect(area.getAttribute("aria-expanded")).toBe("true");
    expect(area.getAttribute("aria-controls")).toBe("slash-list");
    expect(area.getAttribute("aria-activedescendant")).toBe("slash-opt-2");
    expect(area.getAttribute("aria-label")).toBe("Message");
    demonter();
    const closed = monter(InputArea, [], { props: { text: "", placeholder: "Message", optionActive: "x" } });
    const area2 = closed.querySelector("textarea") as HTMLTextAreaElement;
    expect(area2.getAttribute("aria-expanded")).toBe("false");
    expect(area2.hasAttribute("aria-activedescendant")).toBe(false);
    await nextTick();
  });

  it("names the listbox of the / menu, its options, the selected one and its boxes; a waiting list is a status", async () => {
    const view = reactive({
      command: null,
      filter: "",
      rows: [
        { key: "a", title: "intranet", checked: true },
        { key: "b", title: "proxy", checked: false, refusal: "Hors génération" },
      ],
      index: 1,
      asking: false,
      keys: "",
      message: "",
    });
    const host = monter(SlashMenu, [
      [key(COMPOSER_DOMAIN_KEY), etat({ slashView: view })],
      [key(PAGE_DOMAIN_KEY), etat({ composeColRef: null })],
    ]);
    const list = host.querySelector("#slash-list") as HTMLElement;
    expect(list.getAttribute("role")).toBe("listbox");
    expect(list.getAttribute("aria-label")).toBe("Commandes, 2 suggestions");
    const options = [...host.querySelectorAll('[role="option"]')];
    expect(options.map((o) => o.id)).toEqual(["slash-opt-0", "slash-opt-1"]);
    expect(options.map((o) => o.getAttribute("aria-selected"))).toEqual(["false", "true"]);
    expect(options.map((o) => o.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    expect(options.map((o) => o.getAttribute("aria-disabled"))).toEqual([null, "true"]);
    Object.assign(view, { rows: [], message: "Chargement…" });
    await nextTick();
    expect(host.querySelector("#slash-list")).toBeNull();
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Chargement…");
  });

  it("keeps the group titles of the @ menu out of its options", () => {
    const host = monter(MentionMenu, [], {
      props: {
        open: true,
        query: "",
        files: [
          { path: "src/a.ts", name: "a.ts" },
          { path: "src/b.ts", name: "b.ts" },
        ],
        index: 0,
        recents: 1,
        loading: false,
        hasMore: false,
      },
    });
    const list = host.querySelector("#mention-list") as HTMLElement;
    expect(list.getAttribute("role")).toBe("listbox");
    expect([...list.querySelectorAll('[role="option"]')].map((o) => o.id)).toEqual([
      "mention-opt-0",
      "mention-opt-1",
    ]);
    expect(list.querySelectorAll('[role="presentation"]').length).toBe(2);
  });
});

describe("icon buttons", () => {
  it('names "go to the bottom" and the removal of a pinned skill', () => {
    const conv = etat({ messages: [1, 2, 3], chatAwayFromBottom: true, scrollBtnBottom: 120 });
    const host = monter(ScrollDownButton, [[key(CHAT_DOMAIN_KEY), conv]]);
    expect(host.querySelector("button")?.getAttribute("aria-label")).toBe("Aller en bas");
    demonter();
    const comp = etat({ ragActives: [], pinnedSkills: [{ name: "code-review" }] });
    const h2 = monter(ComposerPins, [[key(COMPOSER_DOMAIN_KEY), comp]]);
    expect(h2.querySelector("button")?.getAttribute("aria-label")).toBe("Retirer le skill code-review");
  });
});

describe("focus trap of the large windows", () => {
  it("counts the open run details as a large window (Tab trapped)", () => {
    const runDetails = ref<unknown>(null);
    const chat = {
      runDetails,
      taskModal: ref(null),
      toolInfo: ref(null),
      showModelProps: ref(false),
      assistantForm: ref({ open: false, id: "", valeurs: {} }),
      templateFill: { open: false },
    };
    const s = {
      modules: { chat } as unknown as KeyboardState["modules"],
      modalState: ref({ isOpen: false }),
      contextMenu: ref({ isOpen: false }),
      showInfoModal: ref(false),
      imgZoom: ref(null),
      showNotifPanel: ref(false),
      currentView: ref("chat"),
      handleModalCancel: () => undefined,
    } as unknown as KeyboardState;
    const { largeModalOpen } = createKeyboard(s);
    expect(largeModalOpen.value).toBe(false);
    runDetails.value = { runId: "r1" };
    expect(largeModalOpen.value).toBe(true);
  });

  it("leaves the trap to the next window while one fades out", () => {
    document.body.innerHTML = `
      <div data-apercu-skin class="modal-leave-active"><button id="a1"></button></div>
      <div data-a11y-modal><button id="p1"></button><button id="p2"></button></div>`;
    for (const b of document.querySelectorAll("button"))
      Object.defineProperty(b, "offsetParent", { get: () => document.body });
    const s = {
      modules: { settings: { showSettingsModal: ref(true) } } as unknown as KeyboardState["modules"],
      modalState: ref({ isOpen: false }),
      contextMenu: ref({ isOpen: false }),
      showInfoModal: ref(false),
    } as unknown as KeyboardState;
    const { onGlobalKeydown } = createKeyboard(s);
    document.getElementById("p2")?.focus();
    onGlobalKeydown(new KeyboardEvent("keydown", { key: "Tab", cancelable: true }));
    expect(document.activeElement?.id).toBe("p1");
  });
});
