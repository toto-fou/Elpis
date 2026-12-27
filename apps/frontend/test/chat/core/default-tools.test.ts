// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/core/default-tools.test.ts — tools checked by default: applied on the home page as soon as the account is loaded, like “New chat”; never on an open or resumed chat, nor when the MCP panel reads the list again; built-in categories named in the language of the interface; tools of a category chosen one by one. */
import * as Vue from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createChatState } from "../../../src/features/chat/core/state";
import type { ChatCore } from "../../../src/features/chat/core/links";
import { createChatTools } from "../../../src/features/chat/core/chat-tools";
import type { ChatMessageData, ChatRootRefs, User } from "../../../src/features/chat/core/types";
import { changeLanguage } from "../../../src/platform/i18n";
import { COMPTE_A, faireClient, json } from "../../aides";

const CATEGORIES = [
  { name: "fs", label: "Files", default_on: true, tools: [{ name: "read_file" }] },
  { name: "chart", label: "Charts", default_on: true },
  { name: "web", label: "Web", default_on: false },
];
const SERVERS = [
  { name: "wiki", default_on: true },
  { name: "tickets", default_on: false },
];

let scope: Vue.EffectScope | null = null;
afterEach(() => {
  scope?.stop();
  scope = null;
});

function mount(chat: string | null = null, messages: ChatMessageData[] = []) {
  const { http, session, appels } = faireClient({
    "/api/mcp/categories": json({ ok: true, categories: CATEGORIES }),
    "/api/mcp/manifest-servers": json({ ok: true, servers: SERVERS }),
  });
  const r = {
    user: Vue.ref<User | null>(null),
    settings: Vue.ref({}),
    config: Vue.ref({ active_mcp_ids: ["former"] }),
    messages: Vue.ref(messages),
    currentChatId: Vue.ref(chat),
  } as unknown as ChatRootRefs;
  const e = createChatState();
  scope = Vue.effectScope();
  const tools = scope.run(() =>
    createChatTools({ r, ctx: { http, showToast: () => undefined }, e } as unknown as ChatCore, session),
  )!;
  const signIn = async (): Promise<void> => {
    r.user.value = COMPTE_A as unknown as User;
    await vi.waitFor(() => expect(appels.map((a) => a.url)).toContain("/api/mcp/manifest-servers"));
    await new Promise((ok) => setTimeout(ok, 0));
  };
  return { r, e, tools, signIn, calls: appels };
}

describe("tools checked by default at load", () => {
  it("empty home page: as soon as the account arrives, the default categories and manifest servers are checked", async () => {
    const { r, e, signIn } = mount();
    await signIn();
    expect(e.localTools.value).toEqual({ fs: true, chart: true, web: false });
    expect(e.manifestTools.value).toEqual({ wiki: true, tickets: false });
    expect(r.config.value.active_mcp_ids).toEqual([]);
  });

  it("open or resumed chat: nothing is checked on its own, its own tools apply", async () => {
    for (const [chat, messages] of [
      ["c1", []],
      [null, [{ role: "user", content: "Bonjour" }]],
    ] as const) {
      const { r, e, signIn } = mount(chat, [...messages]);
      await signIn();
      expect(e.localTools.value).toEqual({ fs: false, chart: false, web: false });
      expect(r.config.value.active_mcp_ids).toEqual(["former"]);
      scope?.stop();
    }
  });

  it("the MCP panel reads the list again without checking what the user unchecked", async () => {
    const { e, signIn, calls } = mount();
    await signIn();
    e.localTools.value = { ...e.localTools.value, fs: false };
    const before = calls.length;
    e.showMcpPanel.value = true;
    await vi.waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(before + 2));
    await new Promise((ok) => setTimeout(ok, 0));
    expect(e.localTools.value).toEqual({ fs: false, chart: true, web: false });
  });

  it("a built-in category is named in the language of the interface, in the list and on the sheet of a tool", async () => {
    const { e, tools, signIn } = mount();
    await signIn();
    const names = (): unknown[] => {
      const files = e.mcpUserCategories.value[0];
      tools.openToolInfo(files?.tools?.[0], files);
      return [...tools.toolChoices().map((c) => c.label), e.toolInfo.value?.["cat"]];
    };
    expect(names()).toEqual(["Fichiers", "Graphiques", "Web", "wiki", "tickets", "Fichiers"]);
    await changeLanguage("en");
    try {
      expect(names()).toEqual(["Files", "Charts", "Web", "wiki", "tickets", "Files"]);
    } finally {
      await changeLanguage("fr");
    }
  });
});

describe("tools of a category, one by one", () => {
  it("what is kept; without any it goes off and forgets its choice; the first one turns it on, alone", async () => {
    const { e, tools, signIn } = mount();
    await signIn();
    const cat = { name: "fs", tools: [{ name: "read" }, { name: "write" }, { name: "edit" }] };
    const state = (): unknown[] => [e.localTools.value["fs"], tools.activeTools(cat), e.excludedTools.value];
    expect(state()).toEqual([true, ["read", "write", "edit"], {}]);
    tools.setActiveTools(cat, ["read", "write"]);
    expect(state()).toEqual([true, ["read", "write"], { edit: true }]);
    tools.setActiveTools(cat, []);
    expect(state()).toEqual([false, [], {}]);
    tools.setActiveTools(cat, ["edit"]);
    expect(state()).toEqual([true, ["edit"], { read: true, write: true }]);
  });

  it("the choice of another category stays", async () => {
    const { e, tools, signIn } = mount();
    await signIn();
    e.excludedTools.value = { chart_bar: true };
    tools.setActiveTools({ name: "fs", tools: [{ name: "read" }] }, []);
    expect(e.excludedTools.value).toEqual({ chart_bar: true });
    expect(e.localTools.value).toEqual({ fs: false, chart: true, web: false });
  });
});
