// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/core/approval.test.ts — approvals in the chat core: the card built from approval_request, the answer sent by button, by key or with an instruction, the fold, a conflict or a failure, what the chat keeps allowed. */
import * as Vue from "vue";
import type { ApprovalAnswer } from "@elpis/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SessionManager } from "../../../src/features/auth/session";
import { setupChat } from "../../../src/features/chat/core/chat";
import type { ChatModules } from "../../../src/features/chat/core/chat";
import type { Approval } from "../../../src/features/chat/core/state";
import type { ChatContext, ChatRootRefs } from "../../../src/features/chat/core/types";
import { clientSurFetch } from "../../aides";
import { answered, closeBench, fakeServer, livePage } from "../live-page";

type Ev = Record<string, unknown>;
type Api = Record<string, unknown> & {
  handleStreamEvent(e: Ev): Promise<void>;
  pendingApproval: Vue.Ref<Approval | null>;
  approvalGrants: Vue.Ref<readonly string[]>;
  takesInstruction: Vue.Ref<boolean>;
  hasInstruction: Vue.Ref<boolean>;
  showMentionDropdown: Vue.Ref<boolean>;
  askUserPanel: Vue.Ref<unknown>;
  answerApproval(answer: ApprovalAnswer): Promise<void>;
  approvalKeydown(ev: KeyboardEvent): boolean;
  handleInputKeydown(ev: KeyboardEvent): void;
  revokeChatApproval(key: string): Promise<void>;
};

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
  images: () => ({
    imageMode: Vue.ref(false),
    imageAvailable: Vue.ref(false),
    imageViewer: Vue.ref(null),
    imageGallery: Vue.ref(null),
    imagePop: Vue.ref(null),
    imageEscape: () => false,
    closeImageViewer: () => undefined,
    closeImageGallery: () => undefined,
    toggleImageMode: async () => false,
    closeImageMode: () => undefined,
    buildImageRequest: () => ({}),
    clearImageEditRef: () => undefined,
    loadImageStatus: async () => null,
  }),
} as unknown as ChatModules;

let scope: Vue.EffectScope | null = null;
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"],
  });
  localStorage.clear();
  document.body.innerHTML = "";
});
afterEach(() => {
  scope?.stop();
  scope = null;
  vi.useRealTimers();
});

function mount(answer: Response | null) {
  const posts: Record<string, unknown>[] = [];
  const revoked: string[] = [];
  const toasts: string[] = [];
  const r = {
    user: Vue.ref(null),
    settings: Vue.ref({}),
    config: Vue.ref({ active_mcp_ids: [] }),
    messages: Vue.ref([
      { role: "user", content: "Q" },
      { role: "assistant", content: "", isStreaming: true },
    ]),
    currentChatId: Vue.ref("c1"),
    inputMessage: Vue.ref(""),
    inputRef: Vue.ref(null),
    isStreaming: Vue.ref(true),
    currentView: Vue.ref("chat"),
    isUserScrolling: Vue.ref(false),
    features: Vue.ref({}),
  } as unknown as ChatRootRefs;
  const c = {
    showToast: (m: string, t?: string) => void toasts.push((t || "") + ":" + m),
    http: clientSurFetch((url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") {
        revoked.push(url);
        return answer === null ? null : answer.clone();
      }
      if (url !== "/api/chat/approval") return new Response("{}", { status: 404 });
      posts.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return answer === null ? null : answer.clone();
    }),
    openConfirm: async () => true,
    openPrompt: async () => null,
    systemAlert: Vue.ref(null),
    liveLogs: Vue.ref(null),
  } as unknown as ChatContext;
  scope = Vue.effectScope();
  const api = scope.run(() => setupChat(new SessionManager(), r, c, MODULES)) as unknown as Api;
  return { api, r, posts, revoked, toasts };
}

const request = (o: Ev = {}): Ev => ({
  type: "approval_request",
  call_id: "k1",
  chat_id: "c1",
  tool: "git_submit",
  reasons: ["git_push:client-portail"],
  ports: [],
  args: { repo: "client-portail", title: "Fix VAT" },
  scopes: ["once", "chat", "account"],
  step: 1,
  steps: 1,
  ...o,
});

const ok = (): Response => new Response(JSON.stringify({ ok: true }), { status: 200 });

/** A card shown long enough to be answered. */
async function shown(api: Api, o: Ev = {}): Promise<void> {
  await api.handleStreamEvent(request(o));
  await vi.advanceTimersByTimeAsync(600);
}

