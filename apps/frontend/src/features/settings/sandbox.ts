// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/sandbox.ts — Settings › Sandbox: state of the account's sandbox, transitions with a progress bar, network profile, disk space and snapshots, polled while the sandbox gets ready. */
import {
  schemaReponseBacMoi,
  schemaReponseChoixBac,
  schemaReponseInstantanes,
  schemaReponseQuotaFichiers,
} from "@elpis/contracts";
import type { Instantane } from "@elpis/contracts";
import type { Ref } from "vue";
import { z } from "zod";

import { log } from "../../platform/log";
import { failureMessage } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import { profileName } from "../../utils/network-profile";
import { snapshotName } from "../../utils/snapshot-name";
import { networkAccess } from "./network-access";
import type { SettingsContext, VueApi } from "./types";

const failureText = (): string => t("settings:sandbox.failure");

interface SandboxContainer {
  pending?: string;
  running?: boolean;
  exists?: boolean;
  container_name?: string;
  error?: string;
  [key: string]: unknown;
}
interface SandboxImage {
  status?: string;
  progress_msg?: string;
  elapsed_s?: number;
  error?: string;
  [key: string]: unknown;
}
export interface NetworkProfile {
  id: string;
  name: string;
  mode: string;
  description?: string;
  ips?: string[];
  domains?: string[];
  ports?: unknown[];
  block_lan?: boolean;
  block_host?: boolean;
  git_access?: string;
  git_servers?: string[];
  [key: string]: unknown;
}
interface SandboxState {
  user_mode: string;
  effective_mode: string;
  force_admin: boolean;
  daemon_ok: boolean;
  daemon_info: string;
  image: string;
  limits: {
    cpu_quota_pct?: number;
    memory_mb?: number;
    pids_max?: number;
    timeout_s?: number;
    [key: string]: unknown;
  };
  idle_kill_hours: number;
  container: SandboxContainer | null;
  stats: { cpu?: unknown; mem?: unknown; pids?: unknown; [key: string]: unknown } | null;
  image_status: SandboxImage | null;
  network_profile_id?: string;
  network_profiles?: NetworkProfile[];
  network_profile_locked?: boolean;
}
type SandboxSpace = z.infer<typeof schemaReponseQuotaFichiers>;

interface TransitionStep {
  label: string;
  target: number;
}
interface TransitionState {
  active: boolean;
  progress: number;
  label: string;
  error: string | null;
}

type SandboxTone = "ok" | "idle" | "busy" | "danger";
interface SandboxStatus {
  tone: SandboxTone;
  label: string;
  detail: string;
  action: "start" | "create" | null;
}

const STATUS_DOTS: Readonly<Record<SandboxTone, string>> = {
  ok: "bg-emerald-500",
  idle: "bg-slate-300",
  busy: "bg-blue-500",
  danger: "bg-red-500",
};
const unavailable = (): SandboxStatus => ({
  tone: "danger",
  label: t("settings:sandbox.state.unavailable"),
  detail: t("settings:sandbox.state.ask_admin"),
  action: null,
});

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const initialState = (): SandboxState => ({
  user_mode: "folder",
  effective_mode: "folder",
  force_admin: false,
  daemon_ok: true,
  daemon_info: "",
  image: "",
  limits: {},
  idle_kill_hours: 24,
  container: null,
  stats: null,
  image_status: null,
});

