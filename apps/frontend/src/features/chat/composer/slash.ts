// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/composer/slash.ts — composer "/" menu: command registry, skills, prompts, keyboard, send-time resolution. */
import type * as Vue from "vue";
import type { ComputedRef, Ref } from "vue";
import { z } from "zod";

import { compareText } from "../../../platform/format";
import type { HttpClient } from "../../../platform/http/client";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";

import { LEGACY_TABS } from "../../settings/rail.ts";
import type { JobsSlash } from "../jobs/jobs.ts";
import { serverList } from "./server-list.ts";
import type { CommandResult, ChatTemplates } from "./templates.ts";
import { log } from "../../../platform/log";

interface EnvSlash {
  chatId?: string | null;
  isStreaming?: boolean;
  planMode?: boolean;
  imageAvailable?: boolean;
  [key: string]: unknown;
}

export interface ArgumentValue {
  value: string;
  label: string;
  last?: boolean;
  /** Row icon (Phosphor class) shown instead of the chevron. */
  iconClass?: string;
  /** Argument expected after the value, written in parentheses: `(name)`. */
  index?: string;
}

interface SpecArgument {
  name: string;
  label: string;
  readonly values: readonly ArgumentValue[];
  /** Keeps the declared order (default value first) instead of sorting by name. */
  readonly orderGiven?: boolean;
  /** Values depending on the words already typed (take precedence over `values`). */
  readonly valuesFor?: (before: readonly string[]) => readonly ArgumentValue[];
  /** Header title of the values menu (default: the catalogue values header). */
  readonly title?: (before: readonly string[]) => string;
  /** The argument takes the rest of the line (a multi-word name): the choice replaces it all. */
  readonly free?: boolean;
}

interface CommandSlash {
  name: string;
  label: string;
  icon: string;
  desc: string;
  mode?: "skills" | "prompts";
  args?: readonly SpecArgument[];
  /** Arguments applied when the validated command is typed in full, without argument. */
  bareArgs?: readonly string[];
  /** Typed words are enough to run the command (otherwise: as many as there are arguments). */
  complete?: (words: readonly string[]) => boolean;
  when?: (env: EnvSlash) => boolean;
  whenLabel?: string;
  hidden?: (env: EnvSlash) => boolean;
  run?: (args: readonly string[], raw: string) => Promise<CommandResult | null | undefined>;
}

export interface Skill {
  name: string;
  description?: string;
  domain?: string;
  tags?: readonly string[];
}

interface PromptSlash {
  id: string | number;
  title: string;
  content: string;
  shared: boolean;
  from?: string;
}

interface SlashInput {
  head: boolean;
  name: string;
  raw: string;
  words: string[];
  hasSpace: boolean;
  trailing: boolean;
  start: number;
  end: number;
}

type Level = "commands" | "values" | "skills" | "prompts";
type Row = CommandSlash | ArgumentValue | Skill | PromptSlash;

interface RefsSlash {
  inputRef: Ref<HTMLTextAreaElement | null>;
  inputMessage: Ref<string>;
  showMentionDropdown?: Ref<boolean>;
  templates?: ChatTemplates | null;
}

/** ResolvedCommand `/secret`: secrets attached to the chat, sub-commands and menu names (features/secrets/chat.ts). */
export interface SecretSlash {
  available(): boolean;
  values(before: readonly string[]): readonly ArgumentValue[];
  refresh(): void;
  launch(raw: string): Promise<CommandResult>;
}

/** ResolvedCommand `/agents`: Agents page; account sub-agents on or off. */
export interface AgentsSlash {
  available(): boolean;
  active(): boolean;
  open(): unknown;
  toggle(on: boolean): Promise<unknown>;
}

export interface SlashContext {
  readonly http: HttpClient;
  showToast(message: string, type?: string): void;
  readonly autoResize?: (() => void) | undefined;
  readonly env?: EnvSlash;
  manualCompress?: () => unknown;
  openSettingsTab?: (tab: string | null) => unknown;
  openHelp?: () => unknown;
  setPlanMode?: (on: boolean) => unknown;
  imageSlash?: (raw: string) => Promise<CommandResult> | CommandResult;
  openAssistant?: (id: string, pre?: Record<string, string>) => unknown;
  jobs?: JobsSlash;
  secrets?: SecretSlash | null;
  agents?: AgentsSlash | null;
}

export interface ResolvedCommand {
  cmd: CommandSlash;
  raw: string;
  args: string[];
}

export type SlashVueApi = Pick<typeof Vue, "ref" | "computed" | "nextTick">;