describe("approval card from the stream", () => {
  it("approval_request builds the card: reasons, ports, what it offers", async () => {
    const { api } = mount(ok());
    await api.handleStreamEvent(
      request({ reasons: ["network_lan:10.0.0.5", "type:delete"], ports: [443, 8443] }),
    );
    expect(api.pendingApproval.value).toEqual({
      chatId: "c1",
      callId: "k1",
      tool: "git_submit",
      reasons: ["network_lan:10.0.0.5", "type:delete"],
      ports: [443, 8443],
      args: { repo: "client-portail", title: "Fix VAT" },
      scopes: ["once", "chat", "account"],
      step: 1,
      steps: 1,
      answer: null,
    });
  });

  it("what cannot be read is left out; without scopes the card offers this call alone", async () => {
    const { api } = mount(ok());
    await api.handleStreamEvent(
      request({ reasons: [3, "sensitive:.env"], ports: ["22"], scopes: ["forever"] }),
    );
    expect(api.pendingApproval.value).toMatchObject({
      reasons: ["sensitive:.env"],
      ports: [],
      scopes: ["once"],
    });
  });

  it("approval_result folds the card, answered here or elsewhere", async () => {
    const { api } = mount(ok());
    await shown(api);
    await api.handleStreamEvent({ type: "approval_result", call_id: "k1", decision: "expired" });
    await vi.advanceTimersByTimeAsync(200);
    expect(api.pendingApproval.value).toBeNull();
  });
});

describe("turn over", () => {
  afterEach(closeBench);

  it("a card left open goes with its turn, in the page that sent it and in one that joined it", async () => {
    const server = fakeServer({ c1: answered("One", "aa") });
    const sender = await livePage(server);
    await sender.send("Mine");
    const joined = await livePage(server);
    const cards = (): unknown[] => [sender, joined].map((p) => p.api.pendingApproval.value?.callId ?? null);
    await server.emit(request({ chat_id: undefined }));
    expect(cards()).toEqual(["k1", "k1"]);
    await server.end();
    expect(cards()).toEqual([null, null]);
  });
});

describe("answer", () => {
  it("is sent as it is; the chosen button shows, then the card folds", async () => {
    const { api, posts } = mount(ok());
    for (const answer of ["once", "account", "deny"] as const) {
      await shown(api, { call_id: answer });
      await api.answerApproval(answer);
      expect(api.pendingApproval.value?.answer).toBe(answer);
      await vi.advanceTimersByTimeAsync(200);
      expect(api.pendingApproval.value).toBeNull();
    }
    expect(posts).toEqual(
      ["once", "account", "deny"].map((answer) => ({ chat_id: "c1", call_id: answer, answer })),
    );
    expect(api.approvalGrants.value).toEqual([]);
  });

  it("is ignored while the card has just come, and once given: a double click never answers the next card", async () => {
    const { api, posts } = mount(ok());
    await shown(api);
    void api.answerApproval("once");
    void api.answerApproval("account");
    await vi.advanceTimersByTimeAsync(0);
    await api.handleStreamEvent(request({ call_id: "k2" }));
    await api.answerApproval("account");
    await vi.advanceTimersByTimeAsync(300);
    await api.answerApproval("account");
    expect(posts.map((p) => [p["call_id"], p["answer"]])).toEqual([["k1", "once"]]);
    expect(api.pendingApproval.value).toMatchObject({ callId: "k2", answer: null });
  });

  it("« this chat » keeps every reason of the card, and each is revoked from the server", async () => {
    const { api, revoked } = mount(ok());
    await shown(api, { reasons: ["git_push:client-portail", "type:network"] });
    await api.answerApproval("chat");
    expect(api.approvalGrants.value).toEqual(["git_push:client-portail", "type:network"]);
    await api.revokeChatApproval("git_push:client-portail");
    expect(revoked).toEqual(["/api/chat/approval-grants?key=git_push%3Aclient-portail&chat_id=c1"]);
    expect(api.approvalGrants.value).toEqual(["type:network"]);
  });

  it("nothing waits any more (409): the card folds; any other failure gives the buttons back and says so", async () => {
    const gone = mount(new Response(JSON.stringify({ detail: "no pending call" }), { status: 409 }));
    await shown(gone.api);
    await gone.api.answerApproval("once");
    expect(gone.api.pendingApproval.value).toBeNull();
    expect(gone.toasts).toEqual([]);
    scope?.stop();
    const failed = mount(new Response("{}", { status: 500 }));
    await shown(failed.api);
    await failed.api.answerApproval("chat");
    expect(failed.api.pendingApproval.value?.answer).toBeNull();
    expect(failed.api.approvalGrants.value).toEqual([]);
    expect(failed.toasts).toEqual(["error:Réponse non envoyée : réessayez."]);
  });
});

