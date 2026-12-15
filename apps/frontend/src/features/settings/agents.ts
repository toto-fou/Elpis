// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/agents.ts — Agents page: agent rows (bundled templates that can be overridden, personal agents) with their capabilities, inline editor, read-only (administrator default and enforcement), thinking (account choice, else administrator default), form, validations mirroring the server. */
import {
  DEFAUTS_REGLAGES_AGENTS,
  schemaReponseModelesAgents,
  TYPES_AGENTS_REGLABLES,
} from "@elpis/contracts";
import type {
  LectureSeuleAgents,
  ModeReflexionAgent,
  ReflexionAgents,
  TypeAgentReglable,
} from "@elpis/contracts";
import type { Ref } from "vue";

import { failureMessage } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { BUILTIN_AGENTS, RESERVED_AGENT_NAMES } from "../../utils/pure-utils";
import type { Persistence } from "./persistence";
import { cloneValue } from "./types";
import type { PersonalAgent, SettingsContext, AppSettings, VueApi } from "./types";

const NAME_PATTERN = /^[a-z0-9]([a-z0-9_-]{0,30}[a-z0-9])?$/;
export const CUSTOM_AGENTS_MAX = 30;
export const CUSTOM_ITERS_MAX = 200;
const CUSTOM_PROMPT_MAX = 16000;
const DEFAULT_CATEGORIES = ["fs", "shell", "git"];

interface AgentTemplate {
  name: string;
  summary: string;
  prompt: string;
  tool_categories: string[];
  max_iters: number;
}

/** Where the displayed read-only comes from: enforced by the administrator, the account's choice, or the administrator's default. */
type ReadOnlySource = "imposee" | "compte" | "defaut";

/** Where the displayed thinking comes from: the account's choice, or the administrator's default. */
type ThinkingSource = "compte" | "defaut";

/** Thinking choices in the editor, in display order. */
export const THINKING_CHOICES: readonly { value: ModeReflexionAgent; label: TextKey; help: TextKey }[] = [
  {
    value: "inherit",
    label: "settings:agents.thinking.inherit",
    help: "settings:agents.thinking.inherit_help",
  },
  {
    value: "on",
    label: "settings:agents.thinking.on",
    help: "settings:agents.thinking.on_help",
  },
  {
    value: "off",
    label: "settings:agents.thinking.off",
    help: "settings:agents.thinking.off_help",
  },
];

/** Base of a personal agent without category: the `default_on` categories offered, else fs/shell/git (as the server does). */
export function personalAgentBase(
  categories: readonly { name: string; default_on?: boolean }[] | undefined,
): string[] {
  const defaultCategories = (categories ?? []).filter((c) => c.default_on).map((c) => c.name);
  return defaultCategories.length ? defaultCategories : [...DEFAULT_CATEGORIES];
}

/** Effective tool categories of a row: its own, else the base for a personal agent without category or MCP server. */
export function effectiveCategories(row: AgentRow, base: readonly string[]): string[] {
  return row.tool_categories.length || row.mcp_server_ids.length || row.template
    ? row.tool_categories
    : [...base];
}

export interface AgentRow {
  name: string;
  template: boolean;
  icon: string;
  _idx: number;
  modified: boolean;
  enabled: boolean;
  description: string;
  prompt: string;
  tool_categories: string[];
  mcp_server_ids: string[];
  max_iters: number;
  read_only: boolean;
  read_only_forced: boolean;
  read_only_source: ReadOnlySource;
  thinking: ModeReflexionAgent;
  thinking_source: ThinkingSource;
  user_browser_session: boolean;
  _tplPrompt?: string;
  _tplCats?: string[];
  _tplIters?: number;
  _tplSummary?: string;
  _ownDescription?: string;
  _ownIters?: number | string;
}