export interface SlashMenuApi {
  showSlash: ComputedRef<boolean>;
  slashLevel: ComputedRef<Level>;
  slashList: ComputedRef<readonly Row[]>;
  slashIdx: Ref<number>;
  slashRaw: Ref<SlashInput | null>;
  pinnedSkills: Ref<Skill[]>;
  /** Skills and prompts of the account, shared with the "+" menu (`null` before the first read). */
  catalogueSkills: Ref<Skill[] | null>;
  cataloguePrompts: Ref<PromptSlash[] | null>;
  /** Reads skills, prompts and templates if older than 30 s, or always with `reload` (opening the "+" menu). */
  preloadCatalogue(reload?: boolean): void;
  selectSlash(item: Row | null | undefined): Promise<void>;
  selectValue(v: ArgumentValue | null | undefined): Promise<void>;
  selectSkill(skill: Skill | null | undefined): void;
  selectPrompt(p: PromptSlash | null | undefined): void;
  removePinnedSkill(name: string): void;
  slashDismiss(): void;
  slashSetIdx(i: number): void;
  resetSlash(): void;
  slashKeydown(e: KeyboardEvent): boolean;
  onInput(): void;
  slashResolve(text: string): ResolvedCommand | null;
  slashRun(hit: ResolvedCommand | null | undefined): Promise<void>;
  slashCmdOk(cmd: CommandSlash | null | undefined): boolean;
  slashRowKey(item: Row | null | undefined, i: number): string;
  promptPreview(p: PromptSlash | null | undefined): string;
  slashRowTitle(item: Row | null | undefined): string;
  slashHeaderIcon: ComputedRef<string>;
  slashHeaderLabel: ComputedRef<string>;
  /** ResolvedCommand written in the header: `/secret attach` when the menu lists a sub-command's values. */
  slashHeaderCmd: ComputedRef<string>;
}

/** A choice row whose label is read, and translated, when the menu renders. */
const choice = (value: string, key: TextKey, extra: Partial<ArgumentValue> = {}): ArgumentValue => ({
  value,
  ...extra,
  get label() {
    return t(key);
  },
});

/** Real tabs of the Settings modal (ids expected by settingsTab). */
const SETTINGS_TABS: readonly ArgumentValue[] = [
  choice("profile", "chat:composer.slash.tab.profile"),
  choice("chat", "chat:composer.slash.tab.chat"),
  choice("ai_models", "chat:composer.slash.tab.ai_models"),
  choice("appearance", "chat:composer.slash.tab.appearance"),
  choice("features", "chat:composer.slash.tab.features"),
  choice("usage", "chat:composer.slash.tab.usage"),
  choice("memory", "chat:composer.slash.tab.memory"),
  choice("agents", "chat:composer.slash.tab.agents"),
  choice("prompts", "chat:composer.slash.tab.prompts"),
  choice("skills", "chat:composer.slash.tab.skills"),
  choice("archives", "chat:composer.slash.tab.archives"),
  choice("sandbox", "chat:composer.slash.tab.sandbox"),
  choice("secrets", "chat:composer.slash.tab.secrets"),
  choice("secrets:git", "chat:composer.slash.tab.git"),
  choice("secrets:jetons", "chat:composer.slash.tab.tokens"),
];

// Literal tables: an icon class built on the fly would be missing from the generated stylesheet.
const HEADER_ICON: Readonly<Record<Level, string>> = {
  commands: "ph-terminal",
  values: "ph-caret-right",
  prompts: "ph-bookmark-simple",
  skills: "ph-graduation-cap",
};
const HEADER_LABEL: Readonly<Record<Level, TextKey>> = {
  commands: "chat:composer.slash.header.commands",
  values: "chat:composer.slash.header.values",
  prompts: "chat:composer.slash.header.prompts",
  skills: "chat:composer.slash.header.skills",
};

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object";

/** Two groups: prefix matches first, substring matches after, each alphabetical. */
function groupMatches<T>(src: readonly T[], query: string, textOf: (x: T) => string): T[] {
  const byName = (a: T, b: T): number => compareText(textOf(a), textOf(b));
  const prefix = src.filter((x) => textOf(x).toLowerCase().startsWith(query));
  const inside = query
    ? src.filter((x) => !textOf(x).toLowerCase().startsWith(query) && textOf(x).toLowerCase().includes(query))
    : [];
  return [...prefix.sort(byName), ...inside.sort(byName)];
}

