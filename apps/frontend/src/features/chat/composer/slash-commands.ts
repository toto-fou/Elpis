// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/composer/slash-commands.ts — the "/" commands: one table for their texts, state, refusals, lists and actions. */
import { ref } from "vue";

import { APPROVAL_CHAT_MODES } from "@elpis/contracts";
import type { BetaFeature, ResumeJob, Secret } from "@elpis/contracts";

import { serverNowSeconds } from "../../../platform/clock";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";
import { chatTitle } from "../../../utils/chat-title";
import { profileName } from "../../../utils/network-profile";
import type { RoutinesSurface } from "../../routines/routines";
import {
  APPROVAL_MODE_HINTS,
  APPROVAL_MODE_ICONS,
  APPROVAL_MODE_LABELS,
} from "../../common/approval-mode.ts";
import { scopeText, secretSummary } from "../../secrets/format";
import { accessSummary } from "../../settings/network-access";
import { filterRail } from "../../settings/rail.ts";
import type { SettingsSurface } from "../../settings/settings";
import type { ToolChoice } from "../core/chat-tools.ts";
import { isJobActive, jobDuration } from "../jobs/format.ts";
import { EXPORT_FORMATS } from "../page/chat-menu.ts";
import { buildGroups, readableName, STATE_LABELS } from "../page/model-menu.ts";
import type { MenuSource } from "../page/model-menu.ts";
import type { ComposerDomain, HeaderDomain, ModelsDomain } from "../page/types.ts";
import { closest, rankFor } from "./slash-search.ts";

export interface SlashRow {
  /** Unique in the list; the name for a command. */
  readonly key: string;
  readonly title: string;
  /** Other exact name: the last part of the title, or a shortcut. */
  readonly short?: string;
  /** Other words that find the row: ids, and what is typed by hand in every language ("all", "on"). */
  readonly words?: string;
  readonly detail?: string;
  /** Tooltip, when it says more than the detail. */
  readonly tip?: string;
  /** Text at the end of the row. */
  readonly note?: string;
  readonly icon?: string;
  readonly mono?: boolean;
  readonly group?: string;
  /** Box: Space or a click ticks it and the list stays open. */
  readonly checked?: boolean;
  /** Choice in use. */
  readonly current?: boolean;
  /** Asked on the row before it runs. */
  readonly question?: string;
  /** Why the row cannot run now. */
  readonly refusal?: string;
  /** Shown in its own list only, never from the first level. */
  readonly listOnly?: boolean;
  /** Found by a mistyped name. */
  readonly near?: boolean;
  /** Left out of the "+", which has its own way to it. */
  readonly slashOnly?: boolean;
  /** Command this row stands for. */
  readonly command?: SlashCommand;
  /** Command whose list holds this row, when it is found from the first level. */
  readonly from?: SlashCommand;
  /** Text left in place of the command. */
  readonly text?: string;
  /** The message leaves once `run` is done, unless it returns `false`. */
  readonly sends?: boolean;
  readonly run?: () => unknown;
}

export interface SlashCommand {
  readonly name: string;
  readonly group: TextKey;
  readonly label: TextKey;
  readonly desc: TextKey;
  readonly keywords: TextKey;
  readonly icon: string;
  readonly hidden?: () => boolean;
  readonly refusal?: () => string;
  readonly state?: () => string;
  /** Action of the command alone; without it, choosing the command opens its list. */
  readonly run?: () => unknown;
  /** Its list, `null` while it is being read; `verb` is the word of `verbs` typed before the search. */
  readonly rows?: (verb: string) => SlashRow[] | null;
  /** Reads what the list shows, when it opens. */
  readonly open?: () => unknown;
  readonly verbs?: RegExp;
  /** Rows for a free text, which takes the rest of the message. */
  readonly typed?: (text: string) => SlashRow[];
  /** What Enter does in the list, for the reminder of the keys. */
  readonly gesture?: TextKey;
  /** Why the list is empty; `filter` is the text after the command. */
  readonly empty?: (filter: string) => string;
}

/** `/agents`: the account's sub-agents and their page. */
export interface AgentsSlash {
  available(): boolean;
  active(): boolean;
  open(): unknown;
  toggle(on: boolean): Promise<unknown>;
}

