// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/core/questionnaire-integration.test.ts — ask_user questionnaire with the real handlers: keys of the chat text area, global Escape cascade, draft given back by a regeneration. */
import * as Vue from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createKeyboard } from "../../../src/app/root/keyboard";
import type { KeyboardState } from "../../../src/app/root/keyboard";
import { SessionManager } from "../../../src/features/auth/session";
import { setupChat } from "../../../src/features/chat/core/chat";
import type { ChatModules } from "../../../src/features/chat/core/chat";
import type { ChatContext, ChatMessageData, ChatRootRefs } from "../../../src/features/chat/core/types";
import { clientSurFetch } from "../../aides";

type Api = Record<string, unknown> & {
  generateResponse(): Promise<void>;
  handleInputKeydown(ev: KeyboardEvent): void;
  askUserKeydown(ev: KeyboardEvent): boolean;
  reopenAskUser(): void;
  handleInputInput(): Promise<void>;
};

const voiceState = { takesEscape: false };

const MODULES = {
  sampling: () => ({
    showSamplingPanel: Vue.ref(false),
    samplingOverride: Vue.ref({}),
    reasoningEffortValues: Vue.ref([]),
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
    voiceEscape: () => voiceState.takesEscape,
  }),
  images: () => ({ imageViewer: Vue.ref(null) }),
} as unknown as ChatModules;

function refs(messages: ChatMessageData[] = []): ChatRootRefs {
  return {
    user: Vue.ref(null),
    settings: Vue.ref({ enable_editor: false }),
    config: Vue.ref({ active_mcp_ids: [] }),
    messages: Vue.ref(messages),
    currentChatId: Vue.ref("c1"),
    inputMessage: Vue.ref(""),
    inputRef: Vue.ref(null),
    isStreaming: Vue.ref(false),
    currentView: Vue.ref("chat"),
    isUserScrolling: Vue.ref(false),
    features: Vue.ref({}),
  } as ChatRootRefs;
}

const ctx = (): ChatContext =>
  ({
    showToast: () => undefined,
    http: clientSurFetch(async () => new Response("{}", { status: 404 })),
    openConfirm: async () => true,
    openPrompt: async () => null,
    systemAlert: Vue.ref(null),
    liveLogs: Vue.ref(null),
  }) as unknown as ChatContext;

const QS = () => [
  { q: "What?", options: ["A", "B"], multi: false, _sel: [], _free: "" },
  { q: "Tools?", options: ["X", "Y"], multi: true, _sel: [], _free: "" },
];

type Panel = { items: unknown[]; idx: number; open: boolean; draft: string } | null;

/** Real chat, questionnaire closed then reopened over a draft, global keyboard in capture and text area in the page. */
function mount(draft = "") {
  const scope = Vue.effectScope();
  const r = refs([
    { role: "user", content: "Q" },
    { role: "assistant", content: "R" },
  ]);
  const api = scope.run(() => setupChat(new SessionManager(), r, ctx(), MODULES)) as unknown as Api;
  const s = {
    modules: { chat: api } as unknown as KeyboardState["modules"],
    modalState: Vue.ref({ isOpen: false }),
    contextMenu: Vue.ref({ isOpen: false }),
    showInfoModal: Vue.ref(false),
    imgZoom: Vue.ref(null),
    showNotifPanel: Vue.ref(false),
    currentView: Vue.ref("chat"),
    inputMessage: r.inputMessage,
    inputRef: Vue.ref(null),
    handleModalCancel: () => undefined,
  } as unknown as KeyboardState;
  const keyboard = createKeyboard(s);
  document.addEventListener("keydown", keyboard.onGlobalKeydown, { capture: true });
  const card = document.createElement("div");
  const area = document.createElement("textarea");
  card.appendChild(area);
  document.body.appendChild(card);
  card.addEventListener("keydown", (ev) => void api.askUserKeydown(ev));
  area.addEventListener("keydown", (ev) => api.handleInputKeydown(ev));
  r.inputRef.value = area;
  const panel = api["askUserPanel"] as Vue.Ref<Panel>;
  r.inputMessage.value = draft;
  panel.value = { items: QS(), idx: 0, open: false, draft: "" };
  api.reopenAskUser();
  const press = (key: string, extra: KeyboardEventInit = {}): KeyboardEvent => {
    const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
    area.dispatchEvent(ev);
    return ev;
  };
  const unmount = (): void => {
    document.removeEventListener("keydown", keyboard.onGlobalKeydown, { capture: true });
    scope.stop();
    card.remove();
  };
  return { api, r, panel, press, unmount };
}

