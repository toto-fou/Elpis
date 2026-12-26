// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/routines/routines.ts — routines page: week agenda, sorted cards, editor dialog in sections, schedule, webhook, live run log. */
import { computed, ref } from "vue";
import type { Ref } from "vue";
import type { ResumeSkill, RoutineRun } from "@elpis/contracts";
import { restaurerMarqueursTour } from "@elpis/common/marqueurs-tour";

import { buildAgenda, nextRun, waitingAhead } from "./agenda";
import type { ListedRoutine, RoutinesApi, WebhookFilterBody } from "./api";
import {
  MAX_ROUTINE_SKILLS,
  domainBadge,
  knownIds,
  leafLabel,
  pruneSkills,
  skillTree,
} from "./routine-skills";
import {
  clampInt,
  cronFromSchedule,
  defaultSchedule,
  scheduleFromCron,
  summarizeSchedule,
  WEEKDAY_CHIPS,
} from "./schedule";
import type { Schedule } from "./schedule";
import {
  fileBaseName,
  formatDuration,
  formatRelativeTime,
  formatRunTime,
  runDetailText as runDetailTextOf,
  runFiles,
  runIsMarkdown,
  runIsTruncated,
  runPreview,
  runReason,
  statusClass,
  statusLabel,
} from "./run-log";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { log } from "../../platform/log";
import { categoryLabel } from "../../utils/tool-categories";

const KEEP_CAP = 500;
const NOTIFY_MODES: ReadonlyArray<{ id: string; label: TextKey }> = [
  { id: "all", label: "routines:notify.all" },
  { id: "error", label: "routines:notify.error" },
  { id: "none", label: "routines:notify.none" },
];
const EDIT_TABS: ReadonlyArray<{ id: EditTab; label: TextKey; icon: string }> = [
  { id: "task", label: "routines:tabs.task", icon: "ph-text-align-left" },
  { id: "schedule", label: "routines:tabs.schedule", icon: "ph-calendar-blank" },
  { id: "tools", label: "routines:tabs.tools", icon: "ph-wrench" },
  { id: "result", label: "routines:tabs.result", icon: "ph-bell" },
  { id: "runs", label: "routines:tabs.runs", icon: "ph-list-bullets" },
];
const SORT_MODES: ReadonlyArray<{ id: SortMode; label: TextKey }> = [
  { id: "next", label: "routines:sort.next" },
  { id: "name", label: "routines:sort.name" },
  { id: "state", label: "routines:sort.state" },
];
/** How often the agenda and the next runs move forward with the clock. */
const CLOCK_TICK_MS = 60_000;

type EditTab = "task" | "schedule" | "tools" | "result" | "runs";
type SortMode = "next" | "name" | "state";

type EntityId = number | string;
type TriggerMode = "ok" | "error" | "always";

interface ExternalServer {
  id?: unknown;
  name?: unknown;
  type?: unknown;
  shared?: unknown;
  [key: string]: unknown;
}

export interface RoutineForm {
  name: string;
  model: string;
  connector_id: EntityId | null;
  system_prompt: string;
  task_prompt: string;
  thinking_mode: boolean;
  enabled: boolean;
  localCats: string[];
  externalServers: ExternalServer[];
  skills: string[];
  trigger_after_id: EntityId | null;
  trigger_after_on: TriggerMode;
  runs_keep: number | string;
  notify_on: string;
  notify_keep: number | string;
}

export interface McpCategory {
  name: string;
  label?: string;
  icon?: string;
  [key: string]: unknown;
}

type ModelEntry = string | { id?: string; name?: string };

/** Context provided by the legacy root (app.js). */
interface CtxRoutines {
  showToast(message: string, type?: string): void;
  openConfirm(heading: string, bodyText: string, danger?: boolean, label?: string): Promise<boolean>;
  engineModels?: (connector: EntityId | null) => ModelEntry[] | null | undefined;
  openFile?: (filePath: string) => unknown;
}

interface RefsRoutines {
  currentView: Ref<string>;
}

type Timer = ReturnType<typeof setTimeout>;

function emptyForm(): RoutineForm {
  return {
    name: "",
    model: "",
    connector_id: null,
    system_prompt: "",
    task_prompt: "",
    thinking_mode: false,
    enabled: true,
    localCats: [],
    externalServers: [],
    skills: [],
    trigger_after_id: null,
    trigger_after_on: "ok",
    runs_keep: 0,
    notify_on: "all",
    notify_keep: 0,
  };
}