/** `/sandbox`: the account's sandbox, as Settings read and change it. */
export type SandboxSlash = Pick<
  SettingsSurface,
  | "sandboxState"
  | "sandboxStatus"
  | "transitionState"
  | "netProfileMode"
  | "loadSandboxState"
  | "pickNetProfile"
  | "restartSandboxContainer"
>;

/** What the commands act on: the chat as its components see it, and the pages of the application. */
export interface SlashContext
  extends
    MenuSource,
    Pick<
      ComposerDomain,
      | "catalogueSkills"
      | "cataloguePrompts"
      | "templatesAll"
      | "preloadCatalogue"
      | "pinnedSkills"
      | "toggleSkill"
      | "openTemplate"
      | "newTemplate"
      | "currentChatId"
      | "isStreaming"
      | "planMode"
      | "setPlanMode"
      | "approvalsOn"
      | "chatApprovalMode"
      | "chatApprovalModeDefault"
      | "setApprovalMode"
      | "manualCompress"
      | "startNewChat"
      | "sendMessage"
      | "secretsMenu"
      | "secretsAttaches"
      | "openSecretsMenu"
      | "toggleSecret"
      | "askUserPanel"
    >,
    Pick<HeaderDomain, "exportChatAs">,
    Pick<
      ModelsDomain,
      | "pickLocalModel"
      | "pickConnectorModel"
      | "modelChoice"
      | "reasoningEffortValues"
      | "samplingOverride"
      | "pickReasoningEffort"
    > {
  readonly messages: readonly unknown[];
  readonly settings: { enable_mcp?: boolean };
  readonly jobsChat: readonly ResumeJob[];
  readonly jobsAll: readonly ResumeJob[] | null;
  readonly user: { readonly role?: string } | null;
  readonly agents: AgentsSlash | null;
  readonly sandbox: SandboxSlash | null;
  readonly routines: Pick<
    RoutinesSurface,
    "routines" | "loadRoutines" | "openRoutine" | "openRoutinesPage"
  > | null;
  loadModels(): unknown;
  /** What the selected model offers is being read. */
  readonly effectiveParamsLoading: boolean;
  loadMcpUserCategories(): Promise<boolean>;
  toolChoices(): ToolChoice[];
  detachSecrets(): unknown;
  jobsRefresh(): unknown;
  jobsStop(id: string): unknown;
  jobsStopChat(): unknown;
  isBetaAvailable(id: BetaFeature): boolean;
  openAssistant(id: string, values: Record<string, string>): unknown;
  openSettingsTab(tab?: string): unknown;
  /** Page of the console. */
  goToAdmin(page: string): unknown;
  openHelp(): unknown;
}

const EXPORT_ICONS = { md: "ph-file-md", json: "ph-brackets-curly", txt: "ph-file-text", pdf: "ph-file-pdf" };

/** Rows that match the text up to the rank `last`, the closest first; where there are several groups, each row says its own. */
export function searchRows(rows: readonly SlashRow[], text: string, last = 5): readonly SlashRow[] {
  if (!text) return rows;
  const isGrouped = rows.some((row) => row.group !== rows[0]?.group);
  return closest(rows, rankFor(text, last)).map(({ group, ...row }) =>
    isGrouped ? { ...row, note: [row.note, group].filter(Boolean).join(" · ") } : row,
  );
}