export interface AgentForm {
  _idx: number;
  _template: boolean;
  name: string;
  description: string;
  prompt: string;
  tool_categories: string[];
  mcp_server_ids: string[];
  max_iters: number | string;
  enabled: boolean;
  /** Account choice; `null`: administrator default. */
  read_only: boolean | null;
  /** Account choice; empty: administrator default. */
  thinking: ModeReflexionAgent | "";
  /** « My web session »: the agent may use the account's signed-in session. */
  user_browser_session: boolean;
  _tplPrompt?: string;
  _tplCats?: string[];
  _tplIters?: number;
  _tplSummary?: string;
}

const PERSONA_TEMPLATE = [
  "# Role",
  "",
  "You are a <profession> specialised in <domain>. <One sentence on what you are",
  "good at and why people trust your work.>",
  "",
  "# Objective",
  "",
  "You are given <one unit of work>. <What done looks like.>",
  "",
  "Your report travels alone. Whoever asked sees none of your tool calls and none of",
  "your reasoning — only what you write at the end.",
  "",
  "# Your tools",
  "",
  "- `<tool>` — <what it is for, and when to reach for it rather than another one>",
  "- `<tool>` — <same>",
  "",
  "# Method",
  "",
  "1. Restate the mission in one line: what must be obtained, and what the report must",
  "   contain to be useful.",
  "2. <Establish the real state before acting on it.>",
  "3. <The main work.>",
  "4. <Verify your own work.>",
  "5. Stop as soon as the mission is answered.",
  "",
  "# Effort",
  "",
  "Apply this rule, do not deliberate over it.",
  "- <simple case>: <n> to <m> calls.",
  "- <normal case>: <n> to <m> calls.",
  "- <hard case>: <n> to <m> calls.",
  "",
  "# Constraints",
  "",
  "- <What this agent NEVER does, in the negative, without exception.>",
  "- An error result is never a success: never continue as though a failed call had",
  "  worked.",
  "- If the mission needs a tool you do not have, stop and say so in the report. Never",
  "  improvise a workaround.",
  "- Every path exactly as the tools take it — relative to your sandbox root.",
  "- No emojis. Write the report in the language of the mission you were given.",
  "",
  "# Report",
  "",
  "End with exactly these headings.",
  "",
  "## Result",
  "<the direct answer to the mission, in a few lines>",
  "",
  "## Detail",
  "<what the caller needs: paths, values, quotes, links, commands and their output>",
  "",
  "## Left open",
  '<what you deliberately did not do, and what must be reviewed. "nothing" otherwise>',
  "",
  "# Examples",
  "",
  "<example>",
  "Mission: <a normal case>",
  "",
  "<the two or three calls you would make, and what they return>",
  "",
  "## Result",
  "<...>",
  "",
  "## Detail",
  "<...>",
  "",
  "## Left open",
  "nothing",
  "</example>",
  "",
  "<example>",
  "Mission: <an awkward case — something unexpected in the way>",
  "",
  "<how you handle it without widening the mission>",
  "",
  "## Result",
  "<...>",
  "",
  "## Detail",
  "<...>",
  "",
  "## Left open",
  "<what you flagged instead of fixing>",
  "</example>",
].join("\n");

/** An override is written only if it carries a difference; the server removes it otherwise. */
function isEmptyOverride(entry: PersonalAgent | null | undefined): boolean {
  return (
    !entry ||
    (!entry.description &&
      !entry.prompt &&
      !(entry.tool_categories ?? []).length &&
      !(entry.mcp_server_ids ?? []).length &&
      !((entry.max_iters ?? 0) > 0) &&
      entry.enabled !== false &&
      typeof entry.read_only !== "boolean" &&
      !entry.thinking &&
      !entry.user_browser_session)
  );
}

/** Key of the administrator's policy: a bundled agent by its name, any other agent under `custom`. */
export function configurableAgentType(name: string, bundled: boolean): TypeAgentReglable {
  const found = TYPES_AGENTS_REGLABLES.find((x) => x === name);
  return bundled && found ? found : "custom";
}

