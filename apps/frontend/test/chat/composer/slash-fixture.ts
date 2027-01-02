// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/composer/slash-fixture.ts — the "/" menu on a real text area, over a chat whose every action is a spy. */
import type { ApprovalChatMode, ResumeJob } from "@elpis/contracts";
import { nextTick, ref, shallowReactive } from "vue";
import { vi } from "vitest";

import type { Prompt, Skill } from "../../../src/features/chat/composer/catalogue";
import { createSlashMenu } from "../../../src/features/chat/composer/slash";
import type { SlashContext, SlashRow } from "../../../src/features/chat/composer/slash-commands";
import type { ToolChoice } from "../../../src/features/chat/core/chat-tools";
import { secret } from "../../secrets/helpers";
import { job } from "../jobs/jobs-tools";

export const SKILLS: Skill[] = [
  { name: "code-review", description: "Relit un changement", domain: "dev", tags: ["qualité"] },
  { name: "redaction", description: "Écrit un texte clair", domain: "écriture" },
];

export const PROMPTS: Prompt[] = [
  { id: "1", title: "Compte rendu", content: "Rédige le compte rendu de la réunion.", shared: false },
  { id: "s2", title: "", content: "Traduis en anglais", shared: true },
];

export const TEMPLATES = [
  { name: "reunion", title: "Résumé de réunion", content: "Résume {{texte}}" },
  { name: "mail", content: "Écris un mail à {{nom}}" },
];

export const SECRETS = [
  secret(1, { name: "intranet-admin" }),
  secret(2, { name: "proxy", kind: "http-auth", scope: { origins: ["https://proxy.lan"] } }),
];

const flush = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await nextTick();
};

/** Mounts the menu; `over` replaces what the test is about. */
export function mountSlash(over: Partial<SlashContext> = {}) {
  const el = document.createElement("textarea");
  document.body.append(el);
  const inputMessage = ref("");
  const showMentionDropdown = ref(false);
  const toasts: [string, string?][] = [];
  const sent: string[] = [];
  const context = shallowReactive({
    currentChatId: "c1",
    messages: [{}],
    isStreaming: false,
    planMode: false,
    approvalsOn: false,
    chatApprovalMode: "standard" as ApprovalChatMode,
    chatApprovalModeDefault: "standard" as ApprovalChatMode,
    settings: {},
    catalogueSkills: SKILLS,
    cataloguePrompts: PROMPTS,
    templatesAll: TEMPLATES,
    pinnedSkills: [] as Skill[],
    secretsMenu: SECRETS,
    secretsAttaches: [],
    jobsChat: [] as ResumeJob[],
    jobsAll: [] as ResumeJob[] | null,
    user: null,
    agents: null,
    sandbox: null,
    routines: null,
    selectedModel: "qwen4",
    selectedConnector: "",
    selectedEngineMeta: null,
    builtinAllowed: true,
    builtinLoading: false,
    builtinEngine: null,
    llmHealth: null,
    availableModels: ["muse-1.5", "qwen4"],
    modelsLoading: false,
    modelsError: "",
    isLoadingModel: "",
    modelLoadingId: "",
    effectiveParamsLoading: false,
    askUserPanel: null,
    pickerConnectors: [],
    pickerConnState: {},
    pickerConnModels: {},
    pickerConnFree: {},
    pickerConnLoading: {},
    visionModels: [],
    effectiveParamsData: null,
    reasoningEffortValues: [],
    samplingOverride: {},
    isModelFailed: () => false,
    isModelLoaded: (id: string) => id === "qwen4",
    isConnModelLoaded: () => false,
    isBetaAvailable: () => true,
    toolChoices: (): ToolChoice[] => [],
    setPlanMode: vi.fn((on: boolean) => {
      context.planMode = on;
      return Promise.resolve(true);
    }),
    setApprovalMode: vi.fn((mode: ApprovalChatMode) => {
      context.chatApprovalMode = mode;
      return Promise.resolve(true);
    }),
    toggleSkill: vi.fn((s: Skill) => {
      context.pinnedSkills = context.pinnedSkills.some((x) => x.name === s.name)
        ? context.pinnedSkills.filter((x) => x.name !== s.name)
        : [...context.pinnedSkills, s];
    }),
    toggleSecret: vi.fn((s: (typeof SECRETS)[number]) => {
      context.secretsAttaches = context.secretsAttaches.some((x) => x.id === s.id)
        ? context.secretsAttaches.filter((x) => x.id !== s.id)
        : [...context.secretsAttaches, s];
    }),
    sendMessage: vi.fn(() => void sent.push(inputMessage.value)),
    ...Object.fromEntries(
      [
        "preloadCatalogue",
        "openTemplate",
        "newTemplate",
        "manualCompress",
        "startNewChat",
        "openSecretsMenu",
        "detachSecrets",
        "exportChatAs",
        "pickLocalModel",
        "pickConnectorModel",
        "pickReasoningEffort",
        "loadModels",
        "loadMcpUserCategories",
        "jobsRefresh",
        "jobsStop",
        "jobsStopChat",
        "openAssistant",
        "openSettingsTab",
        "goToAdmin",
        "openHelp",
      ].map((name) => [name, vi.fn()]),
    ),
    ...over,
  }) as unknown as { -readonly [K in keyof SlashContext]: SlashContext[K] };
  const menu = createSlashMenu(
    { inputRef: ref(el), inputMessage, showMentionDropdown },
    { showToast: (...toast) => toasts.push(toast), slash: () => context },
  );

  /** What the keyboard leaves in the text area; `|` stands for the caret. */
  function type(text: string): void {
    const caret = text.indexOf("|");
    inputMessage.value = el.value = text.replace("|", "");
    el.setSelectionRange(...((caret < 0 ? [text.length, text.length] : [caret, caret]) as [number, number]));
    menu.onInput();
  }
  /** Presses each key in turn; the last one tells if the menu took it. */
  async function press(...keys: (string | KeyboardEventInit)[]): Promise<boolean> {
    let taken = false;
    for (const key of keys) {
      const init = typeof key === "string" ? { key } : key;
      taken = menu.slashKeydown(new KeyboardEvent("keydown", { cancelable: true, ...init }));
      await flush();
    }
    return taken;
  }
  const label = (row: SlashRow | undefined): string | undefined =>
    row?.command ? `/${row.command.name}` : row?.title;
  return {
    menu,
    context,
    el,
    inputMessage,
    showMentionDropdown,
    toasts,
    sent,
    type,
    press,
    flush,
    /** Rows shown, a command by its name; `null` when the menu is closed. */
    rows: () => menu.slashView.value?.rows.map(label) ?? null,
    row: (name: string) => menu.slashView.value?.rows.find((r) => label(r) === name),
    active: () => label(menu.slashView.value?.rows[menu.slashView.value.index]),
  };
}

export { job };