/** Same contract as the former `setupChatSlash(vue, refs, ctx)` in chat/_slash.js. */
export function createSlashMenu(vue: SlashVueApi, refs: RefsSlash, ctx: SlashContext): SlashMenuApi {
  const { ref, computed, nextTick } = vue;
  const { inputRef, inputMessage, showMentionDropdown } = refs;
  const templates = refs.templates || null;
  const { http, showToast } = ctx;
  const env = (): EnvSlash => ctx.env || {};

  // Pushed by the input event: it depends on `selectionStart`, which is not reactive.
  const slashRaw = ref<SlashInput | null>(null);
  const slashDismissed = ref(false);
  const slashIdx = ref(0);
  // Sub-level chosen explicitly (/skills, /prompt): a lone "/" keystroke is ambiguous.
  const slashSub = ref<"skills" | "prompts" | null>(null);
  const pinnedSkills = ref<Skill[]>([]);

  async function readJson(url: string): Promise<Record<string, unknown> | null> {
    const res = await http.request(url, {}, { schema: z.unknown() });
    return res.type === "ok" && isObject(res.value) ? res.value : null;
  }

  // One list of skills and prompts for the "/" menu and the "+" menu.
  const skills = serverList<Skill>(
    "skills:changed",
    async () => {
      const data = await readJson("/api/skills");
      return data ? (Array.isArray(data.skills) ? (data.skills as Skill[]) : []) : null;
    },
    () => showToast(t("chat:composer.slash.load_failed_skills"), "error"),
    http.session,
  );
  // Personal prompts and prompts shared with us: two routes read together, one list.
  const prompts = serverList<PromptSlash>(
    "prompts:changed",
    async () => {
      const results = await Promise.all(
        ["/api/prompts", "/api/prompts/shared"].map((u) =>
          readJson(u).catch((err: unknown) => {
            log.warn("[chat] prompts request failed", err);
            return null;
          }),
        ),
      );
      if (results.every((d) => d === null)) return null;
      return results.flatMap((data, shared) =>
        (data && Array.isArray(data.items) ? data.items : [])
          .filter((p): p is Record<string, unknown> => isObject(p) && !!p.content)
          .map((p) => ({
            id: shared ? "s" + String(p.id) : (p.id as string),
            title: String(p.title || ""),
            content: String(p.content),
            shared: !!shared,
            ...(shared ? { from: String(p.from_username || "") } : {}),
          })),
      );
    },
    () => showToast(t("chat:composer.slash.load_failed_prompts"), "error"),
    http.session,
  );

  function preloadCatalogue(reload?: boolean): void {
    void skills.load(reload);
    void prompts.load(reload);
    void templates?.loadTemplates(reload);
  }

  const SLASH_CORE: readonly CommandSlash[] = [
    {
      name: "skills",
      get label() {
        return t("chat:composer.slash.skills.label");
      },
      icon: "ph-graduation-cap",
      get desc() {
        return t("chat:composer.slash.skills.desc");
      },
      mode: "skills",
    },
    {
      name: "routine",
      get label() {
        return t("chat:composer.slash.routine.label");
      },
      icon: "ph-clock-countdown",
      get desc() {
        return t("chat:composer.slash.routine.desc");
      },
      when: (e) => !e.isStreaming,
      get whenLabel() {
        return t("chat:composer.slash.not_generating");
      },
      run: async (_a, raw) => {
        if (!ctx.openAssistant) return { ok: false, msg: t("chat:composer.slash.routine.unavailable") };
        ctx.openAssistant("routine", { objectif: raw.trim() });
        return { ok: true, silent: true };
      },
    },
    {
      name: "prompt",
      get label() {
        return t("chat:composer.slash.prompt.label");
      },
      icon: "ph-bookmark-simple",
      get desc() {
        return t("chat:composer.slash.prompt.desc");
      },
      mode: "prompts",
    },
    {
      name: "template",
      get label() {
        return t("chat:composer.slash.template.label");
      },
      icon: "ph-brackets-curly",
      get desc() {
        return t("chat:composer.slash.template.desc");
      },
      args: [
        {
          name: "nom",
          get label() {
            return t("chat:composer.slash.template.arg");
          },
          get values(): ArgumentValue[] {
            const list = templates?.templatesAll.value ?? [];
            return list
              .map((tpl): ArgumentValue => ({ value: tpl.name, label: tpl.title || tpl.name }))
              .concat([choice("+", "chat:composer.slash.template.new", { last: true })]);
          },
        },
      ],
      when: () => !!templates,
      get whenLabel() {
        return t("chat:composer.slash.unavailable");
      },
      run: async (a) => (templates ? templates.runTemplateByName(a[0] || "") : null),
    },
    {
      name: "plan",
      get label() {
        return t("chat:composer.slash.plan.label");
      },
      icon: "ph-binoculars",
      get desc() {
        return t("chat:composer.slash.plan.desc");
      },
      // Immediate toggle; blocked while generating (the current turn already has its tools).
      when: (e) => !e.isStreaming,
      get whenLabel() {
        return t("chat:composer.slash.not_generating");
      },
      run: async (a) => {
        const before = !!env().planMode;
        const on = a[0] === "on" ? true : a[0] === "off" ? false : !before;
        if (on === before)
          return {
            ok: true,
            info: true,
            msg: on ? t("chat:composer.slash.plan.already_on") : t("chat:composer.slash.plan.already_off"),
          };
        const ok = await ctx.setPlanMode?.(on);
        if (!ok) return { ok: false, msg: t("chat:composer.slash.plan.toggle_failed") };
        if (on && !env().chatId) return { ok: true, msg: t("chat:composer.slash.plan.armed") };
        return {
          ok: true,
          msg: on ? t("chat:composer.slash.plan.on") : t("chat:composer.slash.plan.off"),
        };
      },
    },
    {
      name: "image",
      get label() {
        return t("chat:composer.slash.image.label");
      },
      icon: "ph-image",
      get desc() {
        return t("chat:composer.slash.image.desc");
      },
      hidden: (e) => !e.imageAvailable,
      when: (e) => !e.isStreaming,
      get whenLabel() {
        return t("chat:composer.slash.not_generating");
      },
      run: async (_a, raw) =>
        ctx.imageSlash ? ctx.imageSlash(raw) : { ok: false, msg: t("chat:composer.slash.image.unavailable") },
    },
    {
      name: "secret",
      get label() {
        return t("chat:composer.slash.secret.label");
      },
      icon: "ph-key",
      get desc() {
        return t("chat:composer.slash.secret.desc");
      },
      args: [
        {
          name: "action",
          get label() {
            return t("chat:composer.slash.secret.arg_action");
          },
          orderGiven: true,
          title: () => t("chat:composer.slash.secret.title"),
          get values(): ArgumentValue[] {
            return [...(ctx.secrets?.values([]) ?? [])];
          },
        },
        {
          name: "name",
          get label() {
            return t("chat:composer.slash.secret.arg_name");
          },
          values: [],
          orderGiven: true,
          title: (before) =>
            before[0] === "detach"
              ? t("chat:composer.slash.secret.attached")
              : t("chat:composer.slash.secret.to_attach"),
          valuesFor: (before) => [...(ctx.secrets?.values(before) ?? [])],
        },
      ],
      // "/secret" alone lists; attach and detach wait for a name (or --all).
      bareArgs: [],
      complete: (words) => (words[0] === "attach" || words[0] === "detach") && words.length >= 2,
      hidden: () => !ctx.secrets || !ctx.secrets.available(),
      run: async (_a, raw) =>
        ctx.secrets
          ? ctx.secrets.launch(raw)
          : { ok: false, msg: t("chat:composer.slash.secret.unavailable") },
    },
    {
      name: "agents",
      get label() {
        return t("chat:composer.slash.agents.label");
      },
      icon: "ph-robot",
      get desc() {
        return t("chat:composer.slash.agents.desc");
      },
      args: [
        {
          name: "action",
          get label() {
            return t("chat:composer.slash.agents.arg_action");
          },
          orderGiven: true,
          title: () =>
            ctx.agents?.active()
              ? t("chat:composer.slash.agents.title_on")
              : t("chat:composer.slash.agents.title_off"),
          values: [
            choice("on", "chat:composer.slash.agents.on"),
            choice("off", "chat:composer.slash.agents.off"),
            choice("open", "chat:composer.slash.agents.open"),
          ],
        },
      ],
      bareArgs: ["open"],
      complete: (words) => words[0] === "on" || words[0] === "off" || words[0] === "open",
      hidden: () => !ctx.agents || !ctx.agents.available(),
      run: async (a) => {
        const agents = ctx.agents;
        if (!agents) return { ok: false, msg: t("chat:composer.slash.agents.unavailable") };
        const [verb] = a;
        if (!verb || verb === "open") {
          await agents.open();
          return { ok: true, silent: true };
        }
        if (verb === "on" || verb === "off") {
          await agents.toggle(verb === "on");
          return { ok: true, silent: true };
        }
        return { ok: false, msg: t("chat:composer.slash.agents.usage") };
      },
    },
    {
      name: "jobs",
      get label() {
        return t("chat:composer.slash.jobs.label");
      },
      icon: "ph-timer",
      get desc() {
        return t("chat:composer.slash.jobs.desc");
      },
      args: [
        {
          name: "action",
          get label() {
            return t("chat:composer.slash.jobs.arg_action");
          },
          orderGiven: true,
          values: [
            choice("list", "chat:composer.slash.jobs.list"),
            choice("all", "chat:composer.slash.jobs.all"),
            choice("stop", "chat:composer.slash.jobs.stop"),
          ],
        },
        {
          // Keep: "tâche" is an argument name the model may use.
          name: "tâche",
          get label() {
            return t("chat:composer.slash.jobs.arg_task");
          },
          values: [],
          valuesFor: (before) =>
            before[0] === "stop"
              ? [
                  choice("all", "chat:composer.slash.jobs.stop_all"),
                  ...(ctx.jobs?.ids() ?? []).map((v): ArgumentValue => ({ ...v })),
                ]
              : [],
        },
      ],
      bareArgs: ["list"],
      complete: (words) =>
        words[0] === "list" || words[0] === "all" || (words[0] === "stop" && words.length >= 2),
      when: () => !!ctx.jobs,
      get whenLabel() {
        return t("chat:composer.slash.unavailable");
      },
      run: async (a) => {
        const jobs = ctx.jobs;
        if (!jobs) return { ok: false, msg: t("chat:composer.slash.jobs.unavailable") };
        const [verb, target] = a;
        if (!verb || verb === "list") return jobs.list("chat");
        if (verb === "all") return jobs.list("all");
        if (verb === "stop" && target) {
          if (target !== "all" && !/^j-[0-9a-f]{8}$/.test(target))
            return { ok: false, msg: t("chat:composer.slash.jobs.invalid_id", { id: target }) };
          return jobs.stop(target);
        }
        return { ok: false, msg: t("chat:composer.slash.jobs.usage") };
      },
    },
    {
      name: "compact",
      get label() {
        return t("chat:composer.slash.compact.label");
      },
      icon: "ph-arrows-in-simple",
      get desc() {
        return t("chat:composer.slash.compact.desc");
      },
      when: (e) => !!e.chatId && !e.isStreaming,
      get whenLabel() {
        return t("chat:composer.slash.compact.unavailable");
      },
      // Compaction has its own progress, then its notice: no extra toast.
      run: async () => {
        await ctx.manualCompress?.();
        return { ok: true, silent: true };
      },
    },
    {
      name: "settings",
      get label() {
        return t("chat:composer.slash.settings.label");
      },
      icon: "ph-gear",
      get desc() {
        return t("chat:composer.slash.settings.desc");
      },
      args: [
        {
          name: "onglet",
          get label() {
            return t("chat:composer.slash.settings.arg");
          },
          values: SETTINGS_TABS,
        },
      ],
      run: async (a) => {
        const tab = a[0] ? SETTINGS_TABS.find((opt) => opt.value === a[0]) || null : null;
        const legacy = a[0] !== undefined && Object.hasOwn(LEGACY_TABS, a[0]) ? a[0] : null;
        if (a[0] && !tab && !legacy)
          return { ok: false, msg: t("chat:composer.slash.settings.unknown_tab", { tab: a[0] }) };
        await ctx.openSettingsTab?.(tab ? tab.value : legacy);
        return { ok: true, silent: true };
      },
    },
    {
      name: "memory",
      get label() {
        return t("chat:composer.slash.memory.label");
      },
      icon: "ph-brain",
      get desc() {
        return t("chat:composer.slash.memory.desc");
      },
      run: async () => {
        await ctx.openSettingsTab?.("memory");
        return { ok: true, silent: true };
      },
    },
    {
      name: "usage",
      get label() {
        return t("chat:composer.slash.usage.label");
      },
      icon: "ph-chart-bar",
      get desc() {
        return t("chat:composer.slash.usage.desc");
      },
      run: async () => {
        await ctx.openSettingsTab?.("usage");
        return { ok: true, silent: true };
      },
    },
    {
      name: "help",
      get label() {
        return t("chat:composer.slash.help.label");
      },
      icon: "ph-question",
      get desc() {
        return t("chat:composer.slash.help.desc");
      },
      run: async () => {
        await ctx.openHelp?.();
        return { ok: true, silent: true };
      },
    },
  ];

  function isHidden(cmd: CommandSlash): boolean {
    if (typeof cmd.hidden !== "function") return false;
    try {
      return !!cmd.hidden(env());
    } catch (err) {
      log.warn("[chat] slash command hidden() failed", err);
      return false;
    }
  }

  function findCommand(name: unknown): CommandSlash | null {
    const n = String(name || "").toLowerCase();
    return SLASH_CORE.find((c) => c.name === n && !isHidden(c)) || null;
  }

  function slashCmdOk(cmd: CommandSlash | null | undefined): boolean {
    if (!cmd || typeof cmd.when !== "function") return true;
    try {
      return !!cmd.when(env());
    } catch (err) {
      log.warn("[chat] slash command when() failed", err);
      return true;
    }
  }

  // Two modes: head "/name arg1 arg2" (arguments allowed) and inline "…text /frag" (no argument).
  function readInput(): SlashInput | null {
    const el = inputRef.value;
    if (!el) return null;
    const cursor = el.selectionStart;
    const before = (inputMessage.value || "").substring(0, cursor);
    const headMatch = before.match(/^\/([\w.-]*)((?:[ \t]+[^\n]*)?)$/);
    if (headMatch) {
      const rawArgs = (headMatch[2] || "").replace(/^[ \t]+/, "");
      return {
        head: true,
        name: headMatch[1] ?? "",
        raw: rawArgs,
        words: rawArgs ? rawArgs.split(/[ \t]+/) : [],
        hasSpace: !!headMatch[2],
        trailing: /[ \t]$/.test(before),
        start: 0,
        end: cursor,
      };
    }
    const m = before.match(/(?:^|\s)\/([\w.-]*)$/);
    const commandName = m ? (m[1] ?? "") : "";
    return m
      ? {
          head: false,
          name: commandName,
          raw: "",
          words: [],
          hasSpace: false,
          trailing: false,
          start: cursor - commandName.length - 1,
          end: cursor,
        }
      : null;
  }

  const query = computed(() => (slashRaw.value?.name || "").toLowerCase());
  const slashCmdList = computed(() =>
    groupMatches(
      SLASH_CORE.filter((c) => !isHidden(c)),
      query.value,
      (c) => c.name,
    ),
  );
  const slashSkillList = computed(() => {
    const q = query.value.trim();
    const all = skills.items.value ?? [];
    const list = !q
      ? all
      : all.filter((s) =>
          [s.name, s.description, s.domain, (s.tags || []).join(" ")].join(" ").toLowerCase().includes(q),
        );
    return list
      .slice()
      .sort((a, b) => compareText(a.domain || "", b.domain || "") || compareText(a.name || "", b.name || ""));
  });
  const slashPromptList = computed(() => {
    const q = query.value.trim();
    const all = prompts.items.value ?? [];
    return q ? all.filter((p) => (p.title + " " + p.content).toLowerCase().includes(q)) : all;
  });
  interface PositionArg {
    cmd: CommandSlash;
    spec: SpecArgument;
    tokens: string[];
    /** Rank of the word being typed. */
    i: number;
    /** Rank of the argument spec that applies. */
    rank: number;
  }

  function positionArgument(): PositionArg | null {
    const c = slashRaw.value;
    const cmd = c && c.head ? findCommand(c.name) : null;
    if (!c || !cmd || !(cmd.args || []).length) return null;
    const args = cmd.args || [];
    const tokens = c.words.filter(Boolean);
    const i = c.trailing ? tokens.length : Math.max(0, tokens.length - 1);
    const rank = Math.min(i, args.length - 1);
    const spec = args[rank];
    return spec ? { cmd, spec, tokens, i, rank } : null;
  }

  const slashValueList = computed((): ArgumentValue[] => {
    const c = slashRaw.value;
    const pos = positionArgument();
    if (!c || !pos) return [];
    const { spec, tokens, i, rank } = pos;
    if (!(spec.values || spec.valuesFor)) return [];
    const values = spec.valuesFor ? spec.valuesFor(tokens.slice(0, i)) : spec.values;
    // A free argument is filtered by everything typed since its rank (a multi-word name).
    const q = (
      spec.free && i >= rank
        ? tokens.slice(rank).join(" ") + (c.trailing && tokens.length > rank ? " " : "")
        : c.trailing
          ? ""
          : tokens[tokens.length - 1] || ""
    ).toLowerCase();
    // The action row ("New template") stays last, outside the filter.
    const sorted = spec.orderGiven
      ? values.filter((v) => !v.last && v.value.toLowerCase().includes(q))
      : groupMatches(
          values.filter((v) => !v.last),
          q,
          (v) => v.value,
        );
    return q ? sorted : sorted.concat(values.filter((v) => v.last));
  });

  const slashLevel = computed((): Level => {
    const c = slashRaw.value;
    if (!c) return "commands";
    if (slashSub.value && !c.hasSpace) return slashSub.value;
    if (c.head) {
      const exact = findCommand(c.name);
      if (exact && c.hasSpace && (exact.args || []).length) return "values";
    }
    if (slashCmdList.value.length) return "commands";
    // No command matches: typing filters skills (the former /skill menu gesture).
    return "skills";
  });

  const slashList = computed((): readonly Row[] => {
    switch (slashLevel.value) {
      case "values":
        return slashValueList.value;
      case "skills":
        return slashSkillList.value;
      case "prompts":
        return slashPromptList.value;
      default:
        return slashCmdList.value;
    }
  });

  const showSlash = computed(
    () =>
      slashRaw.value !== null &&
      !slashDismissed.value &&
      !(showMentionDropdown && showMentionDropdown.value) &&
      slashList.value.length > 0,
  );

  function replaceInput(c: SlashInput | null, text: string): void {
    if (!c) return;
    const before = (inputMessage.value || "").substring(0, c.start);
    const after = (inputMessage.value || "").substring(c.end);
    inputMessage.value = before + text + after;
    const pos = c.start + text.length;
    void nextTick(() => {
      if (inputRef.value) {
        inputRef.value.setSelectionRange(pos, pos);
        inputRef.value.focus();
      }
      ctx.autoResize?.();
    });
  }

  function refresh(): void {
    slashRaw.value = readInput();
    if (slashRaw.value === null) slashSub.value = null;
    slashIdx.value = 0;
  }

  async function slashRun(hit: ResolvedCommand | null | undefined): Promise<void> {
    if (!hit || !hit.cmd) return;
    const cmd = hit.cmd;
    if (!slashCmdOk(cmd)) {
      showToast(cmd.whenLabel || t("chat:composer.slash.unavailable_here"), "error");
      return;
    }
    let out: CommandResult | null | undefined;
    try {
      out = cmd.run ? await cmd.run(hit.args || [], hit.raw || "") : null;
    } catch {
      showToast(t("chat:composer.slash.failed", { name: cmd.name }), "error");
      return;
    }
    const r = out || { ok: true };
    // A command always confirms, except those with their own rendering.
    if (!r.silent && r.msg) showToast(r.msg, r.ok ? (r.info ? "info" : "success") : "error");
  }

  async function consumeAndRun(cmd: CommandSlash, args: string[], raw: string): Promise<void> {
    replaceInput(slashRaw.value, "");
    slashDismissed.value = true;
    slashSub.value = null;
    await slashRun({ cmd, args, raw });
  }

  async function selectSlash(item: Row | null | undefined): Promise<void> {
    if (!item) return;
    const level = slashLevel.value;
    if (level === "skills") return selectSkill(item as Skill);
    if (level === "prompts") return selectPrompt(item as PromptSlash);
    if (level === "values") return selectValue(item as ArgumentValue);
    const cmd = item as CommandSlash;
    if (cmd.mode) {
      replaceInput(slashRaw.value, "/");
      slashSub.value = cmd.mode;
      void (cmd.mode === "skills" ? skills : prompts).load();
      void nextTick(refresh);
      return;
    }
    const typed = slashRaw.value;
    if (cmd.bareArgs && typed && typed.head && !typed.trailing && typed.name === cmd.name) {
      await consumeAndRun(cmd, [...cmd.bareArgs], cmd.bareArgs.join(" "));
      return;
    }
    if ((cmd.args || []).length) {
      if (cmd.name === "template" && templates) await templates.loadTemplates();
      if (cmd.name === "secret") ctx.secrets?.refresh();
      replaceInput(slashRaw.value, "/" + cmd.name + " ");
      void nextTick(refresh);
      return;
    }
    // Arguments typed by hand: relayed only if the validated row is the typed command.
    const c = slashRaw.value;
    const tokens =
      c && c.head && Array.isArray(c.words) && findCommand(c.name) === cmd ? c.words.filter(Boolean) : [];
    await consumeAndRun(cmd, tokens, tokens.join(" "));
  }

  async function selectValue(v: ArgumentValue | null | undefined): Promise<void> {
    const c = slashRaw.value;
    if (!c || !c.head || !v) return;
    const cmd = findCommand(c.name);
    if (!cmd) return;
    const pos = positionArgument();
    const typedWords = c.words.filter(Boolean);
    // Free argument: the choice replaces everything typed since its rank ("Procédures ré" becomes "Procédures réseau").
    const tokens =
      pos && pos.spec.free && pos.i >= pos.rank
        ? typedWords.slice(0, pos.rank)
        : c.trailing
          ? typedWords
          : typedWords.slice(0, -1);
    tokens.push(v.value);
    if (cmd.complete ? cmd.complete(tokens) : tokens.length >= (cmd.args || []).length) {
      await consumeAndRun(cmd, tokens, tokens.join(" "));
      return;
    }
    replaceInput(c, "/" + cmd.name + " " + tokens.join(" ") + " ");
    void nextTick(refresh);
  }

  function selectSkill(skill: Skill | null | undefined): void {
    if (!skill || !skill.name) return;
    replaceInput(slashRaw.value, "");
    slashDismissed.value = true;
    slashSub.value = null;
    if (pinnedSkills.value.some((s) => s.name === skill.name)) return;
    pinnedSkills.value.push({
      name: skill.name,
      description: skill.description || "",
      domain: skill.domain || "",
    });
  }

  function removePinnedSkill(name: string): void {
    pinnedSkills.value = pinnedSkills.value.filter((s) => s.name !== name);
  }

  // The prompt is inserted, never sent: the user rereads, then decides.
  function selectPrompt(p: PromptSlash | null | undefined): void {
    if (!p || !p.content) return;
    replaceInput(slashRaw.value, "");
    slashDismissed.value = true;
    slashSub.value = null;
    void nextTick(() => {
      inputMessage.value = p.content;
      void nextTick(() => {
        if (inputRef.value) {
          const n = (p.content || "").length;
          inputRef.value.setSelectionRange(n, n);
          inputRef.value.focus();
        }
        ctx.autoResize?.();
      });
    });
  }

  // Command typed in full then Enter: run instead of going to the model; unknown → null (normal send).
  function slashResolve(text: string): ResolvedCommand | null {
    const m = String(text || "")
      .trim()
      .match(/^\/([\w.-]+)(?:[ \t]+([\s\S]*))?$/);
    if (!m) return null;
    const cmd = findCommand(m[1]);
    if (!cmd || cmd.mode) return null;
    const raw = (m[2] || "").trim();
    return { cmd, raw, args: raw ? raw.split(/[ \t]+/) : [] };
  }

  function slashSetIdx(i: number): void {
    slashIdx.value = i;
  }

  function slashDismiss(): void {
    slashDismissed.value = true;
  }

  function resetSlash(): void {
    slashRaw.value = null;
    slashSub.value = null;
    slashDismissed.value = false;
    slashIdx.value = 0;
  }

  function onInput(): void {
    slashDismissed.value = false;
    refresh();
    const c = slashRaw.value;
    if (c === null) return;
    const level = slashLevel.value;
    if (level === "skills" || slashSub.value === "skills") void skills.load();
    if (level === "prompts" || slashSub.value === "prompts") void prompts.load();
    if (c.head && "jobs".startsWith(String(c.name || "").toLowerCase()) && String(c.name || "").length >= 2)
      ctx.jobs?.refresh();
    if (c.head && c.name.toLowerCase() === "secret") ctx.secrets?.refresh();
    if (
      templates &&
      c.head &&
      "template".startsWith(String(c.name || "").toLowerCase()) &&
      String(c.name || "").length >= 2
    )
      void templates.loadTemplates();
  }

  // Returns true if the key is consumed; the active row is kept visible by SlashMenuApi.vue.
  function slashKeydown(e: KeyboardEvent): boolean {
    if (!showSlash.value) return false;
    const list = slashList.value;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      slashIdx.value = Math.min(slashIdx.value + 1, list.length - 1);
      return true;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      slashIdx.value = Math.max(slashIdx.value - 1, 0);
      return true;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      const chosen = list[slashIdx.value];
      if (chosen) void selectSlash(chosen);
      return true;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      slashDismiss();
      return true;
    }
    return false;
  }

  const slashHeaderIcon = computed(() => HEADER_ICON[slashLevel.value] || "ph-terminal");
  const slashHeaderLabel = computed(() => {
    const pos = slashLevel.value === "values" ? positionArgument() : null;
    const title = pos?.spec.title?.(pos.tokens.slice(0, pos.rank));
    return title || t(HEADER_LABEL[slashLevel.value] ?? "chat:composer.slash.header.commands");
  });
  const slashHeaderCmd = computed(() => {
    const c = slashRaw.value;
    if (!c || !c.name) return "";
    const pos = slashLevel.value === "values" ? positionArgument() : null;
    const before = pos && pos.spec.title ? pos.tokens.slice(0, pos.rank) : [];
    return "/" + [c.name, ...before].join(" ");
  });

  function slashRowKey(item: Row | null | undefined, i: number): string {
    const r = item as unknown as Record<string, unknown> | null | undefined;
    const k = r && (r.name || r.value || r.id);
    return k != null ? String(k) : "row-" + i;
  }

  function promptPreview(p: PromptSlash | null | undefined): string {
    const text = String(p?.content || "")
      .replace(/\s+/g, " ")
      .trim();
    return text.length > 90 ? text.slice(0, 90) + "…" : text;
  }

  // Tooltip: full text, and for an unavailable command, the reason.
  function slashRowTitle(item: Row | null | undefined): string {
    if (!item) return "";
    const r = item as unknown as Record<string, unknown>;
    switch (slashLevel.value) {
      case "commands":
        return String((slashCmdOk(item as CommandSlash) ? r.desc : r.whenLabel) || "");
      case "values":
        return String(r.label || "");
      case "prompts":
        return String(r.content || "");
      default:
        return String(r.description || "");
    }
  }

  return {
    showSlash,
    slashLevel,
    slashList,
    slashIdx,
    slashRaw,
    pinnedSkills,
    catalogueSkills: skills.items,
    cataloguePrompts: prompts.items,
    preloadCatalogue,
    selectSlash,
    selectValue,
    selectSkill,
    selectPrompt,
    removePinnedSkill,
    slashDismiss,
    slashSetIdx,
    resetSlash,
    slashKeydown,
    onInput,
    slashResolve,
    slashRun,
    slashCmdOk,
    slashRowKey,
    promptPreview,
    slashRowTitle,
    slashHeaderIcon,
    slashHeaderLabel,
    slashHeaderCmd,
  };
}
