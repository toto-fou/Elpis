// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/core/approval-mode.test.ts — approval mode of a chat: its own choice, else the account's default; set by a round trip (a blank chat keeps it locally); read with the chat; sent with the creation of a new chat. */
import * as Vue from "vue";
import type { ApprovalChatMode } from "@elpis/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SessionManager } from "../../../src/features/auth/session";
import { setupChat } from "../../../src/features/chat/core/chat";
import type { ChatModules } from "../../../src/features/chat/core/chat";
import { createChatState } from "../../../src/features/chat/core/state";
import type { ChatCore } from "../../../src/features/chat/core/links";
import { createChatTools } from "../../../src/features/chat/core/chat-tools";
import type { ChatContext, ChatRootRefs } from "../../../src/features/chat/core/types";
import { clientSurFetch, faireClient, json } from "../../aides";

type Surface = Record<string, unknown> & {
  chatApprovalMode: Vue.Ref<ApprovalChatMode>;
  chatApprovalModeDefault: Vue.Ref<ApprovalChatMode>;
  approvalsOn: Vue.Ref<boolean>;
  setApprovalMode(mode: ApprovalChatMode): Promise<boolean>;
  sendMessage(): Promise<void>;
  startNewChat(): Promise<void>;
  loadChat(id: string): Promise<void>;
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
  localStorage.clear();
});
afterEach(() => {
  scope?.stop();
  scope = null;
  vi.unstubAllGlobals();
});

function refs(chatId: string | null, settings: Record<string, unknown> = {}): ChatRootRefs {
  return {
    user: Vue.ref(null),
    settings: Vue.ref(settings),
    config: Vue.ref({ active_mcp_ids: [] }),
    messages: Vue.ref([]),
    currentChatId: Vue.ref(chatId),
    inputMessage: Vue.ref(""),
    inputRef: Vue.ref(null),
    isStreaming: Vue.ref(false),
    currentView: Vue.ref("chat"),
    isUserScrolling: Vue.ref(false),
    features: Vue.ref({}),
  } as unknown as ChatRootRefs;
}

describe("setApprovalMode", () => {
  function tools(chat: string | null, routes: Parameters<typeof faireClient>[0] = {}) {
    const { http, session, appels } = faireClient(routes);
    const toasts: string[] = [];
    const e = createChatState();
    const r = refs(chat);
    scope = Vue.effectScope();
    const o = scope.run(() =>
      createChatTools(
        { r, ctx: { http, showToast: (m: string) => toasts.push(m) }, e } as unknown as ChatCore,
        session,
      ),
    )!;
    return { o, e, appels, toasts };
  }

  it("a blank chat keeps the mode locally, without a request", async () => {
    const { o, e, appels } = tools(null);
    expect(await o.setApprovalMode("auto")).toBe(true);
    expect(e.approvalMode.value).toBe("auto");
    expect(appels).toEqual([]);
  });

  it("a chat of the server: PUT, and the local mirror follows only a success", async () => {
    const { o, e, appels } = tools("c1", {
      "PUT /api/saved/chats/c1/approval-mode": json({ ok: true, approval_mode: "step" }),
    });
    expect(await o.setApprovalMode("step")).toBe(true);
    expect(e.approvalMode.value).toBe("step");
    expect(appels).toHaveLength(1);
    expect(appels[0]?.init?.method).toBe("PUT");
    expect(JSON.parse(String(appels[0]?.init?.body))).toEqual({ approval_mode: "step" });
  });

  it("a refusal or a server error leaves the mode as it was and tells the user", async () => {
    for (const status of [404, 500]) {
      const { o, e, toasts } = tools("c1", {
        "PUT /api/saved/chats/c1/approval-mode": json({ detail: "chat not found" }, status),
      });
      e.approvalMode.value = "auto";
      expect(await o.setApprovalMode("step")).toBe(false);
      expect(e.approvalMode.value).toBe("auto");
      expect(toasts).toEqual(["Mode non modifié : réessayez."]);
      scope?.stop();
    }
  });

  it("the mode a chat is read with replaces the choice; none, or an unknown one, follows the account's default", () => {
    const { o, e } = tools("c1");
    o.applyChatApprovals("auto", null);
    expect(e.approvalMode.value).toBe("auto");
    o.applyChatApprovals(undefined, null);
    expect(e.approvalMode.value).toBeNull();
    o.applyChatApprovals("step", null);
    o.applyChatApprovals("fast", null);
    expect(e.approvalMode.value).toBeNull();
  });

  it("what a chat keeps allowed is read with it, and leaves with it", () => {
    const { o, e } = tools("c1");
    o.applyChatApprovals(null, ["git_push:client-portail", 4]);
    expect(e.approvalGrants.value).toEqual(["git_push:client-portail"]);
    o.applyChatApprovals(null, undefined);
    expect(e.approvalGrants.value).toEqual([]);
  });
});