export function createCommands(
  c: SlashContext,
  showToast: (message: string, type?: string) => void,
): readonly SlashCommand[] {
  const notGenerating = (): string => (c.isStreaming ? t("chat:composer.slash.not_generating") : "");
  const needsChat = (): string =>
    c.currentChatId && c.messages.length ? notGenerating() : t("chat:composer.slash.no_chat");
  const isAttached = (s: Secret): boolean => c.secretsAttaches.some((a) => a.id === s.id);
  /** A count in words, nothing for none. */
  const counted = (key: TextKey, count = 0): string => (count ? t(key, { count }) : "");

  /** Reading of the tools: `false` once it has failed. */
  const toolsRead = ref<boolean | null>(null);
  /** `/plan`, on or off: the state is said in a notice. */
  async function switchPlan(on: boolean): Promise<void> {
    const chat = c.currentChatId;
    if (on === c.planMode)
      showToast(
        on ? t("chat:composer.slash.plan.already_on") : t("chat:composer.slash.plan.already_off"),
        "info",
      );
    else if ((await c.setPlanMode(on)) && c.currentChatId === chat)
      showToast(
        !on
          ? t("chat:composer.slash.plan.off")
          : c.currentChatId
            ? t("chat:composer.slash.plan.on")
            : t("chat:composer.slash.plan.armed"),
        "success",
      );
  }

  function modelRows(): SlashRow[] | null {
    const rows = buildGroups(c).flatMap((group) =>
      group.rows.map(({ key, id, name, connector, chosen, state }): SlashRow => ({
        key,
        title: name,
        words: group.name,
        detail: id,
        group: group.name,
        note: state === "charge" ? t(STATE_LABELS.charge) : "",
        current: chosen,
        run: () => (connector ? c.pickConnectorModel(connector, id) : c.pickLocalModel(id)),
      })),
    );
    return rows.length || !(c.modelsLoading || Object.values(c.pickerConnLoading).some(Boolean))
      ? rows
      : null;
  }

  function secretRows(verb: string): SlashRow[] | null {
    if (!c.secretsMenu) return null;
    const rows = c.secretsMenu
      .filter((s) => verb !== "detach" || isAttached(s))
      .map((s): SlashRow => ({
        key: String(s.id),
        title: s.name,
        mono: true,
        detail: scopeText(s).join(" ").replaceAll("https://", ""),
        tip: secretSummary(s),
        // `/secret detach` lists what can leave: nothing to tick.
        checked: verb === "detach" ? undefined : isAttached(s),
        icon: "ph-link-break",
        run: () => c.toggleSecret(s),
      }));
    // One attached secret is detached by its own box; `/secret detach --all` still names them all.
    if (c.secretsAttaches.length > (verb ? 0 : 1) && verb !== "attach")
      rows.push({
        key: "all",
        title: t("secrets:chat.detach_all"),
        short: "all",
        slashOnly: true,
        icon: "ph-link-break",
        run: () => c.detachSecrets(),
      });
    return rows;
  }

  function jobRows(verb: string): SlashRow[] | null {
    // Either list may be late, or could not be read.
    const all = new Map([...(c.jobsAll ?? []), ...c.jobsChat].map((j) => [j.id, j]));
    const active = [...all.values()].filter(isJobActive);
    const here = active.filter((j) => j.chat_id === c.currentChatId);
    const elsewhere = active.filter((j) => j.chat_id !== c.currentChatId);
    if (!c.jobsAll && !here.length) return null;
    const row = (job: ResumeJob, group: string, detail: string): SlashRow => {
      const title = job.label || job.command;
      return {
        key: job.id,
        title,
        words: `${job.id} ${job.command}`,
        detail,
        note: jobDuration(job, serverNowSeconds()),
        icon: "ph-terminal-window",
        group,
        question: t("chat:composer.slash.jobs.ask", { name: title }),
        run: () => c.jobsStop(job.id),
      };
    };
    const rows = here.map((j) => row(j, t("chat:composer.slash.jobs.here"), j.command));
    // `/jobs stop all` names a single task too.
    if (here.length > (verb === "stop" ? 0 : 1))
      rows.push({
        key: "all",
        title: t("chat:page.dock.stop_all"),
        short: "all",
        icon: "ph-stop-circle",
        group: t("chat:composer.slash.jobs.here"),
        question: t("chat:composer.slash.jobs.ask_all", { count: here.length }),
        run: () => c.jobsStopChat(),
      });
    return [
      ...rows,
      ...elsewhere.map((j) => row(j, t("chat:composer.slash.jobs.elsewhere"), chatTitle(j.chat_title))),
    ];
  }

  /** Networks of the sandbox, its restart, and the pages that set them; `null` until its state is read. */
  function sandboxRows(): SlashRow[] | null {
    const { sandbox } = c;
    if (!sandbox) return null;
    const { network_profiles: networks, network_profile_id: used } = sandbox.sandboxState.value;
    const { tone, label } = sandbox.sandboxStatus.value;
    if (!networks && tone !== "danger") return null;
    const step = sandbox.transitionState.value;
    const running = step.active ? step.label : "";
    const unavailable = tone === "danger" ? label : "";
    const locked = sandbox.sandboxState.value.network_profile_locked
      ? t("settings:sandbox.network_locked_title")
      : "";
    const group = t("chat:composer.slash.sandbox.actions");
    const rows = (networks ?? []).map((p): SlashRow => {
      const mode = sandbox.netProfileMode(p);
      const sites = (p.domains ?? []).join(" ");
      return {
        key: `network:${p.id}`,
        title: profileName(p),
        words: `${p.id} ${mode} ${sites} ${sites.replaceAll(".", " ")}`,
        detail: accessSummary(p),
        note: mode,
        group: t("settings:sandbox.network"),
        current: p.id === used,
        refusal: running || unavailable || locked,
        run: () => sandbox.pickNetProfile(p.id),
      };
    });
    rows.push(
      {
        key: "restart",
        title: t("settings:sandbox.restart.button"),
        words: "restart",
        detail: t("settings:sandbox.restart.help"),
        icon: "ph-arrows-clockwise",
        group,
        refusal: running || (tone === "ok" ? "" : label),
        run: () => sandbox.restartSandboxContainer(),
      },
      {
        key: "settings",
        title: t("chat:page.sidebar.settings"),
        words: `settings ${t("chat:composer.slash.settings.keywords")}`,
        icon: "ph-gear",
        group,
        run: () => c.openSettingsTab("sandbox"),
      },
    );
    if (c.user?.role === "admin")
      rows.push({
        key: "networks",
        title: t("chat:composer.slash.sandbox.edit_profiles"),
        detail: t("chat:page.sidebar.admin"),
        icon: "ph-shield-check",
        group,
        run: () => c.goToAdmin("sandbox-network"),
      });
    return rows;
  }

  /** Approval modes of the chat, and the page that sets the rules. */
  function modeRows(): SlashRow[] {
    return [
      ...APPROVAL_CHAT_MODES.map((m): SlashRow => ({
        key: m,
        title: t(APPROVAL_MODE_LABELS[m]),
        words: m,
        detail: t(APPROVAL_MODE_HINTS[m]),
        icon: APPROVAL_MODE_ICONS[m],
        note: m === c.chatApprovalModeDefault ? t("chat:approval.mode.is_default") : "",
        current: m === c.chatApprovalMode,
        run: async () => {
          if (await c.setApprovalMode(m))
            showToast(t("chat:approval.mode.chip", { mode: t(APPROVAL_MODE_LABELS[m]) }), "success");
        },
      })),
      {
        key: "settings",
        title: t("chat:page.sidebar.settings"),
        words: `settings ${t("chat:composer.slash.settings.keywords")}`,
        icon: "ph-gear",
        run: () => c.openSettingsTab("approvals"),
      },
    ];
  }

  /** Pages of Settings and their sections; memory, usage and the sandbox have their own command. */
  function settingsRows(): SlashRow[] {
    const page = (id: string, row: Omit<SlashRow, "key" | "run">): SlashRow => ({
      key: id,
      ...row,
      run: () => c.openSettingsTab(id),
    });
    return filterRail("", (id) => c.isBetaAvailable(id)).flatMap((group) =>
      group.entries.flatMap(({ id, label, icon, keywords, former, sections = [] }) => [
        page(id, {
          title: t(label),
          icon,
          words: `${id} ${t(keywords)} ${former ? t(former) : ""}`,
          listOnly: ["memory", "usage", "sandbox"].includes(id),
        }),
        ...sections.map((s) =>
          page(`${id}:${s.id}`, {
            title: `${t(label)} › ${t(s.label)}`,
            short: t(s.label),
            icon: s.icon,
            words: `${s.id} ${t(s.keywords)}`,
          }),
        ),
      ]),
    );
  }

  function routineRows(goal: string): SlashRow[] {
    const { routines } = c;
    const existing = (routines?.routines.value ?? []).map((r): SlashRow => ({
      key: String(r.id),
      title: r.name,
      note: r.enabled ? "" : t("routines:state.paused"),
      icon: "ph-clock-countdown",
      run: async () => {
        await routines?.openRoutinesPage();
        await routines?.openRoutine(r);
      },
    }));
    return [
      {
        key: "new",
        title: t("chat:composer.slash.routine.create", { goal }),
        icon: "ph-plus",
        run: () => c.openAssistant("routine", { objectif: goal }),
      },
      ...searchRows(existing, goal),
    ];
  }

  return [
    {
      name: "skills",
      group: "chat:page.catalog.insert",
      label: "chat:page.catalog.skills",
      desc: "chat:composer.slash.skills.desc",
      keywords: "chat:composer.slash.skills.keywords",
      icon: "ph-graduation-cap",
      state: () => counted("chat:composer.slash.skills.pinned_count", c.pinnedSkills.length),
      rows: () =>
        c.catalogueSkills?.map((s) => ({
          key: s.name,
          title: s.name,
          mono: true,
          words: [s.domain, ...(s.tags ?? [])].join(" "),
          detail: s.description,
          checked: c.pinnedSkills.some((x) => x.name === s.name),
          run: () => c.toggleSkill(s),
        })) ?? null,
      empty: () => t("chat:page.catalog.no_skills"),
    },
    {
      name: "prompt",
      group: "chat:page.catalog.insert",
      label: "chat:page.catalog.prompts",
      desc: "chat:composer.slash.prompt.desc",
      keywords: "chat:composer.slash.prompt.keywords",
      icon: "ph-bookmark-simple",
      // The prompt is inserted, never sent: the user rereads, then decides.
      rows: () =>
        c.cataloguePrompts?.map((p) => ({
          key: String(p.id),
          title: p.title || p.content,
          detail: p.content,
          note: p.shared ? t("chat:page.slash_menu.shared") : "",
          slashOnly: p.shared,
          icon: "ph-bookmark-simple",
          text: p.content,
        })) ?? null,
      gesture: "chat:composer.slash.gesture.insert",
      empty: () => t("chat:page.catalog.no_prompts"),
    },
    {
      name: "template",
      group: "chat:page.catalog.insert",
      label: "chat:page.catalog.templates",
      desc: "chat:composer.slash.template.desc",
      keywords: "chat:composer.slash.template.keywords",
      icon: "ph-brackets-curly",
      rows: () =>
        c.templatesAll && [
          ...c.templatesAll.map((tpl) => ({
            key: tpl.name,
            title: tpl.title || tpl.name,
            short: tpl.name,
            words: tpl.name,
            icon: "ph-brackets-curly",
            run: () => c.openTemplate(tpl),
          })),
          {
            key: "/new",
            title: t("chat:composer.slash.template.new"),
            icon: "ph-plus",
            listOnly: true,
            run: () => c.newTemplate(),
          },
        ],
      gesture: "chat:composer.slash.gesture.open",
    },
    {
      name: "plan",
      group: "chat:page.catalog.chat",
      label: "chat:page.catalog.plan",
      desc: "chat:page.catalog.plan_title",
      keywords: "chat:composer.slash.plan.keywords",
      icon: "ph-binoculars",
      refusal: notGenerating,
      state: () => (c.planMode ? t("chat:composer.slash.plan.active") : ""),
      run: () => switchPlan(!c.planMode),
      typed: (text) => {
        const on = /^on$/i.test(text);
        if (on || /^off$/i.test(text))
          return [
            {
              key: "switch",
              title: on ? t("chat:composer.slash.plan.turn_on") : t("chat:composer.slash.plan.turn_off"),
              icon: "ph-binoculars",
              run: () => switchPlan(on),
            },
          ];
        // Never sent outside plan mode: a failed switch leaves the text as typed.
        return [
          {
            key: "send",
            title: t("chat:composer.slash.plan.send"),
            detail: text,
            icon: "ph-paper-plane-tilt",
            text,
            sends: true,
            // Asked even when it shows as on: another tab may have left it.
            run: () => c.setPlanMode(true),
          },
        ];
      },
    },
    {
      name: "model",
      group: "chat:page.catalog.chat",
      label: "chat:page.model_menu.label",
      desc: "chat:composer.slash.model.desc",
      keywords: "chat:composer.slash.model.keywords",
      icon: "ph-cpu",
      hidden: () => !c.modelChoice,
      state: () => readableName(c.selectedModel),
      open: () => c.loadModels(),
      rows: modelRows,
      gesture: "chat:composer.slash.gesture.choose",
      empty: () => c.modelsError || t("chat:page.model_menu.no_models"),
    },
    {
      name: "mode",
      group: "chat:page.catalog.chat",
      label: "chat:approval.mode.slash_label",
      desc: "chat:approval.mode.slash_desc",
      keywords: "settings:rail.approvals.keywords",
      icon: "ph-shield-check",
      hidden: () => !c.approvalsOn,
      state: () => t(APPROVAL_MODE_LABELS[c.chatApprovalMode]),
      rows: modeRows,
      gesture: "chat:composer.slash.gesture.choose",
    },
    {
      name: "effort",
      group: "chat:page.catalog.chat",
      label: "chat:page.model_menu.thinking_effort",
      desc: "chat:composer.slash.effort.desc",
      keywords: "chat:composer.slash.effort.keywords",
      icon: "ph-gauge",
      refusal: () => {
        const { model_id: id, supports_reasoning_effort: isOffered } = c.effectiveParamsData ?? {};
        return isOffered === false && id === c.selectedModel
          ? t("chat:composer.slash.effort.unavailable")
          : "";
      },
      state: () => c.samplingOverride.reasoning_effort || t("chat:page.model_menu.auto"),
      // An engine gives the levels of a loaded model only: reads again which one is.
      open: () => c.loadModels(),
      rows: () => {
        if (!c.reasoningEffortValues.length) return c.modelsLoading || c.effectiveParamsLoading ? null : [];
        return [null, ...c.reasoningEffortValues].map((value) => ({
          key: value ?? "auto",
          title: value ?? t("chat:page.model_menu.auto"),
          current: (c.samplingOverride.reasoning_effort || null) === value,
          run: () => c.pickReasoningEffort(value),
        }));
      },
      gesture: "chat:composer.slash.gesture.choose",
      empty: () =>
        c.selectedEngineMeta?.llamacpp === false
          ? t("chat:composer.slash.effort.unavailable")
          : t("chat:composer.slash.effort.not_loaded"),
    },
    {
      name: "secret",
      group: "chat:page.catalog.chat",
      label: "chat:page.catalog.secrets",
      desc: "chat:composer.slash.secret.desc",
      keywords: "chat:composer.slash.secret.keywords",
      icon: "ph-key",
      state: () => counted("chat:composer.slash.secret.attached_count", c.secretsAttaches.length),
      open: () => c.openSecretsMenu(),
      rows: secretRows,
      verbs: /^(attach|detach)(?!\S)/i,
      empty: (filter) =>
        /^detach/i.test(filter)
          ? t("chat:composer.slash.secret.none_attached")
          : t("chat:page.catalog.no_secrets"),
    },
    {
      name: "mcp",
      group: "chat:page.catalog.chat",
      label: "chat:composer.slash.mcp.label",
      desc: "chat:composer.slash.mcp.desc",
      keywords: "chat:composer.slash.mcp.keywords",
      icon: "ph-plug",
      hidden: () => c.settings.enable_mcp === false,
      state: () => counted("chat:composer.slash.mcp.on_count", c.toolChoices().filter((x) => x.on).length),
      open: async () => {
        toolsRead.value = null;
        toolsRead.value = await c.loadMcpUserCategories();
      },
      rows: () => {
        const rows = c.toolChoices().map((x) => ({
          key: x.key,
          title: x.label,
          words: x.key,
          detail: counted("chat:composer.slash.mcp.tools_count", x.tools),
          group: t(x.group),
          checked: x.on,
          run: x.toggle,
        }));
        return rows.length || toolsRead.value !== null ? rows : null;
      },
      empty: () =>
        toolsRead.value ? t("chat:composer.slash.mcp.empty") : t("chat:composer.slash.mcp.not_read"),
    },
    {
      name: "agents",
      group: "chat:page.catalog.chat",
      label: "agents:page.subagents",
      desc: "chat:composer.slash.agents.desc",
      keywords: "chat:composer.slash.agents.keywords",
      icon: "ph-robot",
      hidden: () => !c.agents?.available(),
      state: () =>
        c.agents?.active()
          ? t("chat:composer.slash.agents.state_on")
          : t("chat:composer.slash.agents.state_off"),
      run: () => c.agents?.toggle(!c.agents.active()),
      rows: () => [
        ...[true, false].map((on) => ({
          key: on ? "on" : "off",
          title: t(on ? "chat:composer.slash.agents.on" : "chat:composer.slash.agents.off"),
          words: on ? "on" : "off",
          icon: "ph-robot",
          current: on === !!c.agents?.active(),
          run: () => c.agents?.toggle(on),
        })),
        {
          key: "open",
          title: t("chat:composer.slash.agents.open"),
          words: "open",
          icon: "ph-arrow-square-out",
          run: () => c.agents?.open(),
        },
      ],
      gesture: "chat:composer.slash.gesture.choose",
    },
    {
      name: "sandbox",
      group: "chat:page.catalog.chat",
      label: "settings:rail.sandbox.label",
      desc: "chat:composer.slash.sandbox.desc",
      keywords: "settings:rail.sandbox.keywords",
      icon: "ph-cube",
      hidden: () => !c.sandbox,
      open: () => c.sandbox?.loadSandboxState(),
      rows: sandboxRows,
      gesture: "chat:composer.slash.gesture.choose",
    },
    {
      name: "jobs",
      group: "chat:page.catalog.chat",
      label: "chat:composer.slash.jobs.label",
      desc: "chat:composer.slash.jobs.desc",
      keywords: "chat:composer.slash.jobs.keywords",
      icon: "ph-timer",
      state: () => counted("chat:page.dock.summary_running", c.jobsChat.filter(isJobActive).length),
      open: () => c.jobsRefresh(),
      rows: jobRows,
      verbs: /^(stop|all|list)(?!\S)/i,
      gesture: "chat:composer.slash.gesture.stop",
      empty: () => t("chat:composer.slash.jobs.empty"),
    },
    {
      name: "compact",
      group: "chat:page.catalog.chat",
      label: "chat:page.catalog.compact",
      desc: "chat:page.catalog.compact_title",
      keywords: "chat:composer.slash.compact.keywords",
      icon: "ph-arrows-in-simple",
      refusal: needsChat,
      run: () => c.manualCompress(),
    },
    {
      name: "new",
      group: "chat:page.catalog.chat",
      label: "chat:page.sidebar.new_chat",
      desc: "chat:composer.slash.new.desc",
      keywords: "chat:composer.slash.new.keywords",
      icon: "ph-plus",
      run: () => c.startNewChat(),
    },
    {
      name: "export",
      group: "chat:page.catalog.chat",
      label: "chat:page.chat_menu.export",
      desc: "chat:composer.slash.export.desc",
      keywords: "chat:composer.slash.export.keywords",
      icon: "ph-export",
      refusal: needsChat,
      rows: () =>
        EXPORT_FORMATS.map(({ id, label }) => ({
          key: id,
          title: t(label),
          words: id,
          icon: EXPORT_ICONS[id],
          run: () => c.exportChatAs(id),
        })),
      gesture: "chat:composer.slash.gesture.export",
    },
    {
      name: "settings",
      group: "common:actions.open",
      label: "chat:page.sidebar.settings",
      desc: "chat:composer.slash.settings.desc",
      keywords: "chat:composer.slash.settings.keywords",
      icon: "ph-gear",
      run: () => c.openSettingsTab(),
      rows: settingsRows,
      gesture: "chat:composer.slash.gesture.open",
    },
    {
      name: "memory",
      group: "common:actions.open",
      label: "settings:rail.memory.label",
      desc: "chat:composer.slash.memory.desc",
      keywords: "settings:rail.memory.keywords",
      icon: "ph-brain",
      run: () => c.openSettingsTab("memory"),
    },
    {
      name: "usage",
      group: "common:actions.open",
      label: "settings:rail.usage.label",
      desc: "chat:composer.slash.usage.desc",
      keywords: "settings:rail.usage.keywords",
      icon: "ph-chart-line",
      run: () => c.openSettingsTab("usage"),
    },
    {
      name: "routine",
      group: "common:actions.open",
      label: "chat:page.sidebar.routines",
      desc: "chat:composer.slash.routine.desc",
      keywords: "chat:composer.slash.routine.keywords",
      icon: "ph-clock-countdown",
      hidden: () => !c.routines,
      refusal: notGenerating,
      run: () => c.routines?.openRoutinesPage(),
      open: () => c.routines?.loadRoutines(),
      typed: routineRows,
    },
    {
      name: "help",
      group: "common:actions.open",
      label: "chat:page.account_menu.help",
      desc: "chat:composer.slash.help.desc",
      keywords: "chat:composer.slash.help.keywords",
      icon: "ph-question",
      run: () => c.openHelp(),
    },
  ];
}