describe("instruction and keys", () => {
  /** Key struck in the input (wired as in the page), in another element, or with nothing focused. */
  function strike(
    api: Api,
    key: string,
    o: KeyboardEventInit = {},
    where: "input" | "page" | "field" = "input",
  ) {
    const el =
      where === "page"
        ? document.body
        : document.body.appendChild(document.createElement(where === "input" ? "textarea" : "input"));
    const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o });
    el.addEventListener(
      "keydown",
      (e) => (where === "input" ? api.handleInputKeydown(e) : void api.approvalKeydown(e)),
      { once: true },
    );
    el.dispatchEvent(ev);
    return ev.defaultPrevented;
  }

  it("digits answer in the order of the buttons, Escape refuses, from the input or the page", async () => {
    const { api, posts } = mount(ok());
    for (const [key, where] of [
      ["1", "input"],
      ["2", "page"],
      ["3", "input"],
      ["4", "input"],
      ["Escape", "page"],
    ] as const) {
      await shown(api, { call_id: key });
      expect(strike(api, key, {}, where)).toBe(true);
      await vi.advanceTimersByTimeAsync(200);
    }
    expect(posts.map((p) => p["answer"])).toEqual(["once", "chat", "account", "deny", "deny"]);
  });

  it("a key meant for something else is left alone: card just come, other field, modifier, repeat, menu open, text typed, digit without a button", async () => {
    const { api, r, posts } = mount(ok());
    await api.handleStreamEvent(request({ scopes: ["once"] }));
    expect(strike(api, "1", {}, "page")).toBe(false);
    await vi.advanceTimersByTimeAsync(600);
    expect(strike(api, "1", {}, "field")).toBe(false);
    expect(strike(api, "1", { ctrlKey: true })).toBe(false);
    expect(strike(api, "1", { repeat: true })).toBe(false);
    expect(strike(api, "3")).toBe(false);
    api.showMentionDropdown.value = true;
    expect(strike(api, "1", {}, "page")).toBe(false);
    api.showMentionDropdown.value = false;
    r.inputMessage.value = "version ";
    expect(strike(api, "1")).toBe(false);
    expect(posts).toEqual([]);
  });

  it("a text written under the card is the instruction: Enter refuses with it, then the input empties", async () => {
    const { api, r, posts } = mount(ok());
    await shown(api);
    expect(api.takesInstruction.value).toBe(true);
    r.inputMessage.value = " use the staging repo ";
    expect(api.hasInstruction.value).toBe(true);
    expect(strike(api, "Enter", { shiftKey: true })).toBe(false);
    expect(strike(api, "Enter")).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(posts).toEqual([
      { chat_id: "c1", call_id: "k1", answer: "deny", comment: "use the staging repo" },
    ]);
    expect(r.inputMessage.value).toBe("");
  });

  it("« Deny » carries the instruction too; an approval leaves the text in the input", async () => {
    const { api, r, posts } = mount(ok());
    await shown(api);
    r.inputMessage.value = "then the tests";
    await api.answerApproval("once");
    expect(r.inputMessage.value).toBe("then the tests");
    await vi.advanceTimersByTimeAsync(200);
    r.inputMessage.value = "";
    await shown(api, { call_id: "k2" });
    r.inputMessage.value = "use the staging repo";
    await api.answerApproval("deny");
    expect(posts.map((p) => p["comment"])).toEqual([undefined, "use the staging repo"]);
  });

  it("while a menu or the questionnaire has the input, its text is no instruction and the keys are theirs", async () => {
    const { api, r, posts } = mount(ok());
    await shown(api);
    r.inputMessage.value = "@src";
    api.showMentionDropdown.value = true;
    expect([api.takesInstruction.value, api.hasInstruction.value]).toEqual([false, false]);
    api.showMentionDropdown.value = false;
    r.inputMessage.value = "";
    api.askUserPanel.value = { open: true };
    expect(api.takesInstruction.value).toBe(false);
    for (const key of ["3", "Escape"]) strike(api, key, {}, "page");
    expect(posts).toEqual([]);
  });

  it("an instruction that could not be sent stays in the input", async () => {
    const { api, r } = mount(new Response("{}", { status: 500 }));
    await shown(api);
    r.inputMessage.value = "use the staging repo";
    await api.answerApproval("deny");
    expect(r.inputMessage.value).toBe("use the staging repo");
    expect(api.pendingApproval.value?.answer).toBeNull();
  });

  it("what the input held when the card came is the next message, not an instruction, until it is emptied", async () => {
    const { api, r, posts } = mount(ok());
    r.inputMessage.value = "then update the README";
    await shown(api);
    expect(api.takesInstruction.value).toBe(false);
    strike(api, "Enter");
    expect(posts).toEqual([]);
    r.inputMessage.value = "";
    await Vue.nextTick();
    expect(api.takesInstruction.value).toBe(true);
    r.inputMessage.value = "no, another branch";
    expect(api.hasInstruction.value).toBe(true);
  });
});