describe("mode of the chat in the surface", () => {
  function chat(
    chatId: string | null,
    settings: Record<string, unknown>,
    routes: Record<string, Response> = {},
  ) {
    const c = {
      showToast: () => undefined,
      http: clientSurFetch((url: string, init?: RequestInit) => {
        const hit = routes[`${init?.method ?? "GET"} ${url}`];
        return hit ? hit.clone() : new Response("{}", { status: 404 });
      }),
      openConfirm: async () => true,
      openPrompt: async () => null,
      systemAlert: Vue.ref(null),
      liveLogs: Vue.ref(null),
    } as unknown as ChatContext;
    const r = refs(chatId, settings);
    scope = Vue.effectScope();
    const api = scope.run(() => setupChat(new SessionManager(), r, c, MODULES)) as unknown as Surface;
    return { api, r };
  }

  it("the chat's own choice, else the account's default, else Standard", async () => {
    const standard = chat("c1", {});
    expect([standard.api.chatApprovalMode.value, standard.api.chatApprovalModeDefault.value]).toEqual([
      "standard",
      "standard",
    ]);
    scope?.stop();
    const { api, r } = chat(
      "c1",
      { approval_mode_default: "step" },
      {
        "PUT /api/saved/chats/c1/approval-mode": json({ ok: true, approval_mode: "auto" }),
      },
    );
    expect(api.chatApprovalMode.value).toBe("step");
    await api.setApprovalMode("auto");
    expect([api.chatApprovalMode.value, api.chatApprovalModeDefault.value]).toEqual(["auto", "step"]);
    (r.settings.value as Record<string, unknown>)["approval_mode_default"] = "standard";
    expect([api.chatApprovalMode.value, api.chatApprovalModeDefault.value]).toEqual(["auto", "standard"]);
    await api.startNewChat();
    expect(api.chatApprovalMode.value).toBe("standard");
  });

  it("a chat read from the server brings its own mode; one without follows the default", async () => {
    const withMode = chat(
      null,
      { approval_mode_default: "step" },
      {
        "GET /api/saved/chats/c9": json({ id: "c9", title: "T", messages: [], approval_mode: "auto" }),
      },
    );
    await withMode.api.loadChat("c9");
    expect(withMode.api.chatApprovalMode.value).toBe("auto");
    scope?.stop();
    const without = chat(
      null,
      { approval_mode_default: "step" },
      {
        "GET /api/saved/chats/c8": json({ id: "c8", title: "T", messages: [] }),
      },
    );
    await without.api.loadChat("c8");
    expect(without.api.chatApprovalMode.value).toBe("step");
  });

  it("the chip and /mode exist once the account has turned the approvals beta on, while the admin offers it", () => {
    const beta_features = { approvals: true };
    const beta = { approvals: { available: false, enabled: true } };
    const shown = [{}, { beta_features }, { beta_features, beta }].map((settings) => {
      const { value } = chat(null, settings).api.approvalsOn;
      scope?.stop();
      return value;
    });
    expect(shown).toEqual([false, true, false]);
  });
});

describe("a mode chosen on a blank chat", () => {
  function creating(answer: Response) {
    const bodies: Record<string, unknown>[] = [];
    const toasts: string[] = [];
    const c = {
      showToast: (m: string) => toasts.push(m),
      http: clientSurFetch((url: string, init?: RequestInit) => {
        if (url !== "/api/saved/chats/new") return new Response("{}", { status: 404 });
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return answer.clone();
      }),
      openConfirm: async () => true,
      openPrompt: async () => null,
      systemAlert: Vue.ref(null),
      liveLogs: Vue.ref(null),
    } as unknown as ChatContext;
    const r = refs(null);
    scope = Vue.effectScope();
    const api = scope.run(() => setupChat(new SessionManager(), r, c, MODULES)) as unknown as Surface;
    return { api, r, bodies, toasts };
  }

  it("is sealed in the creation of the chat", async () => {
    vi.stubGlobal("fetch", async (_u: string, init: { signal: AbortSignal }) => {
      void init;
      const final = {
        type: "final",
        assistant: "Ok",
        chat_id: "n1",
        run_ids: [],
        metrics: null,
        persisted: true,
      };
      return new Response(JSON.stringify(final) + "\n", { status: 200 });
    });
    const { api, r, bodies } = creating(json({ id: "n1" }));
    await api.setApprovalMode("auto");
    r.inputMessage.value = "Bonjour";
    await api.sendMessage();
    expect(bodies).toEqual([{ plan_mode: false, project_id: null, approval_mode: "auto" }]);
    expect(r.currentChatId.value).toBe("n1");
  });

  it("is not sent when none was chosen: the account's default applies", async () => {
    vi.stubGlobal("fetch", async () => {
      const final = {
        type: "final",
        assistant: "Ok",
        chat_id: "n1",
        run_ids: [],
        metrics: null,
        persisted: true,
      };
      return new Response(JSON.stringify(final) + "\n", { status: 200 });
    });
    const { api, r, bodies } = creating(json({ id: "n1" }));
    r.inputMessage.value = "Bonjour";
    await api.sendMessage();
    expect(bodies).toEqual([{ plan_mode: false, project_id: null }]);
  });

  it("when the chat cannot be created with it, nothing is sent and the user is told", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const { api, r, bodies, toasts } = creating(json({}, 500));
    await api.setApprovalMode("step");
    r.inputMessage.value = "Bonjour";
    await api.sendMessage();
    expect(bodies).toEqual([{ plan_mode: false, project_id: null, approval_mode: "step" }]);
    expect(toasts).toEqual([
      "Message non envoyé : la conversation n'a pas pu être créée avec son mode. Réessayez.",
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(r.messages.value).toEqual([]);
  });
});
