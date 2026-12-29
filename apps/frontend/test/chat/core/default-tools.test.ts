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
  const toasts: string[] = [];
  const showToast = (message: string): void => void toasts.push(message);
  scope = Vue.effectScope();
  const tools = scope.run(() =>
    createChatTools({ r, ctx: { http, showToast }, e } as unknown as ChatCore, session),
  )!;
  const signIn = async (): Promise<void> => {
    r.user.value = COMPTE_A as unknown as User;
    await vi.waitFor(() => expect(appels.map((a) => a.url)).toContain("/api/mcp/manifest-servers"));
    await new Promise((ok) => setTimeout(ok, 0));
  };
  return { r, e, tools, signIn, toasts, calls: appels };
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

describe("files the assistant opens with its tools", () => {
  it("the tools a file needs go on in this chat only, and it is said once; the next chat starts with the usual ones", async () => {
    const { e, r, tools, signIn, toasts } = mount();
    // Families not read yet: nothing to turn on.
    expect(tools.letOpen("a.pdf")).toBe(true);
    await signIn();
    const usual = { ...e.localTools.value };
    e.localTools.value = { ...usual, fs: false };
    expect([tools.letOpen("a.csv"), tools.letOpen("b.zip")]).toEqual([true, true]);
    expect(e.localTools.value["fs"]).toBe(true);
    expect(toasts).toEqual(["« Fichiers » activé dans cette conversation pour ouvrir ce fichier"]);
    e.localTools.value = { ...usual, fs: false };
    tools.applyChatTools(tools.defaultToolKeys());
    expect(e.localTools.value).toEqual(usual);
    expect([tools.letOpen("c.docx"), tools.openRefusal("c.docx")]).toEqual([
      false,
      "c.docx : l'assistant n'a pas d'outil pour l'ouvrir. Demandez à votre administrateur.",
    ]);
    expect(toasts).toHaveLength(1);
    r.settings.value = { enable_mcp: false } as never;
    expect([tools.letOpen("a.csv"), tools.openRefusal("a.csv")]).toEqual([
      false,
      "a.csv : activez « MCP » dans vos paramètres pour que l'assistant puisse l'ouvrir.",
    ]);
  });

  it("files joined before the tools of the account were known turn theirs on once they are; one that nothing opens is said", async () => {
    const { e, signIn, toasts } = mount();
    e.attachedFiles.value = [{ name: "site.html" }, { name: "b.docx" }, { name: "c.txt", content: "C" }];
    await signIn();
    expect(toasts).toEqual([
      "b.docx : l'assistant n'a pas d'outil pour l'ouvrir. Demandez à votre administrateur.",
    ]);
  });

  it("a family that is on gets back the one tool that reads the file, not the others its user took off", async () => {
    const { e, tools, signIn } = mount();
    await signIn();
    e.mcpUserCategories.value = [
      { name: "fs", tools: [{ name: "read_file" }, { name: "write_file" }, { name: "edit_file" }] },
    ] as never;
    e.localTools.value = { fs: true };
    e.excludedTools.value = { read_file: true, write_file: true };
    expect(tools.letOpen("a.csv")).toBe(true);
    expect(e.excludedTools.value).toEqual({ write_file: true });
  });

  it("a PDF, a Word file, a deck and a workbook turn on the Office tools, never those of files", async () => {
    const { e, tools, signIn } = mount();
    await signIn();
    const readers = ["pdf_read", "docx_read", "pptx_read", "xlsx_read"];
    e.mcpUserCategories.value = [
      { name: "fs", tools: [{ name: "read_file" }] },
      { name: "office", tools: readers.map((name) => ({ name })) },
    ] as never;
    for (const [i, name] of ["A.PDF", "b.docx", "c.ppsx", "d.xlsm"].entries()) {
      e.localTools.value = { fs: false, office: false };
      expect(tools.letOpen(name)).toBe(true);
      expect(e.localTools.value).toEqual({ fs: false, office: true });
      e.excludedTools.value = { [String(readers[i])]: true };
      expect(tools.letOpen(name)).toBe(true);
      expect(e.excludedTools.value).toEqual({});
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