let stop: (() => void) | null = null;

beforeEach(() => {
  voiceState.takesEscape = false;
});

afterEach(() => {
  stop?.();
  stop = null;
  vi.unstubAllGlobals();
});

describe("Escape: one action per key", () => {
  it("closes the open @ menu, the questionnaire stays", () => {
    const t = mount();
    stop = t.unmount;
    (t.api["showMentionDropdown"] as Vue.Ref<boolean>).value = true;
    t.press("Escape");
    expect((t.api["showMentionDropdown"] as Vue.Ref<boolean>).value).toBe(false);
    expect(t.panel.value?.open).toBe(true);
  });

  it("only stops a dictation in progress", () => {
    const t = mount();
    stop = t.unmount;
    voiceState.takesEscape = true;
    t.press("Escape");
    expect(t.panel.value?.open).toBe(true);
    voiceState.takesEscape = false;
    t.press("Escape");
    expect(t.panel.value?.open).toBe(false);
  });
});

describe("approval card", () => {
  it("takes the keys of the page, not those struck over the editor in full screen", () => {
    const editorFullscreen = Vue.ref(true);
    const approvalKeydown = vi.fn(() => true);
    const chat = {
      approvalKeydown,
      assistantForm: Vue.ref({ open: false }),
      templateFill: { open: false },
    };
    const { onGlobalKeydown } = createKeyboard({
      modules: { chat, editor: { editorFullscreen } },
      currentView: Vue.ref("chat"),
      modalState: Vue.ref({ isOpen: false }),
      contextMenu: Vue.ref({ isOpen: false }),
      showInfoModal: Vue.ref(false),
      imgZoom: Vue.ref(null),
      showNotifPanel: Vue.ref(false),
    } as unknown as KeyboardState);
    document.addEventListener("keydown", onGlobalKeydown, { capture: true });
    stop = () => document.removeEventListener("keydown", onGlobalKeydown, { capture: true });
    const strike = (): unknown => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "1" }));
    strike();
    expect(approvalKeydown).not.toHaveBeenCalled();
    editorFullscreen.value = false;
    strike();
    expect(approvalKeydown).toHaveBeenCalledOnce();
  });
});

describe("Enter with an open menu", () => {
  it("goes to the @ menu before the questionnaire", () => {
    const t = mount();
    stop = t.unmount;
    (t.api["showMentionDropdown"] as Vue.Ref<boolean>).value = true;
    const ev = t.press("Enter");
    expect(ev.defaultPrevented).toBe(true);
    expect(t.panel.value?.idx).toBe(0);
  });

  it('takes a "/" as the text of the answer: no command menu opens', async () => {
    const t = mount();
    stop = t.unmount;
    const area = t.r.inputRef.value as HTMLTextAreaElement;
    t.r.inputMessage.value = area.value = "/";
    area.setSelectionRange(1, 1);
    await t.api.handleInputInput();
    expect((t.api["showSlash"] as Vue.Ref<boolean>).value).toBe(false);
    t.press("Enter");
    expect(t.panel.value?.idx).toBe(1);
  });

  it("moves to the next question when the menus are closed", () => {
    const t = mount();
    stop = t.unmount;
    t.press("Enter");
    expect(t.panel.value?.idx).toBe(1);
  });

  it("neither sends nor moves on during an IME composition", () => {
    const t = mount();
    stop = t.unmount;
    const ev = t.press("Enter", { isComposing: true });
    expect(ev.defaultPrevented).toBe(false);
    expect(t.panel.value?.idx).toBe(0);
  });
});

describe("generation: the draft comes back", () => {
  it("gives the draft back to the text area and closes the panel when the answer is regenerated", async () => {
    vi.stubGlobal("fetch", async () => {
      return new Response(
        JSON.stringify({
          type: "final",
          assistant: "Ok",
          chat_id: "c1",
          run_ids: [],
          metrics: null,
          persisted: true,
        }) + "\n",
        { status: 200 },
      );
    });
    const t = mount("my draft");
    stop = t.unmount;
    expect(t.r.inputMessage.value).toBe("");
    t.r.inputMessage.value = "free text being typed";
    await t.api.generateResponse();
    expect(t.panel.value).toBeNull();
    expect(t.r.inputMessage.value).toBe("my draft");
  });
});