export function createAgents(
  vue: VueApi,
  settings: Ref<AppSettings>,
  ctx: SettingsContext,
  persistence: Persistence,
) {
  const { computed, ref } = vue;
  const { showToast, openConfirm } = ctx;
  const agentTemplates: Ref<AgentTemplate[]> = ref([]);
  const agentForm: Ref<AgentForm | null> = ref(null);
  const agentFormError = ref("");
  let initialFormState = "";
  const agentReadOnlyPolicy: Ref<LectureSeuleAgents> = ref(cloneValue(DEFAUTS_REGLAGES_AGENTS.read_only));
  const agentThinkingPolicy: Ref<ReflexionAgents> = ref(cloneValue(DEFAUTS_REGLAGES_AGENTS.thinking));
  /** False: the administrator forbids the account's web session to any sub-agent. */
  const agentWebSessionAllowed = ref(true);
  let templatesLoaded = false;
  const icons: Record<string, string> = {};
  BUILTIN_AGENTS.forEach((a) => {
    icons[a.name] = a.icon;
  });

  /** Bundled templates (persona, categories, budget); falls back to the built-in list if the API does not answer. */
  async function loadAgentTemplates(force?: boolean): Promise<void> {
    if (templatesLoaded && !force) return;
    const r = await ctx.http.request(
      "/api/settings/agent-templates",
      {},
      { schema: schemaReponseModelesAgents },
    );
    if (r.type === "ok" && r.value.templates.length) {
      const d = r.value;
      agentTemplates.value = d.templates;
      agentReadOnlyPolicy.value = d.read_only_policy;
      agentThinkingPolicy.value = d.thinking_policy;
      agentWebSessionAllowed.value = d.user_browser_session_allowed !== false;
      templatesLoaded = true;
      return;
    }
    const fallback = t("settings:agents.templates_unavailable");
    const message =
      r.type === "ok"
        ? fallback
        : failureMessage(r, fallback, {
            network: t("settings:agents.templates_unavailable_network"),
          });
    if (message !== null) showToast(message, "error");
    if (!agentTemplates.value.length) {
      agentTemplates.value = BUILTIN_AGENTS.map((a) => ({
        name: a.name,
        summary: a.hint || "",
        prompt: "",
        tool_categories: [],
        max_iters: 0,
      }));
    }
  }

  const isTemplate = (name: string): boolean => agentTemplates.value.some((tpl) => tpl.name === name);
  function overrideOf(name: string): { idx: number; entry: PersonalAgent | null } {
    const list = settings.value.custom_agents ?? [];
    const idx = list.findIndex((a) => a && a.name === name);
    return { idx, entry: idx >= 0 ? (list[idx] ?? null) : null };
  }

  /** Enforced by the administrator, else the account's box if set, else the administrator's default for the type. */
  function readOnlyFor(
    type: TypeAgentReglable,
    own: unknown,
  ): Pick<AgentRow, "read_only" | "read_only_forced" | "read_only_source"> {
    const p = agentReadOnlyPolicy.value;
    if (p.forced[type]) return { read_only: true, read_only_forced: true, read_only_source: "imposee" };
    if (typeof own === "boolean")
      return { read_only: own, read_only_forced: false, read_only_source: "compte" };
    return { read_only: p.defaults[type], read_only_forced: false, read_only_source: "defaut" };
  }

  /** Account choice if set, else the administrator's default for the type. */
  function thinkingFor(
    type: TypeAgentReglable,
    own: ModeReflexionAgent | undefined,
  ): Pick<AgentRow, "thinking" | "thinking_source"> {
    if (own) return { thinking: own, thinking_source: "compte" };
    return { thinking: agentThinkingPolicy.value.defaults[type], thinking_source: "defaut" };
  }

  /** Type, effective values and administrator defaults for the form's agent. */
  const agentFormChoices = computed(() => {
    const f = agentForm.value;
    const type = f ? configurableAgentType(f.name.trim().toLowerCase(), f._template) : "custom";
    const defaultReadOnly = agentReadOnlyPolicy.value.defaults[type];
    const forced = agentReadOnlyPolicy.value.forced[type];
    const defaultThinking = agentThinkingPolicy.value.defaults[type];
    return {
      readOnly: {
        defaultValue: defaultReadOnly,
        forced,
        value: forced || (f?.read_only ?? defaultReadOnly),
        isSet: !forced && typeof f?.read_only === "boolean",
      },
      thinking: {
        defaultValue: defaultThinking,
        value: f?.thinking || defaultThinking,
        isSet: !!f?.thinking,
      },
      sessionWeb: {
        allowed: agentWebSessionAllowed.value,
        value: agentWebSessionAllowed.value && !!f?.user_browser_session,
      },
    };
  });

  /** A choice equal to the administrator's default is not written: the account then follows that default. */
  function chooseReadOnly(v: boolean): void {
    const f = agentForm.value;
    if (!f || agentFormChoices.value.readOnly.forced) return;
    f.read_only = v === agentFormChoices.value.readOnly.defaultValue ? null : v;
  }
  function chooseThinking(m: ModeReflexionAgent): void {
    if (agentForm.value)
      agentForm.value.thinking = m === agentFormChoices.value.thinking.defaultValue ? "" : m;
  }
  function chooseWebSession(v: boolean): void {
    if (agentForm.value && agentWebSessionAllowed.value) agentForm.value.user_browser_session = v;
  }
  function revertReadOnlyDefault(): void {
    if (agentForm.value) agentForm.value.read_only = null;
  }
  function revertThinkingDefault(): void {
    if (agentForm.value) agentForm.value.thinking = "";
  }

  /** One list: overridden templates in place, then personal agents, with their effective values. */
  const agentBank = computed<AgentRow[]>(() => {
    const list = settings.value.custom_agents ?? [];
    const rows: AgentRow[] = [];
    agentTemplates.value.forEach((tpl) => {
      const { idx, entry } = overrideOf(tpl.name);
      const o: PersonalAgent = entry ?? { name: tpl.name };
      rows.push({
        name: tpl.name,
        template: true,
        icon: icons[tpl.name] || "ph-robot",
        _idx: idx,
        modified: !!entry,
        enabled: o.enabled !== false,
        description: o.description || tpl.summary || "",
        prompt: o.prompt || tpl.prompt || "",
        tool_categories: (o.tool_categories ?? []).length
          ? (o.tool_categories ?? [])
          : tpl.tool_categories || [],
        mcp_server_ids: o.mcp_server_ids ?? [],
        max_iters: o.max_iters || tpl.max_iters || 0,
        ...readOnlyFor(configurableAgentType(tpl.name, true), o.read_only),
        ...thinkingFor(configurableAgentType(tpl.name, true), o.thinking),
        user_browser_session: o.user_browser_session === true,
        _tplPrompt: tpl.prompt || "",
        _tplCats: tpl.tool_categories || [],
        _tplIters: tpl.max_iters || 0,
        _tplSummary: tpl.summary || "",
        _ownDescription: o.description || "",
        _ownIters: o.max_iters || "",
      });
    });
    list.forEach((a, i) => {
      if (!a || !a.name || isTemplate(a.name)) return;
      rows.push({
        name: a.name,
        template: false,
        icon: "ph-robot",
        _idx: i,
        modified: false,
        enabled: a.enabled !== false,
        description: a.description || "custom agent",
        prompt: a.prompt || "",
        tool_categories: a.tool_categories ?? [],
        mcp_server_ids: a.mcp_server_ids ?? [],
        max_iters: a.max_iters || 0,
        ...readOnlyFor("custom", a.read_only),
        ...thinkingFor("custom", a.thinking),
        user_browser_session: a.user_browser_session === true,
      });
    });
    return rows;
  });
  const agentCustomCount = computed(
    () => (settings.value.custom_agents ?? []).filter((a) => a && a.name && !isTemplate(a.name)).length,
  );

  function startCreateAgent(prefill?: Partial<AgentForm>): void {
    if (agentCustomCount.value >= CUSTOM_AGENTS_MAX) {
      showToast(t("settings:agents.max_reached", { max: CUSTOM_AGENTS_MAX }), "warning");
      return;
    }
    agentFormError.value = "";
    agentForm.value = {
      _idx: -1,
      _template: false,
      name: "",
      description: "",
      prompt: "",
      tool_categories: [],
      mcp_server_ids: [],
      max_iters: "",
      enabled: true,
      read_only: null,
      thinking: "",
      user_browser_session: false,
      ...prefill,
    };
    initialFormState = JSON.stringify(agentForm.value);
  }

  /** Value set by the account in its override (even if the administrator enforces it), else `null`. */
  function ownReadOnly(row: AgentRow): boolean | null {
    const v = row._idx >= 0 ? (settings.value.custom_agents ?? [])[row._idx]?.read_only : undefined;
    return typeof v === "boolean" ? v : null;
  }

  /** A template opens pre-filled with its bundled persona; its name is not typed (a variant is made with « Duplicate »). */
  function startEditAgent(row: AgentRow | null | undefined): void {
    if (!row) return;
    agentFormError.value = "";
    agentForm.value = {
      _idx: row._idx,
      _template: !!row.template,
      name: row.name || "",
      description: row.template ? row._ownDescription || "" : row.description || "",
      prompt: row.prompt || "",
      tool_categories: [...(row.tool_categories || [])],
      mcp_server_ids: [...(row.mcp_server_ids || [])],
      max_iters: row.template ? (row._ownIters ?? "") : row.max_iters > 0 ? row.max_iters : "",
      enabled: row.enabled !== false,
      read_only: ownReadOnly(row),
      thinking: row.thinking_source === "compte" ? row.thinking : "",
      user_browser_session: row.user_browser_session,
      _tplPrompt: row._tplPrompt || "",
      _tplCats: row._tplCats || [],
      _tplIters: row._tplIters || 0,
      _tplSummary: row._tplSummary || "",
    };
    initialFormState = JSON.stringify(agentForm.value);
  }
  function cancelAgentForm(): void {
    agentForm.value = null;
    agentFormError.value = "";
  }
  /** Back or Esc from the sheet: confirmation only if the form changed since it opened. */
  async function leaveAgentForm(): Promise<void> {
    if (!agentForm.value) return;
    if (
      JSON.stringify(agentForm.value) !== initialFormState &&
      !(await openConfirm(
        t("settings:agents.discard.title"),
        t("settings:agents.discard.message"),
        true,
        t("settings:agents.discard.confirm"),
      ))
    )
      return;
    cancelAgentForm();
  }
  function restoreTemplatePrompt(): void {
    if (agentForm.value?._template) agentForm.value.prompt = agentForm.value._tplPrompt ?? "";
  }
  const agentFormPromptDiffers = computed(() => {
    const f = agentForm.value;
    return !!(f && f._template && (f.prompt || "").trim() !== (f._tplPrompt || "").trim());
  });

  /** New personal agent pre-filled with the row's effective values, read-only included if it differs from the personal-agent default. */
  function duplicateAgent(row: AgentRow | null | undefined): void {
    if (!row) return;
    const taken = new Set<string>(
      (settings.value.custom_agents ?? [])
        .map((a) => a?.name)
        .concat(agentTemplates.value.map((tpl) => tpl.name)),
    );
    let name = row.name + "-2";
    let n = 2;
    while (taken.has(name)) {
      n += 1;
      name = row.name + "-" + n;
    }
    const readOnlyPatch: Partial<AgentForm> =
      row.read_only !== agentReadOnlyPolicy.value.defaults.custom ? { read_only: row.read_only } : {};
    const thinkingPatch: Partial<AgentForm> =
      row.thinking !== agentThinkingPolicy.value.defaults.custom ? { thinking: row.thinking } : {};
    startCreateAgent({
      name,
      description: row.description || "",
      prompt: row.prompt || "",
      tool_categories: [...(row.tool_categories || [])],
      mcp_server_ids: [...(row.mcp_server_ids || [])],
      max_iters: row.max_iters > 0 ? row.max_iters : "",
      user_browser_session: row.user_browser_session,
      ...readOnlyPatch,
      ...thinkingPatch,
    });
  }

  const restoreAgents =
    (before: PersonalAgent[]): (() => void) =>
    () => {
      settings.value.custom_agents = before;
    };

  /** A disabled built-in disappears from the `task` tool's roster. */
  async function toggleAgentEnabled(row: AgentRow | null | undefined): Promise<void> {
    if (!row) return;
    const list = settings.value.custom_agents ?? (settings.value.custom_agents = []);
    const before = cloneValue(list);
    const entry = row._idx >= 0 ? list[row._idx] : undefined;
    if (entry) {
      if (row.enabled) entry.enabled = false;
      else delete entry.enabled;
      if (row.template && isEmptyOverride(entry)) list.splice(row._idx, 1);
    } else if (row.template) {
      list.push({ name: row.name, enabled: false });
    } else {
      return;
    }
    await persistence.persistKeys(["custom_agents"], { rollback: restoreAgents(before) });
  }

  /** Clears the override, nothing else: the bundled template never moved. */
  async function resetAgentToTemplate(row: AgentRow | null | undefined): Promise<void> {
    if (!row || !row.template || row._idx < 0) return;
    const ok = await openConfirm(
      t("settings:agents.reset.title"),
      t("settings:agents.reset.message", { name: row.name }),
      false,
      t("settings:agents.reset.confirm"),
    );
    if (!ok) return;
    const list = settings.value.custom_agents ?? [];
    const before = cloneValue(list);
    list.splice(row._idx, 1);
    if (agentForm.value?.name === row.name) cancelAgentForm();
    await persistence.persistKeys(["custom_agents"], { rollback: restoreAgents(before) });
  }

  function insertAgentTemplate(): void {
    if (!agentForm.value || (agentForm.value.prompt || "").trim()) return;
    agentForm.value.prompt = PERSONA_TEMPLATE;
  }
  function toggleAgentCat(name: string): void {
    if (!agentForm.value) return;
    const cats = agentForm.value.tool_categories;
    const i = cats.indexOf(name);
    if (i >= 0) cats.splice(i, 1);
    else cats.push(name);
  }
  function toggleAgentMcp(id: string): void {
    if (!agentForm.value) return;
    const ids = agentForm.value.mcp_server_ids;
    const i = ids.indexOf(id);
    if (i >= 0) ids.splice(i, 1);
    else ids.push(id);
  }

  const sameSets = (a: readonly string[], b: readonly string[]): boolean =>
    JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

  async function saveAgentForm(): Promise<void> {
    const f = agentForm.value;
    if (!f) return;
    const fail = (m: string): void => {
      agentFormError.value = m;
    };
    const name = (f.name || "").trim().toLowerCase();
    const prompt = (f.prompt || "").trim();
    const description = (f.description || "").replace(/\s+/g, " ").trim().slice(0, 200);
    if (!NAME_PATTERN.test(name)) return fail(t("settings:agents.errors.invalid_name"));
    if (RESERVED_AGENT_NAMES.includes(name)) return fail(t("settings:agents.errors.reserved", { name }));
    if (!f._template && isTemplate(name)) return fail(t("settings:agents.errors.template_name", { name }));
    if (!prompt && !f._template) return fail(t("settings:agents.errors.prompt_required"));
    if (prompt.length > CUSTOM_PROMPT_MAX)
      return fail(t("settings:agents.errors.prompt_too_long", { max: CUSTOM_PROMPT_MAX }));
    const list = settings.value.custom_agents ?? (settings.value.custom_agents = []);
    if (list.findIndex((a, i) => a && a.name === name && i !== f._idx) >= 0)
      return fail(t("settings:agents.errors.exists", { name }));
    const cats = [...new Set(f.tool_categories)];
    const mcpIds = [...new Set(f.mcp_server_ids)];
    const iters = parseInt(String(f.max_iters), 10);
    const ownReadOnly = f.read_only;
    const before = cloneValue(list);
    if (f._template) {
      // Template override: only the differences are written.
      const override: PersonalAgent = {
        name,
        description,
        prompt: prompt === (f._tplPrompt || "").trim() ? "" : prompt,
        tool_categories: sameSets(cats, f._tplCats ?? []) ? [] : cats,
        mcp_server_ids: mcpIds,
      };
      if (Number.isFinite(iters) && iters > 0 && iters !== f._tplIters)
        override.max_iters = Math.min(iters, CUSTOM_ITERS_MAX);
      if (f.enabled === false) override.enabled = false;
      if (typeof ownReadOnly === "boolean") override.read_only = ownReadOnly;
      if (f.thinking) override.thinking = f.thinking;
      if (f.user_browser_session) override.user_browser_session = true;
      if (isEmptyOverride(override)) {
        if (f._idx >= 0) list.splice(f._idx, 1);
      } else if (f._idx >= 0) list.splice(f._idx, 1, override);
      else list.push(override);
    } else {
      const entry: PersonalAgent = {
        name,
        description,
        prompt,
        tool_categories: !cats.length && !mcpIds.length ? [...DEFAULT_CATEGORIES] : cats,
        mcp_server_ids: mcpIds,
      };
      if (Number.isFinite(iters) && iters > 0) entry.max_iters = Math.min(iters, CUSTOM_ITERS_MAX);
      if (f.enabled === false) entry.enabled = false;
      if (typeof ownReadOnly === "boolean") entry.read_only = ownReadOnly;
      if (f.thinking) entry.thinking = f.thinking;
      if (f.user_browser_session) entry.user_browser_session = true;
      if (f._idx >= 0) list.splice(f._idx, 1, entry);
      else list.push(entry);
    }
    if (!(await persistence.persistKeys(["custom_agents"], { rollback: restoreAgents(before) }))) return;
    agentForm.value = null;
    agentFormError.value = "";
  }

  async function deleteCustomAgent(row: AgentRow | number): Promise<void> {
    const idx = typeof row === "object" ? row._idx : row;
    const a = (settings.value.custom_agents ?? [])[idx];
    if (!a || (typeof row === "object" && row.template)) return;
    const ok = await openConfirm(
      t("settings:agents.delete_title"),
      a.name || "",
      true,
      t("common:actions.delete"),
    );
    if (!ok) return;
    const before = cloneValue(settings.value.custom_agents ?? []);
    (settings.value.custom_agents ?? []).splice(idx, 1);
    if (agentForm.value && agentForm.value._idx === idx) cancelAgentForm();
    else if (agentForm.value && agentForm.value._idx > idx) agentForm.value._idx -= 1;
    await persistence.persistKeys(["custom_agents"], { rollback: restoreAgents(before) });
  }

  return {
    agentForm,
    agentFormError,
    agentTemplates,
    agentReadOnlyPolicy,
    agentThinkingPolicy,
    agentFormChoices,
    chooseReadOnly,
    chooseThinking,
    chooseWebSession,
    revertReadOnlyDefault,
    revertThinkingDefault,
    loadAgentTemplates,
    agentBank,
    agentCustomCount,
    startCreateAgent,
    startEditAgent,
    cancelAgentForm,
    leaveAgentForm,
    restoreTemplatePrompt,
    agentFormPromptDiffers,
    duplicateAgent,
    toggleAgentEnabled,
    resetAgentToTemplate,
    insertAgentTemplate,
    toggleAgentCat,
    toggleAgentMcp,
    saveAgentForm,
    deleteCustomAgent,
    CUSTOM_ITERS_MAX,
    CUSTOM_AGENTS_MAX,
  };
}