/** Labels of the MCP servers in a snapshot: local categories (form label) first, then external names. */
function summarizeMcp(snapshot: unknown, cats: readonly McpCategory[] | null | undefined): string[] {
  const byName: Record<string, string> = {};
  for (const c of cats || []) if (c && c.name) byName[c.name] = categoryLabel(c);
  const out: string[] = [];
  const entries = Array.isArray(snapshot) ? (snapshot as unknown[]) : [];
  for (const cfg of entries) {
    if (!cfg || typeof cfg !== "object") continue;
    const c = cfg as { command?: unknown; filter_categories?: unknown; name?: unknown };
    if (c.command === "DEFAULT_LOCAL_PYTHON") {
      const filters = Array.isArray(c.filter_categories) ? (c.filter_categories as string[]) : [];
      for (const f of filters) out.push(byName[f] || f);
    } else if (c.name) out.push(String(c.name));
  }
  return out;
}

function parseSnapshot(snapshot: unknown): { localCats: string[]; externalServers: ExternalServer[] } {
  const localCats: string[] = [];
  const externalServers: ExternalServer[] = [];
  const entries = Array.isArray(snapshot) ? (snapshot as unknown[]) : [];
  for (const cfg of entries) {
    if (!cfg || typeof cfg !== "object") continue;
    const c = cfg as ExternalServer;
    if (c["command"] === "DEFAULT_LOCAL_PYTHON") {
      const filters = c["filter_categories"];
      if (Array.isArray(filters)) for (const f of filters) localCats.push(String(f));
    } else externalServers.push(c);
  }
  return { localCats, externalServers };
}

/** A run still to finish: running, or waiting for a slot. */
function isActiveRun(status: string): boolean {
  return status === "running" || status === "waiting";
}