export function createSandbox(vue: VueApi, ctx: SettingsContext) {
  const { computed, nextTick, ref } = vue;
  const { showToast, openConfirm, http } = ctx;
  const sandboxState: Ref<SandboxState> = ref(initialState());
  const stateUnreadable = ref(false);
  const sandboxBusy = ref(false);
  const netMenuOpen = ref(false);
  const sandboxSpace: Ref<SandboxSpace | null> = ref(null);
  const sandboxSnapshots: Ref<Instantane[] | null> = ref(null);
  const sandboxSnapshotsMax = ref(0);
  const transitionState: Ref<TransitionState> = ref({
    active: false,
    progress: 0,
    label: "",
    error: null,
  });

  const activeNetProfile = computed(
    () =>
      (sandboxState.value.network_profiles ?? []).find(
        (p) => p.id === sandboxState.value.network_profile_id,
      ) ?? null,
  );
  const activeNetAccess = computed(() =>
    activeNetProfile.value ? networkAccess(activeNetProfile.value) : null,
  );

  /** One status for the whole panel; every failure reads "Indisponible", the cause stays in the server log. */
  const sandboxStatus = computed<SandboxStatus>(() => {
    const s = sandboxState.value;
    const c = s.container;
    const img = s.image_status;
    if (stateUnreadable.value) return unavailable();
    if (s.effective_mode !== "docker")
      return { tone: "busy", label: t("common:states.loading"), detail: "", action: null };
    if (!s.daemon_ok || c?.error || img?.status === "not_found" || img?.status === "error")
      return unavailable();
    if (img?.status === "loading" || c?.pending)
      return {
        tone: "busy",
        label: t("settings:sandbox.state.starting"),
        detail: t("settings:sandbox.state.up_to_a_minute"),
        action: null,
      };
    if (c?.running) return { tone: "ok", label: t("settings:sandbox.state.ready"), detail: "", action: null };
    return {
      tone: "idle",
      label: t("settings:sandbox.state.stopped"),
      detail: t("settings:sandbox.state.starts_on_use"),
      action: c?.exists ? "start" : "create",
    };
  });
  const sandboxDot = computed(() => STATUS_DOTS[sandboxStatus.value.tone]);

  // ── Network profile: home-made dropdown ──────────────────────────────────
  function netProfileMode(prof: NetworkProfile | null | undefined): string {
    if (!prof) return "";
    return t(
      prof.mode === "none"
        ? "settings:sandbox.net_mode.isolated"
        : prof.mode === "bridge"
          ? "settings:sandbox.net_mode.open"
          : "settings:sandbox.net_mode.filtered",
    );
  }
  const networkMenuOptions = (): HTMLElement[] =>
    Array.from(
      document.querySelector("[data-net-menu]")?.querySelectorAll<HTMLElement>('[role="option"]') ?? [],
    );

  function toggleNetMenu(): void {
    if (sandboxBusy.value || sandboxState.value.network_profile_locked) return;
    netMenuOpen.value = !netMenuOpen.value;
    if (!netMenuOpen.value) return;
    void nextTick(() => {
      const opts = networkMenuOptions();
      const current = opts.find((el) => el.getAttribute("aria-selected") === "true");
      (current ?? opts[0])?.focus();
    });
  }
  function pickNetProfile(id: string): void {
    netMenuOpen.value = false;
    if (id !== sandboxState.value.network_profile_id) void onChangeProfile(id);
  }
  /** Closes the menu and returns focus to the trigger (called by app.js's global Esc cascade). */
  function closeNetMenu(): void {
    netMenuOpen.value = false;
    document.querySelector<HTMLElement>("[data-net-menu] > div > button")?.focus();
  }
  function onNetMenuKeydown(e: KeyboardEvent): void {
    if (!netMenuOpen.value) return;
    const opts = networkMenuOptions();
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeNetMenu();
      return;
    }
    if (!opts.length) return;
    const current = opts.findIndex((el) => el === document.activeElement);
    const go = (i: number): void => {
      e.preventDefault();
      opts[(i + opts.length) % opts.length]?.focus();
    };
    if (e.key === "ArrowDown") go(current + 1);
    else if (e.key === "ArrowUp") go(current - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(opts.length - 1);
  }

  // ── Transitions ──────────────────────────────────────────────────────────
  /** Runs a long action behind a step bar; `action` gets `advance(i)` to jump to step i; a failure is logged and shown generically. */
  async function runTransition(
    steps: readonly TransitionStep[],
    action: (advance: (idx: number) => void) => Promise<void>,
  ): Promise<void> {
    transitionState.value = { active: true, progress: 0, label: steps[0]?.label || "", error: null };
    sandboxBusy.value = true;
    let progress = 0;
    let target = steps[0]?.target || 5;
    const timer = setInterval(() => {
      if (progress < target - 0.5) {
        progress += Math.max(0.3, (target - progress) * 0.08);
        transitionState.value.progress = Math.min(progress, target);
      }
    }, 80);
    const advance = (idx: number): void => {
      const s = steps[Math.min(idx, steps.length - 1)];
      if (!s) return;
      target = s.target;
      transitionState.value.label = s.label;
    };
    try {
      await action(advance);
      target = 100;
      progress = 100;
      advance(steps.length - 1);
      transitionState.value.progress = 100;
      await sleep(600);
    } catch (e) {
      log.warn("[sandbox] transition failed:", e);
      transitionState.value.error = failureText();
      await sleep(2500);
      throw e;
    } finally {
      clearInterval(timer);
      transitionState.value.active = false;
      sandboxBusy.value = false;
    }
  }

  /** Waits until a condition holds, re-reading the sandbox state. */
  async function waitFor(predicate: () => boolean, delayMs = 30000, intervalMs = 500): Promise<boolean> {
    const start = Date.now();
    while (Date.now() - start < delayMs) {
      await loadSandboxState();
      if (predicate()) return true;
      await sleep(intervalMs);
    }
    throw new Error("timed out waiting for the sandbox state");
  }

  /** Answer of `POST /api/sandbox/me` validated by the contract; `null` (bootstrap ignored) when it does not match. */
  function readChoice(body: unknown): z.infer<typeof schemaReponseChoixBac> | null {
    const parsed = schemaReponseChoixBac.safeParse(body);
    if (parsed.success) return parsed.data;
    log.warn("[sandbox] answer off contract: POST /api/sandbox/me", parsed.error.issues);
    return null;
  }

  /** A bootstrap that failed to start the container fails the transition. */
  function applyBootstrap(choice: z.infer<typeof schemaReponseChoixBac> | null): void {
    const error = choice?.bootstrap.container.error;
    if (error) throw new Error(error);
  }

  async function onChangeProfile(profileId: string): Promise<void> {
    if (sandboxBusy.value) return;
    if (sandboxState.value.network_profile_locked) return;
    if (profileId === sandboxState.value.network_profile_id) return;
    const next = (sandboxState.value.network_profiles ?? []).find((p) => p.id === profileId);
    const ok = await openConfirm(
      t("settings:sandbox.network_switch.title", { name: next ? profileName(next) : profileId }),
      t("settings:sandbox.network_switch.message"),
      false,
      t("settings:sandbox.network_switch.confirm"),
    );
    if (!ok) return;
    const steps: TransitionStep[] = [
      { label: t("settings:sandbox.step.saving_network"), target: 12 },
      { label: t("settings:sandbox.step.stopping"), target: 35 },
      { label: t("settings:sandbox.step.creating"), target: 60 },
      { label: t("settings:sandbox.state.starting"), target: 82 },
      { label: t("settings:sandbox.step.configuring_network"), target: 95 },
      { label: t("settings:sandbox.step.ready"), target: 100 },
    ];
    try {
      await runTransition(steps, async (advance) => {
        advance(0);
        const r = await http.request(
          "/api/sandbox/me",
          { method: "POST" },
          { json: { mode: "docker", network_profile_id: profileId }, schema: z.unknown() },
        );
        if (r.type !== "ok") throw new Error("POST /api/sandbox/me: " + r.type);
        applyBootstrap(readChoice(r.value));
        advance(1);
        await sleep(200);
        advance(2);
        await loadSandboxState();
        advance(3);
        await waitFor(() => !!sandboxState.value.container?.running, 30000, 500);
        advance(4);
        await sleep(200);
        advance(5);
      });
      showToast(t("settings:sandbox.network_switch.done", { name: next && profileName(next) }), "success");
    } catch {
      showToast(failureText(), "error");
      await loadSandboxState();
    }
  }

  // ── Polling while the container gets ready ─────────────────────────────
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let pollFailures = 0;

  function shouldPoll(): boolean {
    const s = sandboxState.value;
    if (s.effective_mode !== "docker") return false;
    if (!s.daemon_ok) return false;
    const imgStatus = s.image_status?.status;
    if (imgStatus === "loading") return true;
    const c = s.container;
    if (c?.pending) return true;
    if (c?.exists && !c.running) return false;
    if (!c || (!c.running && imgStatus === "loaded")) return true;
    return false;
  }

  function stopSandboxPolling(): void {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }
  /** Every 1.5 s, visible tab only, gives up after 20 consecutive failures. */
  function startPolling(): void {
    if (pollTimer) return;
    pollFailures = 0;
    pollTimer = setInterval(() => {
      void (async () => {
        if (!shouldPoll()) {
          stopSandboxPolling();
          return;
        }
        if (document.visibilityState !== "visible") return;
        const before = sandboxState.value;
        await loadSandboxState({ silent: true });
        if (sandboxState.value === before) {
          if (++pollFailures >= 20) stopSandboxPolling();
        } else {
          pollFailures = 0;
        }
      })();
    }, 1500);
  }

  async function loadSandboxState(opts: { silent?: boolean } = {}): Promise<void> {
    const r = await http.request("/api/sandbox/me", {}, { schema: schemaReponseBacMoi });
    if (r.type !== "ok") {
      if (!opts.silent) stateUnreadable.value = true;
      return;
    }
    const d = r.value;
    stateUnreadable.value = false;
    sandboxState.value = { ...d, idle_kill_hours: d.idle_kill_hours || 24, stats: d.stats ?? null };
    if (shouldPoll()) startPolling();
    else stopSandboxPolling();
  }

  /** GET answer validated by its contract schema; `null`, logged, when it is missing or off contract. */
  async function readChecked<T>(url: string, schema: z.ZodType<T>): Promise<T | null> {
    const r = await http.request(url, {}, { schema });
    return r.type === "ok" ? r.value : null;
  }

  /** Disk space and snapshot list of the tab; a row whose answer is missing stays hidden. */
  async function loadSpaceAndSnapshots(): Promise<void> {
    const [space, list] = await Promise.all([
      readChecked("/api/sandbox/quota", schemaReponseQuotaFichiers),
      readChecked("/api/sandbox/snapshots", schemaReponseInstantanes),
    ]);
    sandboxSpace.value = space;
    sandboxSnapshots.value = list ? list.items : null;
    sandboxSnapshotsMax.value = list ? list.max : 0;
  }

  async function loadSandboxTab(): Promise<void> {
    await Promise.all([loadSandboxState(), loadSpaceAndSnapshots()]);
  }

  async function deleteSandboxSnapshot(snap: Instantane): Promise<void> {
    const ok = await openConfirm(
      t("settings:sandbox.snapshot_delete.title", { name: snapshotName(snap) }),
      t("settings:sandbox.snapshot_delete.message"),
      true,
      t("common:actions.delete"),
    );
    if (!ok) return;
    const r = await http.request("/api/sandbox/snapshots/" + encodeURIComponent(snap.id), {
      method: "DELETE",
    });
    if (r.type === "ok") showToast(t("settings:sandbox.snapshot_delete.done"), "success");
    else {
      const message = failureMessage(r, failureText());
      if (message !== null) showToast(message, "error");
    }
    await loadSpaceAndSnapshots();
  }

  async function changeSandboxMode(_mode?: string): Promise<void> {
    if (sandboxBusy.value) return;
    const mode = "docker";
    const steps: TransitionStep[] = [
      { label: t("settings:sandbox.step.saving"), target: 12 },
      { label: t("settings:sandbox.step.preparing"), target: 35 },
      { label: t("settings:sandbox.step.creating"), target: 60 },
      { label: t("settings:sandbox.state.starting"), target: 80 },
      { label: t("settings:sandbox.step.configuring_network"), target: 92 },
      { label: t("settings:sandbox.step.ready"), target: 100 },
    ];
    try {
      await runTransition(steps, async (advance) => {
        advance(0);
        const r = await http.request(
          "/api/sandbox/me",
          { method: "POST" },
          { json: { mode }, schema: z.unknown() },
        );
        if (r.type !== "ok") throw new Error("POST /api/sandbox/me: " + r.type);
        const choice = readChoice(r.value);
        applyBootstrap(choice);
        sandboxState.value.user_mode = mode;
        sandboxState.value.effective_mode = "docker";
        if (choice?.bootstrap.image_status?.status === "loading") {
          advance(1);
          await waitFor(() => sandboxState.value.image_status?.status === "loaded", 60000, 1000);
        }
        advance(2);
        await loadSandboxState();
        advance(3);
        await waitFor(() => !!sandboxState.value.container?.running, 30000, 500);
        advance(4);
        await sleep(200);
        advance(5);
      });
      showToast(t("settings:sandbox.ready_toast"), "success");
    } catch {
      showToast(failureText(), "error");
      await loadSandboxState();
    }
  }

  /** Restarting recreates the sandbox from scratch: running programs stop, the working folder stays. */
  async function restartSandboxContainer(intent = "restart"): Promise<void> {
    const restarting = intent !== "start";
    const ok = await openConfirm(
      t(restarting ? "settings:sandbox.restart.confirm_title" : "settings:sandbox.start_confirm_title"),
      t(restarting ? "settings:sandbox.restart.confirm_message" : "settings:sandbox.start_confirm_message"),
      false,
      t(restarting ? "settings:sandbox.restart.button" : "settings:sandbox.start"),
    );
    if (!ok) return;
    const steps: TransitionStep[] = restarting
      ? [
          { label: t("settings:sandbox.step.stopping"), target: 35 },
          { label: t("settings:sandbox.step.restarting"), target: 80 },
          { label: t("settings:sandbox.step.ready"), target: 100 },
        ]
      : [
          { label: t("settings:sandbox.state.starting"), target: 45 },
          { label: t("settings:sandbox.step.configuring_network"), target: 85 },
          { label: t("settings:sandbox.step.ready"), target: 100 },
        ];
    try {
      await runTransition(steps, async (advance) => {
        advance(0);
        const r = await http.request("/api/sandbox/me/restart", { method: "POST" });
        if (r.type !== "ok") throw new Error("POST /api/sandbox/me/restart: " + r.type);
        advance(steps.length - 2);
        await loadSandboxState();
      });
      showToast(t(restarting ? "settings:sandbox.restart.done" : "settings:sandbox.start_done"), "success");
    } catch {
      showToast(failureText(), "error");
    }
  }

  return {
    sandboxState,
    sandboxBusy,
    sandboxStatus,
    sandboxDot,
    sandboxSpace,
    sandboxSnapshots,
    sandboxSnapshotsMax,
    transitionState,
    activeNetProfile,
    activeNetAccess,
    netMenuOpen,
    toggleNetMenu,
    pickNetProfile,
    onNetMenuKeydown,
    closeNetMenu,
    netProfileMode,
    onChangeProfile,
    loadSandboxState,
    loadSandboxTab,
    loadSpaceAndSnapshots,
    deleteSandboxSnapshot,
    changeSandboxMode,
    restartSandboxContainer,
    stopSandboxPolling,
  };
}
