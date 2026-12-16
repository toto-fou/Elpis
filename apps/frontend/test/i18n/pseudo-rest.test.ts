// SPDX-License-Identifier: MIT
/** apps/frontend/test/i18n/pseudo-rest.test.ts — Agents, routines, skills, secrets and Studio in the en-XA pseudo-language: every visible text, title and label of the main components comes from a catalogue. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h, nextTick, proxyRefs, reactive, ref } from "vue";
import type { InjectionKey } from "vue";

import AgentsPage from "../../src/components/agents/AgentsPage.vue";
import GeneralPanel from "../../src/components/agents/GeneralPanel.vue";
import InstructionsPanel from "../../src/components/agents/InstructionsPanel.vue";
import PermissionsPanel from "../../src/components/agents/PermissionsPanel.vue";
import ToolsPanel from "../../src/components/agents/ToolsPanel.vue";
import RoutineAgenda from "../../src/components/routines/RoutineAgenda.vue";
import RoutineEditor from "../../src/components/routines/RoutineEditor.vue";
import RoutineForm from "../../src/components/routines/RoutineForm.vue";
import RoutineList from "../../src/components/routines/RoutineList.vue";
import RoutineRuns from "../../src/components/routines/RoutineRuns.vue";
import RoutinesPage from "../../src/components/routines/RoutinesPage.vue";
import SecretList from "../../src/components/secrets/SecretList.vue";
import SecretsTable from "../../src/components/secrets/SecretsTable.vue";
import SecretForm from "../../src/components/secrets/SecretForm.vue";
import SkillsTab from "../../src/components/skills/SkillsTab.vue";
import StudioContextMenu from "../../src/components/studio/StudioContextMenu.vue";
import StudioInspector from "../../src/components/studio/StudioInspector.vue";
import StudioPage from "../../src/components/studio/StudioPage.vue";
import { SessionManager } from "../../src/features/auth/session";
import { SETTINGS_DOMAIN_KEY } from "../../src/features/settings/domain";
import type { SettingsDomain } from "../../src/features/settings/domain";
import { buildAgenda } from "../../src/features/routines/agenda";
import { ROUTINES_KEY } from "../../src/features/routines/domain";
import {
  fileBaseName,
  formatDuration,
  formatRelativeTime,
  formatRunTime,
  runDetailText,
  runFiles,
  runIsMarkdown,
  runIsTruncated,
  runPreview,
  statusClass,
  statusLabel,
} from "../../src/features/routines/run-log";
import { cronToText, summarizeSchedule, WEEKDAY_CHIPS } from "../../src/features/routines/schedule";
import { createSecretsManager, provideSecrets } from "../../src/features/secrets/manager";
import { createSkillsApi } from "../../src/features/skills/api";
import { SKILLS_KEY } from "../../src/features/skills/domain";
import type { SkillsDomain } from "../../src/features/skills/domain";
import { createSkills } from "../../src/features/skills/skills";
import { STUDIO_KEY } from "../../src/features/studio/domain";
import { KEY_SHORTCUTS } from "../../src/features/studio/mini-chat";
import { changeLanguage, t } from "../../src/platform/i18n";
import { HttpClient } from "../../src/platform/http/client";
import { demonter, etat, monter } from "../chat/page/montage";
import { json } from "../aides";
import { fauxServeur, json as vaultJson, secret } from "../secrets/helpers";
import { unmarked } from "./pseudo";

beforeEach(async () => {
  await changeLanguage("en-XA");
  vi.stubGlobal("CSS", { supports: (p: string) => p === "-webkit-text-security", escape: (s: string) => s });
});
afterEach(async () => {
  demonter();
  vi.unstubAllGlobals();
  await changeLanguage("fr");
});

const YEAR = String(new Date().getFullYear());
const key = (k: unknown): InjectionKey<object> => k as InjectionKey<object>;
const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await nextTick();
  await new Promise((r) => setTimeout(r, 0));
  await nextTick();
};

describe("pseudo-language, Agents", () => {
  const personal = {
    name: "docs",
    template: false,
    modified: false,
    enabled: true,
    icon: "ph-robot",
    description: "Writes docs",
    max_iters: 12,
    thinking: "on",
    read_only: false,
    tool_categories: ["fs"],
    mcp_server_ids: [],
    _idx: 0,
  };
  const shipped = {
    ...personal,
    name: "explore",
    template: true,
    modified: true,
    description: "Explores",
    _idx: -1,
  };
  const form = {
    name: "docs",
    description: "Writes docs",
    _template: false,
    _idx: 0,
    tool_categories: ["fs"],
    mcp_server_ids: [],
    prompt: "",
    max_iters: "",
    _tplCats: [],
    _tplSummary: "",
    _tplIters: 0,
  };
  const choices = {
    readOnly: { value: false, defaultValue: false, forced: false, isSet: true },
    thinking: { value: "inherit", defaultValue: "inherit", isSet: true },
    sessionWeb: { value: false, allowed: false },
  };
  const rg = (over: Record<string, unknown> = {}) =>
    etat({
      currentView: "agents",
      features: { agents: true },
      settings: { agents_enabled: true },
      agentBank: [shipped, personal],
      agentCustomCount: 1,
      CUSTOM_AGENTS_MAX: 30,
      mcpUserCategories: [{ name: "fs", label: "Files", icon: "ph-folder" }],
      agentMcpChoices: [{ id: 1, name: "wiki" }],
      agentForm: null,
      agentFormChoices: choices,
      agentFormError: "",
      agentFormPromptDiffers: true,
      ...over,
    });
  const data = ["docs", "explore", "Writes docs", "Explores", "Files", "wiki"];

  it("grid, then the detail view of a personal agent", async () => {
    const domain = rg();
    const grid = monter(AgentsPage, [[key(SETTINGS_DOMAIN_KEY), domain]]);
    await nextTick();
    expect(unmarked(grid, data)).toEqual([]);
    domain["agentForm"] = form;
    await nextTick();
    expect(unmarked(grid, data)).toEqual([]);
  });

  it("detail panels", async () => {
    const domain = rg({ agentForm: form });
    for (const panel of [GeneralPanel, ToolsPanel, InstructionsPanel]) {
      const h1 = monter(panel, [[key(SETTINGS_DOMAIN_KEY), domain]]);
      await nextTick();
      expect(unmarked(h1, data)).toEqual([]);
      demonter();
    }
    const perms = monter(PermissionsPanel, [[key(SETTINGS_DOMAIN_KEY), domain]], {
      props: { browser: true },
    });
    await nextTick();
    expect(unmarked(perms, data)).toEqual([]);
  });
});

describe("pseudo-language, routines", () => {
  const now = Date.now() / 1000;
  const run = {
    id: 1,
    routine_id: 3,
    status: "ok",
    trigger: "webhook",
    started_at: now - 120,
    duration_ms: 2500,
    input_tokens: 10,
    output_tokens: 5,
    summary: "Done",
    error: null,
    files: ["out/report.md"],
    tool_limit_reached: 1,
  };
  const routine = {
    id: 3,
    name: "Watch",
    enabled: true,
    cron_expr: "0 9 * * *",
    running_count: 0,
    waiting_count: 0,
    last_run: run,
    model: "",
    thinking_mode: true,
    runs_keep: 5,
    notify_on: "error",
    notify_keep: 3,
    mcp_snapshot: [],
    skills: ["p"],
    task_prompt: "Do it",
    webhook_enabled: true,
    trigger_after_id: 4,
    trigger_after_on: "ok",
  };
  const schedule = {
    freq: "weekly",
    everyMinutes: 30,
    atMinute: 0,
    time: "09:00",
    weekdays: [1],
    dayOfMonth: 1,
    custom: "0 9 * * *",
  };
  const routines = [
    routine,
    { ...routine, id: 4, name: "Other", enabled: false, last_run: null },
    { ...routine, id: 5, name: "Busy", running_count: 1, waiting_count: 0, cron_expr: "0 * * * *" },
    { ...routine, id: 6, name: "Queued", running_count: 0, waiting_count: 1, cron_expr: "" },
  ];
  const domain = (over: Record<string, unknown> = {}) =>
    etat({
      currentView: "routines",
      routineIsEditing: false,
      routineDirty: true,
      routineEditMode: "edit",
      routinesLoading: false,
      routinesError: "",
      routinesBusy: false,
      routines,
      sortedRoutines: routines,
      sortModes: [
        { id: "next", label: "routines:sort.next" },
        { id: "name", label: "routines:sort.name" },
        { id: "state", label: "routines:sort.state" },
      ],
      sortMode: "next",
      slots: 1,
      routinesAllowed: false,
      publicWebhooks: false,
      builtinEngineLabel: "llama.cpp",
      deleteArmed: true,
      agenda: buildAgenda(routines, new Date(), 1),
      waitingSoon: new Map([[3, "09:00"]]),
      nextRunOf: () => new Date(),
      selectedRoutineId: 3,
      routineForm: {
        name: "Watch",
        enabled: true,
        runs_keep: 0,
        notify_on: "all",
        notify_keep: 0,
        trigger_after_id: 4,
        trigger_after_on: "ok",
        connector_id: null,
        model: "",
        system_prompt: "",
        task_prompt: "",
        thinking_mode: false,
        skills: ["p"],
      },
      routineEditTabs: [
        { id: "task", label: "routines:tabs.task", icon: "ph-text-align-left" },
        { id: "schedule", label: "routines:tabs.schedule", icon: "ph-calendar-blank" },
        { id: "tools", label: "routines:tabs.tools", icon: "ph-wrench" },
        { id: "result", label: "routines:tabs.result", icon: "ph-bell" },
        { id: "runs", label: "routines:tabs.runs", icon: "ph-list-bullets" },
      ],
      routineEditTab: "task",
      ROUTINE_KEEP_MAX: 500,
      ROUTINE_NOTIFY_MODES: [{ id: "all", label: "routines:notify.all" }],
      schedule,
      scheduleSummary: summarizeSchedule(schedule as never),
      builtCron: "0 9 * * 1",
      weekdayChips: WEEKDAY_CHIPS,
      isWeekday: () => true,
      webhookEnabled: true,
      webhookSecret: "s3cr3t",
      webhookBusy: false,
      webhookUrl: () => "https://x/api",
      webhookFilterForm: { branch: "", repo: "" },
      webhookEventsInput: "",
      builtinAllowed: { x: true },
      pickerConnectors: [{ id: 1, label: "Server" }],
      routineModelsUnavailable: true,
      routineModelOptions: [{ id: "m", label: "model-a" }],
      mcpUserCategories: [{ name: "fs", label: "Files", icon: "ph-folder" }],
      pinnedServers: [{ id: 2, name: "wiki", type: "http" }],
      isLocalCatOn: () => true,
      isExternalOn: () => true,
      routineSkillsLoadedOk: true,
      noPersonalRoutineSkills: true,
      routineSkillsLoading: false,
      routineSkills: [{ id: "p", name: "p" }],
      routineSkillTree: [
        {
          skill: { id: "p", name: "p", description: "" },
          children: [{ id: "p/c", name: "c", description: "" }],
        },
      ],
      isSkillExpanded: () => true,
      skillLeafLabel: () => "c",
      skillDomainBadge: () => "",
      isRoutineSkillOn: () => true,
      orphanRoutineSkills: ["gone"],
      routineSkillsCount: 1,
      routineRuns: [run],
      routineRunsLoading: false,
      anyRunActive: true,
      activeRunStopping: false,
      expandedRunId: 1,
      runStatusLabel: statusLabel,
      runStatusClass: statusClass,
      fmtRunTime: formatRunTime,
      fmtDuration: formatDuration,
      fmtRelTime: formatRelativeTime,
      runFiles,
      runPreviewText: runPreview,
      runDetailText,
      runIsMarkdown,
      runIsTruncated,
      fileBaseName,
      runStopping: () => false,
      renderMarkdown: (x: string) => x,
      cronReadable: cronToText,
      routineNameById: () => "Other",
      mcpSummary: () => ["Files"],
      ...over,
    });
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat("en", { weekday: "short" }).format(new Date(2026, 11, 14 + i)),
  );
  const data = [
    ...weekdays,
    "Watch",
    "Other",
    "Busy",
    "Queued",
    "Done",
    "p",
    "gone",
    "c",
    "Files",
    "wiki",
    "http",
    "Server",
    "llama.cpp",
    "model-a",
    "out/report.md",
    "report.md",
    "s3cr3t",
    "https://x/api",
    "0 9",
    "Do it",
    "09:00",
    "0 9 * * *",
    "#",
    YEAR,
  ];

  it("page header, agenda, cards and run log", async () => {
    const rt = domain();
    for (const component of [RoutineList, RoutinesPage, RoutineAgenda, RoutineRuns]) {
      const host = monter(component, [[key(ROUTINES_KEY), rt]]);
      await nextTick();
      expect(unmarked(host, data), component.__name).toEqual([]);
      demonter();
    }
  });

  it("editor dialog and form, every section", async () => {
    for (const tab of ["task", "schedule", "tools", "result", "runs"]) {
      const rt = domain({ routineIsEditing: true, routineEditTab: tab });
      const host = monter(RoutineEditor, [[key(ROUTINES_KEY), rt]]);
      await nextTick();
      expect(unmarked(host, data), tab).toEqual([]);
      demonter();
      if (tab === "runs") continue;
      const form = monter(RoutineForm, [[key(ROUTINES_KEY), rt]]);
      await nextTick();
      expect(unmarked(form, data), `${tab} form`).toEqual([]);
      demonter();
    }
  });
});

describe("pseudo-language, skills", () => {
  const base = {
    description: "d",
    tags: ["ci"],
    domain: "",
    path: null,
    body_preview: "# Body",
    origin: "",
    body_length: 0,
    is_folder: true,
    skill_dir: null,
    files: ["run.sh"],
    license: "",
    compatibility: "",
    metadata: {},
    allowed_tools: "",
    parent_id: null,
    depth: 0,
  };
  const skill = (name: string, source: string) => ({ ...base, name, id: name, source });

  it("list, detail and form", async () => {
    const http = new HttpClient(new SessionManager(), (u) => {
      const scope = /scope=(\w+)/.exec(u)?.[1] ?? "";
      const all: Record<string, unknown[]> = {
        global: [skill("shared", "global")],
        learned: [skill("draft", "learned")],
        user: [skill("mine", "user")],
      };
      return Promise.resolve(json({ skills: all[scope] ?? [], count: 0 }));
    });
    const s = createSkills(
      createSkillsApi(http),
      { user: ref({ role: "admin" }) },
      {
        showToast: () => undefined,
        openConfirm: () => Promise.resolve(true),
        announce: () => undefined,
        nextTick: (fn) => fn(),
      },
    );
    await s.loadAllSkills();
    const ks = proxyRefs({
      ...s,
      settingsTab: "skills",
      renderMarkdown: (x: string) => x,
      handleMarkdownClick: () => undefined,
      openAssistant: () => undefined,
    });
    const settings = reactive({ settingsSections: {} as Record<string, string>, settings: {}, features: {} });
    const host = monter(SkillsTab, [
      [key(SKILLS_KEY), ks as unknown as SkillsDomain],
      [key(SETTINGS_DOMAIN_KEY), settings as unknown as SettingsDomain],
    ]);
    const data = ["shared", "draft", "mine", "d", "run.sh", "ci", "# Body", "Skills", "SKILL.md", "/"];
    await settle();
    expect(unmarked(host, data)).toEqual([]);
    settings.settingsSections["skills"] = "perso";
    await settle();
    expect(unmarked(host, data)).toEqual([]);
    await s.viewSkill(skill("mine", "user") as never);
    await settle();
    expect(unmarked(host, data)).toEqual([]);
    s.startCreate();
    await settle();
    expect(unmarked(host, data)).toEqual([]);
  });
});

describe("pseudo-language, secrets", () => {
  const LIST = [
    secret(1, {
      name: "intranet",
      username: "alice",
      scope: {
        origins: ["https://a.lan", "https://b.lan", "https://c.lan", "https://d.lan", "https://e.lan"],
      },
      use_count: 3,
      last_used_at: Date.now() / 1000 - 120,
      version: 2,
    }),
    secret(2, { name: "old", kind: "http-auth", state: "unverified", key_current: false }),
    secret(3, { name: "weather", kind: "token", username: null, scope: {} }),
    secret(5, {
      name: "sandbox-git",
      kind: "git",
      state: "unverified",
      scope: { host: "git.lan" },
      username: null,
    }),
  ];
  const data = [
    "intranet",
    "alice",
    "old",
    "weather",
    "sandbox-git",
    "git.lan",
    "web-login",
    "http-auth",
    "token",
    "git",
    "v2",
    "v1",
    "https://",
    "a.lan",
    "b.lan",
    "c.lan",
    "d.lan",
    "e.lan",
    "—",
    "user=alice",
    "intranet-admin",
    "http://app.lan:8080",
    "a.",
    "b.",
    "c.",
    "d.",
    "e.",
    "example.",
    "admin",
    "lan",
    "/" + YEAR.slice(2),
    "strict",
  ];

  async function store(scope: "compte" | "instance") {
    const { api } = fauxServeur(() => vaultJson({ secrets: LIST }));
    const g = reactive(createSecretsManager({ api, scope }));
    await g.load();
    return g;
  }
  const wrap = (g: ReturnType<typeof reactive>, component: unknown) =>
    defineComponent({
      setup() {
        provideSecrets(g as never);
        return () => h(component as never);
      },
    });

  it("account list, with a panel and the creation form", async () => {
    const g = await store("compte");
    const host = monter(wrap(g, SecretList), []);
    await settle();
    expect(unmarked(host, data)).toEqual([]);
    g.choose(1, "rotation");
    await settle();
    expect(unmarked(host, data)).toEqual([]);
    g.choose(2, "verifier");
    await settle();
    expect(unmarked(host, data)).toEqual([]);
    g.choose(1, "modifier");
    await settle();
    expect(unmarked(host, data)).toEqual([]);
    g.confirming = 3;
    await settle();
    expect(unmarked(host, data)).toEqual([]);
  });

  it("instance table and creation form", async () => {
    const g = await store("instance");
    const host = monter(wrap(g, SecretsTable), []);
    await settle();
    expect(unmarked(host, data)).toEqual([]);
    g.toggleMenu(1);
    await settle();
    expect(unmarked(host, data)).toEqual([]);
    demonter();
    const account = await store("compte");
    account.startCreation();
    const form = monter(
      wrap(account, defineComponent({ render: () => h(SecretForm, { mode: "creation" }) })),
      [],
    );
    await settle();
    expect(unmarked(form, data)).toEqual([]);
  });
});

describe("pseudo-language, Studio", () => {
  const el = { id: "e1", role: "button", label: "OK", auto_id: "okBtn", box: [0, 0, 10, 10] };
  const sd = (over: Record<string, unknown> = {}) =>
    etat({
      currentView: "studio",
      studioExpert: true,
      studioTab: "script",
      studioFrame: { imageUrl: "", boxes: [], imgW: 0, imgH: 0, target: "", ts: 0 },
      studioTargets: [{ name: "vm1", os: "win", default: true }],
      selectedTarget: "vm1",
      studioMonitors: [{ index: 0, label: "Screen 1", width: 1920, height: 1080 }],
      studioMonitor: 0,
      studioElements: [],
      studioTreeRows: [],
      studioLayers: [],
      studioLayersOpen: false,
      studioActionsOpen: true,
      studioSettingsOpen: true,
      studioRaw: false,
      studioPrompt: "",
      studioError: "",
      studioChatMessages: [],
      studioChatInput: "",
      autoScripts: [{ name: "demo", slug: "demo", path: "automations/demo.py" }],
      autoListOpen: true,
      autoOutline: [{ line: 0, kind: "code", text: "s.snapshot()" }],
      autoRun: null,
      autoCode: "",
      autoName: "demo",
      autoWaitSec: 5,
      autoRailWidth: 400,
      autoRecording: false,
      autoIgnored: 2,
      autoDirty: true,
      autoNeedsVision: true,
      autoDlOpen: true,
      autoRunMenuOpen: true,
      autoRunTargets: { vm1: true },
      studioTreeWidth: 300,
      studioTreeOpen: true,
      studioAuditOpen: false,
      autoLineCount: 3,
      studioText: null,
      studioAuditResume: { rows: 0, unnamed: 0 },
      studioAudit: { interactive: 0, unnamed: 0, rows: [] },
      selectedElement: null,
      studioInspectInfo: null,
      studioDrag: null,
      studioDragFrom: null,
      studioTextModal: null,
      studioLayerActive: false,
      studioLayerFiltered: [],
      studioOverlayElements: [],
      studioCtxMenu: null,
      studioReading: false,
      studioCapturing: false,
      studioLive: false,
      studioDepthMax: 0,
      studioChatStreaming: false,
      autoRunSteps: [],
      autoClearArmed: false,
      autoComposeOn: false,
      autoEditorReady: false,
      autoHelpOpen: false,
      autoCursorLine: -1,
      autoAiPrompt: "",
      autoAiBusy: false,
      autoAiLast: "",
      autoSaving: false,
      autoLoading: false,
      autoCurrent: "",
      autoDlBusy: false,
      autoRepairBusy: false,
      studioStageMode: "inspect",
      studioScroll: null,
      elementDisplay: (e: { label?: string }) => e.label ?? "",
      layerLabel: () => "",
      isLayerOn: () => true,
      ...over,
    });
  const data = [
    "vm1",
    "win",
    "Screen 1",
    "demo",
    "automations/demo.py",
    "s.snapshot()",
    "OK",
    "button",
    "okBtn",
    "≤ 1",
    "1.",
    "2.",
    "3.",
    "5",
  ];

  it("context menu, every submenu", async () => {
    const domain = sd({
      studioCtxMenu: { x: 1, y: 2, el, point: null },
      studioCtxSub: "script",
      ctxSubUp: () => false,
      ctxSubPos: () => "left-full",
    });
    const host = monter(StudioContextMenu, [[key(STUDIO_KEY), domain]]);
    for (const sub of ["script", "clics", "ctrl", "saisie", "keys", "souris", "lecture"]) {
      domain["studioCtxSub"] = sub;
      await nextTick();
      expect(unmarked(host, data), sub).toEqual([]);
    }
    expect(KEY_SHORTCUTS.length).toBeGreaterThan(0);
  });

  it("inspector bar", async () => {
    const domain = sd({
      studioStageMode: "inspect",
      studioInspectInfo: { crumbs: [el], el, quality: "uia", target: "auto_id='okBtn'" },
      studioInspectOpen: true,
      studioInspectRows: [{ k: t("studio:inspect.role"), v: "button" }],
      qualityLabel: () => t("studio:quality.uia"),
      qualityClass: () => "",
    });
    const host = monter(StudioInspector, [[key(STUDIO_KEY), domain]]);
    await nextTick();
    expect(unmarked(host, [...data, "auto_id='okBtn'"])).toEqual([]);
  });

  it("page: empty stage, assistant and script tabs", async () => {
    const domain = sd();
    const host = monter(StudioPage, [[key(STUDIO_KEY), domain]]);
    await nextTick();
    expect(unmarked(host, data)).toEqual([]);
    domain["studioExpert"] = false;
    domain["studioTab"] = "assistant";
    await nextTick();
    expect(unmarked(host, data)).toEqual([]);
  });
});
