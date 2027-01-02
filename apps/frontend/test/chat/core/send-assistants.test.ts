// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/core/send-assistants.test.ts — sending taken by the open "/" menu; creation assistants: required field, missing requirements (setting, feature of the instance), window closed, category checked, skill pinned once, framing sent. */
import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";

import { createSend } from "../../../src/features/chat/core/send";

function mount(
  tools: Record<string, boolean>,
  settings: Record<string, unknown> = {},
  features: Record<string, unknown> | null = null,
) {
  const toasts: { m: string; t?: string }[] = [];
  const generateResponse = vi.fn(() => Promise.resolve());
  const c = {
    r: {
      currentView: ref("settings"),
      settings: ref(settings),
      features: ref(features),
      inputMessage: ref(""),
      isStreaming: ref(false),
      currentChatId: ref("c1"),
      messages: ref<{ content?: string }[]>([]),
      inputRef: ref(null),
    },
    ctx: {
      showToast: (m: string, t?: string) => void toasts.push({ m, t }),
      closeSettings: vi.fn(),
      loadSettingsData: vi.fn(),
    },
    e: {
      localTools: ref({ ...tools }),
      assistantForm: ref({ open: false, id: "", values: {} as Record<string, string> }),
      planMode: ref(false),
      approvalMode: ref(null),
      attachedFiles: ref([]),
    },
    f: { composeRestoreDraft: null },
    l: {
      autoResize: () => undefined,
      generateResponse,
      voice: () => ({ stopDictation: () => undefined }),
    },
  };
  const pinnedSkills = { value: [] as { name: string }[] };
  const slashEnter = vi.fn(() => false);
  const startNewChat = vi.fn(() => Promise.resolve());
  const send = createSend(
    c as never,
    {
      closeMentionDropdown: () => undefined,
      slashEnter,
      pinnedSkills,
      ensureServerChat: () => Promise.resolve("c1"),
      startNewChat,
    } as never,
  );
  const content = (): string => c.r.messages.value[0]?.content ?? "";
  return { c, send, toasts, generateResponse, pinnedSkills, startNewChat, slashEnter, content };
}

describe("sendMessage", () => {
  it("leaves the send to the open / menu, even during a generation; otherwise the text leaves", async () => {
    const m = mount({});
    m.c.r.inputMessage.value = "/usage";
    m.slashEnter.mockReturnValueOnce(true);
    await m.send.sendMessage();
    expect(m.generateResponse).not.toHaveBeenCalled();
    expect(m.c.r.inputMessage.value).toBe("/usage");
    m.c.r.isStreaming.value = true;
    await m.send.sendMessage();
    expect(m.slashEnter).toHaveBeenCalledTimes(2);
    expect(m.generateResponse).not.toHaveBeenCalled();
    m.c.r.isStreaming.value = false;
    m.c.r.inputMessage.value = "What does /usage say?";
    await m.send.sendMessage();
    expect(m.content()).toBe("What does /usage say?");
    expect(m.generateResponse).toHaveBeenCalledOnce();
  });
});

describe("openAssistant", () => {
  it("opens the form with its values, ignores an unknown id", () => {
    const { c, send } = mount({});
    send.openAssistant("routine", { objectif: "Watch" });
    expect(c.e.assistantForm.value).toMatchObject({
      open: true,
      id: "routine",
      values: { objectif: "Watch" },
    });
    send.openAssistant("unknown");
    expect(c.e.assistantForm.value.id).toBe("routine");
  });
});

describe("launchAssistantForm", () => {
  it("empty required field: error, form still open, nothing sent", async () => {
    const { c, send, toasts, generateResponse } = mount({ skill: false, routine: false });
    send.openAssistant("routine");
    await send.launchAssistantForm();
    expect(toasts).toEqual([{ m: "Objectif requis", t: "error" }]);
    expect(c.e.assistantForm.value.open).toBe(true);
    expect(generateResponse).not.toHaveBeenCalled();
  });

  it("closes the form, pins the skill and sends the framing; no category to check for a routine", async () => {
    const { c, send, toasts, generateResponse, pinnedSkills, startNewChat, content } = mount({ fs: false });
    send.openAssistant("routine", { objectif: "Sum up the tickets", quand: "Monday 8 am" });
    await send.launchAssistantForm();
    expect(c.e.assistantForm.value.open).toBe(false);
    expect(c.r.currentView.value).toBe("chat");
    expect(startNewChat).toHaveBeenCalledOnce();
    expect(c.e.localTools.value).toEqual({ fs: false });
    expect(pinnedSkills.value.map((s) => s.name)).toEqual(["create-a-routine"]);
    expect(toasts).toEqual([]);
    expect(content()).toContain("**Objectif :** Sum up the tickets");
    expect(content()).toContain("**Quand :** Monday 8 am");
    expect(generateResponse).toHaveBeenCalledOnce();
  });

  it("two quick clicks on the launch button start one chat", async () => {
    const { send, startNewChat, generateResponse } = mount({ skill: true });
    send.openAssistant("routine", { objectif: "Sum up", quand: "Monday" });
    await Promise.all([send.launchAssistantForm(), send.launchAssistantForm()]);
    expect(startNewChat).toHaveBeenCalledOnce();
    expect(generateResponse).toHaveBeenCalledOnce();
  });

  it("pins the skill once and checks the Files category without a notice", async () => {
    const { c, send, toasts, pinnedSkills } = mount({ fs: false });
    for (const sujet of ["Deploy", "Deploy again"]) {
      send.openAssistant("skill", { sujet });
      await send.launchAssistantForm();
    }
    expect(pinnedSkills.value).toHaveLength(1);
    expect(c.e.localTools.value).toEqual({ fs: true });
    expect(toasts).toEqual([]);
  });

  it("says that the routine cannot be saved when their creation is off; otherwise nothing", async () => {
    const launch = async (tools: Record<string, boolean>, settings: Record<string, unknown>) => {
      const m = mount(tools, settings);
      m.send.openAssistant("routine", { objectif: "Watch" });
      await m.send.launchAssistantForm();
      return m.toasts.map((x) => x.m);
    };
    expect(await launch({ skill: true }, { routine_tool_enabled: false })).toEqual([
      "Création de routines coupée (Paramètres › Fonctionnalités) : l’assistant rédigera la routine sans pouvoir l’enregistrer",
    ]);
    expect(await launch({}, {})).toEqual([]);
    expect(await launch({ skill: true }, { routine_tool_enabled: true })).toEqual([]);
  });

  it("says that the agent cannot be saved when the administrator cut the sub-agents; on or unknown, nothing", async () => {
    const launch = async (features: Record<string, unknown> | null) => {
      const m = mount({ skill: true }, {}, features);
      m.send.openAssistant("agent", { nom: "sql-review", mission: "Review" });
      await m.send.launchAssistantForm();
      expect(m.pinnedSkills.value.map((s) => s.name)).toEqual(["create-an-agent"]);
      return m.toasts.map((x) => x.m);
    };
    expect(await launch({ agents: false })).toEqual([
      "Sous-agents coupés par l’administrateur : l’assistant rédigera l’agent sans pouvoir l’enregistrer",
    ]);
    expect(await launch({ agents: true })).toEqual([]);
    expect(await launch(null)).toEqual([]);
  });

  it("says nothing about a missing category without a message of its own", async () => {
    const { send, toasts } = mount({ skill: true });
    send.openAssistant("skill", { sujet: "X" });
    await send.launchAssistantForm();
    expect(toasts).toEqual([]);
  });
});