export function createRoutines(api: RoutinesApi, refs: RefsRoutines, ctx: CtxRoutines) {
  const { currentView } = refs;
  const { showToast, openConfirm } = ctx;

  const routinesLoading = ref(false);
  const routinesBusy = ref(false);
  const routinesError = ref("");
  const routines = ref<ListedRoutine[]>([]);
  const routineSkills = ref<ResumeSkill[]>([]);
  const routineSkillsLoading = ref(false);
  const routineSkillsLoadedOk = ref(false);
  /** "" (dialog closed), "create" or "edit". */
  const routineEditMode = ref("");
  const selectedRoutineId = ref<number | null>(null);
  const routineForm = ref<RoutineForm>(emptyForm());
  const routineEditTab = ref<EditTab>("task");
  const deleteArmed = ref(false);
  const sortMode = ref<SortMode>("next");
  /** Concurrent runs allowed to the account; past it, a due routine waits for a free slot. */
  const slots = ref(1);
  /** The server policy: routines allowed for this account, public webhooks open. */
  const routinesAllowed = ref(true);
  const publicWebhooks = ref(true);
  /** Engine name of the built-in server, shown in place of a generic label. */
  const builtinEngineLabel = ref("");
  /** Longest wait for a slot, in minutes; 0: a due routine without a slot is skipped. */
  const waitMaxMinutes = ref(15);
  const clock = ref(new Date());
  let clockTimer: ReturnType<typeof setInterval> | null = null;
  const routineIsEditing = computed(
    () => routineEditMode.value === "create" || routineEditMode.value === "edit",
  );
  const schedule = ref<Schedule>(defaultSchedule());
  const routineRuns = ref<RoutineRun[]>([]);
  const routineRunsLoading = ref(false);
  const expandedRunId = ref<number | null>(null);
  const collapsedSkillParents = ref<string[]>([]);
  const webhookEnabled = ref(false);
  const webhookSecret = ref<string | null>(null);
  const webhookBusy = ref(false);
  const webhookFilterForm = ref<WebhookFilterBody>({ events: [], branch: "", repo: "" });
  const webhookEventsInput = ref("");
  const stoppingRunIds = ref(new Set<number>());

  let runsTimer: Timer | null = null;
  let listTimer: Timer | null = null;

  function stopPolling(): void {
    if (clockTimer) {
      clearInterval(clockTimer);
      clockTimer = null;
    }
    if (runsTimer) {
      clearTimeout(runsTimer);
      runsTimer = null;
    }
    if (listTimer) {
      clearTimeout(listTimer);
      listTimer = null;
    }
  }

  function onForeground(): void {
    if (document.hidden) {
      stopPolling();
      return;
    }
    if (currentView.value === "routines") {
      void loadRoutines();
      startClock();
      const id = selectedRoutineId.value;
      if (id && routineEditMode.value === "edit") void loadRuns(id);
    }
  }
  document.addEventListener("visibilitychange", onForeground);

  function startClock(): void {
    clock.value = new Date();
    if (clockTimer) return;
    clockTimer = setInterval(() => {
      clock.value = new Date();
    }, CLOCK_TICK_MS);
  }

  const agenda = computed(() => buildAgenda(routines.value, clock.value, slots.value));
  /** Start time at which each routine will wait for a slot, for the ones that will. */
  const waitingSoon = computed(() => waitingAhead(agenda.value, clock.value));
  const nextRuns = computed(() => {
    const out = new Map<number, Date | null>();
    for (const r of routines.value) out.set(r.id, r.enabled ? nextRun(r.cron_expr, clock.value) : null);
    return out;
  });
  function nextRunOf(r: ListedRoutine): Date | null {
    return nextRuns.value.get(r.id) ?? null;
  }
  /** Running first, then waiting, then the others; paused routines last. */
  function stateRank(r: ListedRoutine): number {
    if (r.running_count > 0) return 0;
    if (r.waiting_count > 0 || waitingSoon.value.has(r.id)) return 1;
    return r.enabled ? 2 : 3;
  }
  const sortedRoutines = computed(() => {
    const list = [...routines.value];
    const byName = (a: ListedRoutine, b: ListedRoutine): number => a.name.localeCompare(b.name);
    if (sortMode.value === "name") return list.sort(byName);
    if (sortMode.value === "state") return list.sort((a, b) => stateRank(a) - stateRank(b) || byName(a, b));
    const time = (r: ListedRoutine): number => {
      if (r.running_count > 0 || r.waiting_count > 0) return -1;
      return nextRunOf(r)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    };
    return list.sort((a, b) => Number(!a.enabled) - Number(!b.enabled) || time(a) - time(b) || byName(a, b));
  });

  function cronReadable(expr: string): string {
    const plan = scheduleFromCron(expr);
    return plan.freq === "custom" ? expr : summarizeSchedule(plan);
  }

  const builtCron = computed(() => cronFromSchedule(schedule.value));
  /** Start time at which the routine open in the editor will wait for a slot, read from its edited schedule. */
  const editedWaitsAt = computed(() => {
    if (!routineIsEditing.value) return undefined;
    const id = selectedRoutineId.value ?? Number.MAX_SAFE_INTEGER;
    const f = routineForm.value;
    const edited = {
      id,
      name: f.name,
      cron_expr: builtCron.value,
      enabled: f.enabled,
      running_count: 0,
      waiting_count: 0,
    };
    const week = buildAgenda(
      [...routines.value.filter((r) => r.id !== id), edited],
      clock.value,
      slots.value,
    );
    return waitingAhead(week, clock.value).get(id);
  });
  const scheduleSummary = computed(() => summarizeSchedule(schedule.value));

  function isWeekday(n: number): boolean {
    return schedule.value.weekdays.includes(n);
  }
  function toggleWeekday(n: number): void {
    const w = schedule.value.weekdays;
    const i = w.indexOf(n);
    if (i >= 0) w.splice(i, 1);
    else w.push(n);
    schedule.value.weekdays = w;
  }

  const routineModelList = computed<{
    options: Array<{ id: string; label: string }>;
    unavailable: boolean;
  }>(() => {
    try {
      const entries = ctx.engineModels?.(routineForm.value.connector_id) || [];
      const options = entries.map((m) =>
        typeof m === "string" ? { id: m, label: m } : { id: m.id ?? "", label: m.name || m.id || "" },
      );
      return { options, unavailable: false };
    } catch (err) {
      log.warn("[routines] model list failed", err);
      return { options: [], unavailable: true };
    }
  });
  const routineModelOptions = computed(() => routineModelList.value.options);
  const routineModelsUnavailable = computed(() => routineModelList.value.unavailable);
  function onRoutineConnectorChange(): void {
    routineForm.value.model = "";
  }
  function routineNameById(id: EntityId | null): string {
    const r = routines.value.find((x) => x.id === id);
    return r ? r.name : `#${id}`;
  }

  async function reloadRoutineSkills(): Promise<void> {
    routineSkillsLoading.value = true;
    const r = await api.skills();
    if (r.type === "ok") {
      routineSkills.value = r.value.skills.filter((s) => s && s.source !== "learned");
      routineSkillsLoadedOk.value = true;
    }
    routineSkillsLoading.value = false;
  }

  const noPersonalRoutineSkills = computed(
    () => !routineSkills.value.some((s) => (s.source || "user") === "user"),
  );
  const routineSkillTree = computed(() => skillTree(routineSkills.value));
  function isSkillExpanded(id: string): boolean {
    return !collapsedSkillParents.value.includes(id);
  }
  function toggleSkillExpand(id: string): void {
    const cur = collapsedSkillParents.value;
    collapsedSkillParents.value = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
  }
  const skillLeafLabel = leafLabel;
  function dedupeSkills(ids: readonly unknown[] | null | undefined): string[] {
    return pruneSkills(ids, routineSkillsLoadedOk.value, routineSkills.value);
  }
  function isRoutineSkillOn(id: string): boolean {
    return routineForm.value.skills.includes(id);
  }
  function toggleRoutineSkill(id: string): void {
    const entries = routineForm.value.skills;
    const i = entries.indexOf(id);
    if (i >= 0) entries.splice(i, 1);
    else {
      if (dedupeSkills(entries).length >= MAX_ROUTINE_SKILLS) {
        showToast(t("routines:toast.skills_max", { max: MAX_ROUTINE_SKILLS }), "info");
        return;
      }
      entries.push(id);
    }
    routineForm.value.skills = entries;
  }
  const routineSkillsCount = computed(() => dedupeSkills(routineForm.value.skills).length);
  function removeRoutineSkill(id: string): void {
    const entries = routineForm.value.skills;
    const i = entries.indexOf(id);
    if (i >= 0) entries.splice(i, 1);
  }
  const orphanRoutineSkills = computed(() => {
    if (!routineSkillsLoadedOk.value) return [];
    const knownSkillIds = knownIds(routineSkills.value);
    return routineForm.value.skills.filter((id) => !knownSkillIds.has(id));
  });
  const skillDomainBadge = domainBadge;

  function buildMcpServers(): Array<Record<string, unknown>> {
    const arr: Array<Record<string, unknown>> = [];
    const cats = routineForm.value.localCats;
    if (cats.length) {
      arr.push({
        type: "stdio",
        name: "Local tools",
        command: "DEFAULT_LOCAL_PYTHON",
        filter_categories: [...cats],
      });
    }
    for (const s of routineForm.value.externalServers) {
      arr.push({ id: s.id, name: s.name, type: s.type, ...(s.shared ? { shared: true } : {}) });
    }
    return arr;
  }
  function isLocalCatOn(name: string): boolean {
    return routineForm.value.localCats.includes(name);
  }
  function toggleRoutineLocalCat(name: string): void {
    const cats = routineForm.value.localCats;
    const i = cats.indexOf(name);
    if (i >= 0) cats.splice(i, 1);
    else cats.push(name);
    routineForm.value.localCats = cats;
  }
  function isExternalOn(id: unknown): boolean {
    return routineForm.value.externalServers.some((s) => s.id === id);
  }
  function toggleRoutineExternal(srv: ExternalServer): void {
    const entries = routineForm.value.externalServers;
    const i = entries.findIndex((s) => s.id === srv.id);
    if (i >= 0) entries.splice(i, 1);
    else entries.push({ ...srv });
    routineForm.value.externalServers = entries;
  }

  function resetEditor(): void {
    routineEditMode.value = "";
    selectedRoutineId.value = null;
    deleteArmed.value = false;
    routineForm.value = emptyForm();
    schedule.value = defaultSchedule();
    routineRuns.value = [];
    expandedRunId.value = null;
    if (runsTimer) {
      clearTimeout(runsTimer);
      runsTimer = null;
    }
  }

  async function openRoutinesPage(): Promise<void> {
    currentView.value = "routines";
    resetEditor();
    startClock();
    void reloadRoutineSkills();
    await loadRoutines();
  }
  function closeRoutinesPage(): void {
    currentView.value = "chat";
    stopPolling();
    resetEditor();
    routinesError.value = "";
  }

  async function loadRoutines(): Promise<void> {
    routinesLoading.value = true;
    routinesError.value = "";
    const listed = await api.list();
    if (listed.ok) {
      routines.value = listed.items;
      slots.value = listed.slots;
      routinesAllowed.value = listed.allowed;
      publicWebhooks.value = listed.publicWebhooks;
      builtinEngineLabel.value = listed.builtinEngine;
      waitMaxMinutes.value = listed.waitMaxMinutes;
    } else {
      routinesError.value = t(
        listed.failure === "network" ? "routines:list.network_error" : "routines:list.load_failed",
      );
    }
    routinesLoading.value = false;
    if (listTimer) {
      clearTimeout(listTimer);
      listTimer = null;
    }
    const hasRunning = routines.value.some((r) => r.running_count > 0 || r.waiting_count > 0);
    if (hasRunning && currentView.value === "routines" && !document.hidden) {
      listTimer = setTimeout(() => void loadRoutines(), 4000);
    }
  }

  function startCreateRoutine(): void {
    routineForm.value = emptyForm();
    schedule.value = defaultSchedule();
    selectedRoutineId.value = null;
    routineRuns.value = [];
    collapsedSkillParents.value = [];
    webhookEnabled.value = false;
    webhookSecret.value = null;
    webhookEventsInput.value = "";
    webhookFilterForm.value = { events: [], branch: "", repo: "" };
    routineEditTab.value = "task";
    deleteArmed.value = false;
    routineEditMode.value = "create";
    saveBaseline();
  }

  /** Opens the editor dialog on a routine, at the given section (the task by default); resolves once its runs are loaded. */
  function openRoutine(r: ListedRoutine, tab: EditTab = "task"): Promise<void> {
    const parsed = parseSnapshot(r.mcp_snapshot);
    routineForm.value = {
      name: r.name || "",
      model: r.model || "",
      connector_id: r.connector_id || null,
      system_prompt: r.system_prompt || "",
      task_prompt: r.task_prompt || "",
      thinking_mode: !!r.thinking_mode,
      enabled: !!r.enabled,
      localCats: parsed.localCats,
      externalServers: parsed.externalServers,
      skills: Array.isArray(r.skills) ? r.skills.filter((id) => typeof id === "string" && id.trim()) : [],
      trigger_after_id: r.trigger_after_id || null,
      trigger_after_on: r.trigger_after_on || "ok",
      runs_keep: clampInt(r.runs_keep, 0, KEEP_CAP, 0),
      notify_on: NOTIFY_MODES.some((m) => m.id === r.notify_on) ? r.notify_on : "all",
      notify_keep: clampInt(r.notify_keep, 0, KEEP_CAP, 0),
    };
    collapsedSkillParents.value = [];
    schedule.value = scheduleFromCron(r.cron_expr || "");
    webhookEnabled.value = !!r.webhook_enabled;
    webhookSecret.value = null;
    const wf = (r.webhook_filter || {}) as { events?: unknown; branch?: unknown; repo?: unknown };
    webhookFilterForm.value = {
      events: Array.isArray(wf.events) ? wf.events.map(String) : [],
      branch: typeof wf.branch === "string" ? wf.branch : "",
      repo: typeof wf.repo === "string" ? wf.repo : "",
    };
    webhookEventsInput.value = webhookFilterForm.value.events.join(", ");
    selectedRoutineId.value = r.id;
    expandedRunId.value = null;
    deleteArmed.value = false;
    routineEditTab.value = tab;
    routineEditMode.value = "edit";
    saveBaseline();
    return loadRuns(r.id);
  }

  /** Opens the run log of a routine with its latest finished run unfolded (the active one when none has finished). */
  async function openLastResult(r: ListedRoutine): Promise<void> {
    await openRoutine(r, "runs");
    const ours = routineRuns.value.filter((run) => run.routine_id === r.id);
    const latest = ours.find((run) => !isActiveRun(run.status)) ?? ours[0];
    if (latest && selectedRoutineId.value === r.id) expandedRunId.value = latest.id;
  }

  /** True when the form can be left: nothing changed, or the discard confirmed. */
  async function confirmDiscard(): Promise<boolean> {
    if (!routineDirty.value) return true;
    return openConfirm(
      t("routines:confirm.discard.title"),
      t("routines:confirm.discard.text"),
      true,
      t("common:actions.discard"),
    );
  }

  /** Closes the editor dialog, after confirmation when there are unsaved changes. */
  async function cancelRoutineEdit(): Promise<void> {
    if (!(await confirmDiscard())) return;
    resetEditor();
  }

  const baselineFingerprint = ref("");
  const routineDirty = computed(
    () => routineIsEditing.value && baselineFingerprint.value !== formFingerprint(),
  );
  function formFingerprint(): string {
    return JSON.stringify([buildBody(), webhookFilterForm.value, webhookEventsInput.value]);
  }
  function saveBaseline(): void {
    baselineFingerprint.value = formFingerprint();
  }

  function buildBody() {
    const f = routineForm.value;
    const body = {
      name: (f.name || "").trim(),
      cron_expr: builtCron.value,
      model: f.model || null,
      connector_id: f.connector_id || null,
      system_prompt: f.system_prompt || "",
      task_prompt: f.task_prompt || "",
      thinking_mode: !!f.thinking_mode,
      enabled: !!f.enabled,
      mcp_servers: buildMcpServers(),
      skills: dedupeSkills(f.skills),
      trigger_after_id: f.trigger_after_id || null,
      trigger_after_on: f.trigger_after_on || "ok",
      runs_keep: clampInt(f.runs_keep, 0, KEEP_CAP, 0),
      notify_on: NOTIFY_MODES.some((m) => m.id === f.notify_on) ? f.notify_on : "all",
      notify_keep: clampInt(f.notify_keep, 0, KEEP_CAP, 0),
    };
    return body;
  }

  async function saveRoutine(opts: { paused?: boolean } = {}): Promise<void> {
    const payload = buildBody();
    if (opts.paused) payload.enabled = false;
    if (!payload.name) {
      routineEditTab.value = "task";
      showToast(t("routines:toast.name_required"), "error");
      return;
    }
    if (!payload.task_prompt.trim()) {
      routineEditTab.value = "task";
      showToast(t("routines:toast.task_required"), "error");
      return;
    }
    const cron = (payload.cron_expr || "").trim();
    if (cron && cron.split(/\s+/).length !== 5) {
      routineEditTab.value = "schedule";
      showToast(t("routines:toast.schedule_invalid"), "error");
      return;
    }
    routinesBusy.value = true;
    const editingId = routineEditMode.value === "edit" ? selectedRoutineId.value : null;
    const editing = editingId !== null && editingId !== 0;
    const r = await api.save(editing ? editingId : null, payload);
    if (r.ok) {
      if (editing && webhookEnabled.value) await saveWebhookFilter({ silent: true });
      showToast(t(editing ? "routines:toast.saved" : "routines:toast.created"));
      resetEditor();
      await loadRoutines();
    } else if (r.failure === "network") showToast(t("common:errors.network"), "error");
    else showToast(r.detail || t("routines:toast.save_failed"), "error");
    routinesBusy.value = false;
  }

  /** Delete from the dialog: the first click arms the button, the second deletes (same button, same place). */
  async function deleteRoutine(): Promise<void> {
    const id = selectedRoutineId.value;
    if (!id || routinesBusy.value) return;
    if (!deleteArmed.value) {
      deleteArmed.value = true;
      return;
    }
    routinesBusy.value = true;
    const res = await api.remove(id);
    if (res.ok) {
      showToast(t("routines:toast.deleted"));
      resetEditor();
      await loadRoutines();
    } else if (res.failure === "network") showToast(t("common:errors.network"), "error");
    else showToast(t("routines:toast.delete_failed"), "error");
    routinesBusy.value = false;
  }

  const togglingIds = new Set<number>();
  /** One switch at a time per routine: a second click before the answer is ignored. */
  async function toggleRoutineEnabled(r: ListedRoutine): Promise<void> {
    if (togglingIds.has(r.id)) return;
    togglingIds.add(r.id);
    const enable = !r.enabled;
    try {
      const res = await api.setEnabled(r.id, enable);
      if (res.ok) r.enabled = enable;
      else if (res.failure === "network") showToast(t("common:errors.network"), "error");
      else showToast(t("routines:toast.action_failed"), "error");
    } finally {
      togglingIds.delete(r.id);
    }
  }

  async function runRoutineNow(r?: ListedRoutine): Promise<void> {
    const id = r ? r.id : selectedRoutineId.value;
    if (!id) return;
    routinesBusy.value = true;
    const res = await api.runNow(id);
    if (res.ok) {
      const d = res.value;
      if ("skipped" in d && d.skipped)
        showToast(
          t("routines:toast.not_started", {
            reason: runReason(d.reason) || t("routines:toast.not_started_cap"),
          }),
          "info",
        );
      else showToast(t("routines:toast.run_started"));
      setTimeout(() => {
        if (selectedRoutineId.value !== null) void loadRuns(selectedRoutineId.value);
        void loadRoutines();
      }, 800);
    } else if (res.failure === "network") showToast(t("common:errors.network"), "error");
    else showToast(res.detail || t("routines:toast.run_failed"), "error");
    routinesBusy.value = false;
  }

  function applyToWebhook(patch: Partial<ListedRoutine>): void {
    const id = selectedRoutineId.value;
    const target = routines.value.find((x) => x.id === id);
    if (target) Object.assign(target, patch);
  }
  function webhookUrl(): string {
    if (!selectedRoutineId.value) return "";
    return `${window.location.origin}/api/webhooks/routines/${selectedRoutineId.value}`;
  }
  async function rotateWebhook(): Promise<void> {
    const id = selectedRoutineId.value;
    if (!id || webhookBusy.value) return;
    webhookBusy.value = true;
    const res = await api.rotateWebhook(id);
    if (res.ok) {
      webhookSecret.value = res.value.secret || null;
      webhookEnabled.value = true;
      applyToWebhook({ webhook_enabled: true, webhook_has_secret: true });
      showToast(t("routines:toast.webhook_on"));
    } else if (res.failure === "network") showToast(t("common:errors.network"), "error");
    else showToast(t("routines:toast.webhook_on_failed"), "error");
    webhookBusy.value = false;
  }
  async function disableWebhook(): Promise<void> {
    const id = selectedRoutineId.value;
    if (!id || webhookBusy.value) return;
    webhookBusy.value = true;
    const res = await api.disableWebhook(id);
    if (res.ok) {
      webhookEnabled.value = false;
      webhookSecret.value = null;
      applyToWebhook({ webhook_enabled: false });
      showToast(t("routines:toast.webhook_off"));
    } else if (res.failure === "network") showToast(t("common:errors.network"), "error");
    else showToast(t("routines:toast.webhook_off_failed"), "error");
    webhookBusy.value = false;
  }
  async function saveWebhookFilter(opts?: { silent?: boolean }): Promise<void> {
    const silent = !!(opts && opts.silent);
    const id = selectedRoutineId.value;
    if (!id || webhookBusy.value) return;
    webhookBusy.value = true;
    webhookFilterForm.value.events = String(webhookEventsInput.value || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s);
    const res = await api.setWebhookFilter(id, { ...webhookFilterForm.value });
    if (res.ok) {
      applyToWebhook({ webhook_filter: { ...webhookFilterForm.value } });
      if (!silent) showToast(t("routines:toast.webhook_saved"));
    } else if (res.failure === "network") showToast(t("common:errors.network"), "error");
    else showToast(res.detail || t("routines:toast.webhook_save_failed"), "error");
    webhookBusy.value = false;
  }
  async function copyWebhookText(text: string | null): Promise<void> {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showToast(t("routines:toast.copied"));
    } catch (err) {
      log.debug("[routines] clipboard write refused", err);
      showToast(t("routines:toast.copy_failed"), "error");
    }
  }

  function runStopping(run: RoutineRun | null | undefined): boolean {
    return !!run && stoppingRunIds.value.has(run.id);
  }
  function markStopping(id: number, active: boolean): void {
    const s = new Set(stoppingRunIds.value);
    if (active) s.add(id);
    else s.delete(id);
    stoppingRunIds.value = s;
  }
  async function stopRoutineRun(run: RoutineRun): Promise<void> {
    const rid = (run && run.routine_id) || selectedRoutineId.value;
    if (!rid || !run || !isActiveRun(run.status) || runStopping(run)) return;
    markStopping(run.id, true);
    const res = await api.stopRun(rid, run.id);
    if (res.ok) {
      const d = res.value;
      if (d.stopping) showToast(t("routines:toast.stop_requested"));
      else if (d.status === "cancelled" && run.status === "waiting")
        showToast(t("routines:toast.wait_cancelled"));
      else if (d.status === "cancelled") showToast(t("routines:toast.stopped_dead"));
      else showToast(t("routines:toast.already_finished"), "info");
      setTimeout(() => {
        void loadRuns(rid);
        void loadRoutines();
      }, 800);
    } else {
      markStopping(run.id, false);
      const key: TextKey = res.failure === "network" ? "common:errors.network" : "routines:toast.stop_failed";
      showToast(t(key), "error");
    }
  }
  function stopActiveRun(): void {
    const run = routineRuns.value.find((r) => isActiveRun(r.status));
    if (run) void stopRoutineRun(run);
  }

  async function loadRuns(routineId: number | null): Promise<void> {
    if (!routineId) return;
    routineRunsLoading.value = true;
    const listed = await api.runs(routineId, 50);
    if (listed.ok) {
      if (selectedRoutineId.value !== routineId) {
        routineRunsLoading.value = false;
        return;
      }
      routineRuns.value = listed.items;
      if (stoppingRunIds.value.size) {
        const stillStopping = new Set<number>();
        for (const r of routineRuns.value)
          if (isActiveRun(r.status) && stoppingRunIds.value.has(r.id)) stillStopping.add(r.id);
        stoppingRunIds.value = stillStopping;
      }
    }
    routineRunsLoading.value = false;
    if (runsTimer) {
      clearTimeout(runsTimer);
      runsTimer = null;
    }
    const hasRunning = routineRuns.value.some((r) => isActiveRun(r.status));
    if (
      hasRunning &&
      selectedRoutineId.value === routineId &&
      currentView.value === "routines" &&
      routineEditMode.value === "edit" &&
      !document.hidden
    ) {
      runsTimer = setTimeout(() => void loadRuns(routineId), 3000);
    }
  }

  const anyRunActive = computed(() => routineRuns.value.some((r) => isActiveRun(r.status)));
  const activeRunStopping = computed(() =>
    routineRuns.value.some((r) => isActiveRun(r.status) && stoppingRunIds.value.has(r.id)),
  );
  function toggleRunExpand(id: number): void {
    expandedRunId.value = expandedRunId.value === id ? null : id;
  }
  async function copyRunDetail(run: RoutineRun): Promise<void> {
    const text = restaurerMarqueursTour(runDetailTextOf(run));
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showToast(t("routines:toast.response_copied"));
    } catch (err) {
      log.debug("[routines] clipboard write refused", err);
      showToast(t("routines:toast.copy_failed"), "error");
    }
  }
  async function openRunFile(path: string): Promise<void> {
    if (!path) return;
    if (!ctx.openFile) {
      showToast(t("routines:toast.editor_unavailable"), "error");
      return;
    }
    if (!(await confirmDiscard())) return;
    closeRoutinesPage();
    try {
      ctx.openFile(path);
    } catch (err) {
      log.warn("[routines] open file failed", err);
      showToast(t("routines:toast.open_failed"), "error");
    }
  }

  return {
    routinesLoading,
    routinesBusy,
    routinesError,
    routines,
    routineEditMode,
    selectedRoutineId,
    routineForm,
    routineEditTab,
    deleteArmed,
    sortMode,
    sortModes: SORT_MODES,
    sortedRoutines,
    slots,
    routinesAllowed,
    publicWebhooks,
    builtinEngineLabel,
    waitMaxMinutes,
    agenda,
    waitingSoon,
    editedWaitsAt,
    nextRunOf,
    routineDirty,
    routineEditTabs: EDIT_TABS,
    routineIsEditing,
    ROUTINE_KEEP_MAX: KEEP_CAP,
    ROUTINE_NOTIFY_MODES: NOTIFY_MODES,
    routineRuns,
    routineRunsLoading,
    expandedRunId,
    anyRunActive,
    activeRunStopping,
    schedule,
    builtCron,
    scheduleSummary,
    weekdayChips: WEEKDAY_CHIPS,
    toggleWeekday,
    isWeekday,
    openRoutinesPage,
    closeRoutinesPage,
    loadRoutines,
    startCreateRoutine,
    openRoutine,
    openLastResult,
    closeRoutineEditor: resetEditor,
    cancelRoutineEdit,
    saveRoutine,
    deleteRoutine,
    toggleRoutineEnabled,
    runRoutineNow,
    loadRuns,
    stopRoutineRun,
    stopActiveRun,
    runStopping,
    webhookEnabled,
    webhookSecret,
    webhookBusy,
    webhookFilterForm,
    webhookEventsInput,
    webhookUrl,
    rotateWebhook,
    disableWebhook,
    saveWebhookFilter,
    copyWebhookText,
    routineNameById,
    routineModelOptions,
    routineModelsUnavailable,
    onRoutineConnectorChange,
    isLocalCatOn,
    toggleRoutineLocalCat,
    isExternalOn,
    toggleRoutineExternal,
    routineSkills,
    noPersonalRoutineSkills,
    confirmDiscard,
    routineSkillsLoading,
    routineSkillsLoadedOk,
    reloadRoutineSkills,
    orphanRoutineSkills,
    routineSkillsCount,
    isRoutineSkillOn,
    toggleRoutineSkill,
    removeRoutineSkill,
    skillDomainBadge,
    routineSkillTree,
    isSkillExpanded,
    toggleSkillExpand,
    skillLeafLabel,
    runStatusClass: statusClass,
    fmtRunTime: formatRunTime,
    fmtDuration: formatDuration,
    cronReadable,
    mcpSummary: summarizeMcp,
    runStatusLabel: statusLabel,
    runDetailText: runDetailTextOf,
    fmtRelTime: formatRelativeTime,
    toggleRunExpand,
    runIsMarkdown,
    runIsTruncated,
    copyRunDetail,
    runPreviewText: runPreview,
    runFiles,
    fileBaseName,
    openRunFile,
    _release: (): void => {
      stopPolling();
      document.removeEventListener("visibilitychange", onForeground);
    },
  };
}

export type RoutinesSurface = ReturnType<typeof createRoutines>;
