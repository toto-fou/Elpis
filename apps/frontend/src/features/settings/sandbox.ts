// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/sandbox.ts — the account's sandbox, for Settings › Sandbox and the `/sandbox` command: state, transitions with a progress bar, network profile, disk space and snapshots, polled while the sandbox gets ready. */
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
import { reportFailure } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import { profileName } from "../../utils/network-profile";
import { snapshotName } from "../../utils/snapshot-name";
import { onGenerationChange } from "../auth/session-guard";
import { networkAccess } from "./network-access";
import type { SettingsContext, VueApi } from "./types";

const failureText = (): string => t("settings:sandbox.failure");
/** The toasts of a transition take each other's place. */
const TRANSITION_TOAST = "sandbox-transition";

export type NetworkProfile = z.infer<typeof schemaReponseBacMoi>["network_profiles"][number];
/** Answer of `GET /api/sandbox/me`; empty until it is read. */
type SandboxState = Partial<z.infer<typeof schemaReponseBacMoi>>;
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

const noTransition = (): TransitionState => ({ active: false, progress: 0, label: "", error: null });
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function createSandbox(vue: VueApi, ctx: SettingsContext, showSettingsModal: Readonly<Ref<boolean>>) {
  const { computed, nextTick, ref } = vue;
  const { showToast, openConfirm, http } = ctx;
  const sandboxState: Ref<SandboxState> = ref({});
  const stateUnreadable = ref(false);
  const netMenuOpen = ref(false);
  const sandboxSpace: Ref<SandboxSpace | null> = ref(null);
  const sandboxSnapshots: Ref<Instantane[] | null> = ref(null);
  const sandboxSnapshotsMax = ref(0);
  const transitionState: Ref<TransitionState> = ref(noTransition());
  // Logout or another account: nothing of the previous one stays, and its transition ends without a word.
  onGenerationChange(http.session, () => {
    sandboxState.value = {};
    stateUnreadable.value = false;
    sandboxSpace.value = sandboxSnapshots.value = null;
    transitionState.value = noTransition();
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
    if (transitionState.value.active || sandboxState.value.network_profile_locked) return;
    netMenuOpen.value = !netMenuOpen.value;
    if (!netMenuOpen.value) return;
    void nextTick(() => {
      const opts = networkMenuOptions();
      const current = opts.find((el) => el.getAttribute("aria-selected") === "true");
      (current ?? opts[0])?.focus();
    });
  }
  /** Closes the menu and returns focus to the trigger (called by the Escape cascade of app/root/keyboard.ts). */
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
  /** Runs a long action behind a step bar, or a toast when Settings are closed, then says its end; `action` gets `advance(i)` to jump to step i; a failure is logged and shown generically. */
  async function runTransition(
    steps: readonly TransitionStep[],
    done: string,
    action: (advance: (idx: number) => void) => Promise<void>,
  ): Promise<void> {
    const isBarShown = showSettingsModal.value;
    const label = steps[0]?.label || "";
    transitionState.value = { ...noTransition(), active: true, label };
    const own = transitionState.value;
    if (!isBarShown) showToast(label, "info", { key: TRANSITION_TOAST, duration: 600_000 });
    let progress = 0;
    let target = steps[0]?.target || 5;
    const timer = setInterval(() => {
      if (progress < target - 0.5) {
        progress += Math.max(0.3, (target - progress) * 0.08);
        own.progress = Math.min(progress, target);
      }
    }, 80);
    const advance = (idx: number): void => {
      const s = steps[idx];
      if (!s) return;
      target = s.target;
      own.label = s.label;
    };
    try {
      await action(advance);
      progress = 100;
      Object.assign(own, { progress, label: t("settings:sandbox.step.ready") });
      if (isBarShown) await sleep(600);
    } catch (e) {
      log.warn("[sandbox] transition failed:", e);
      own.error = failureText();
      if (isBarShown) await sleep(2500);
    }
    clearInterval(timer);
    own.active = false;
    if (own !== transitionState.value) return;
    showToast(own.error ?? done, own.error ? "error" : "success", { key: TRANSITION_TOAST });
    if (own.error) await loadSandboxState();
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

  /** Asks, then changes the network of the account. The one in use is read again first: another page may have changed it. */
  async function pickNetProfile(profileId: string): Promise<void> {
    netMenuOpen.value = false;
    if (transitionState.value.active) return;
    if (sandboxState.value.network_profile_locked) return;
    const next = (sandboxState.value.network_profiles ?? []).find((p) => p.id === profileId);
    const name = next ? profileName(next) : profileId;
    const done = t("settings:sandbox.network_switch.done", { name });
    const isUsed = (): boolean => profileId === sandboxState.value.network_profile_id;
    if (isUsed()) {
      await loadSandboxState();
      if (stateUnreadable.value) return showToast(failureText(), "error");
      if (isUsed()) return showToast(done, "info");
    }
    const ok = await openConfirm(
      t("settings:sandbox.network_switch.title", { name }),
      t("settings:sandbox.network_switch.message"),
      false,
      t("settings:sandbox.network_switch.confirm"),
    );
    if (!ok) return;
    const steps = [{ label: t("settings:sandbox.step.saving_network"), target: 95 }];
    await runTransition(steps, done, async () => {
      const r = await http.post(
        "/api/sandbox/me",
        { mode: "docker", network_profile_id: profileId },
        z.unknown(),
      );
      if (r.type !== "ok") throw new Error("POST /api/sandbox/me: " + r.type);
      applyBootstrap(readChoice(r.value));
      await loadSandboxState();
      if (!isUsed()) throw new Error("POST /api/sandbox/me: choice not kept");
    });
  }

  // ── Polling while the container gets ready, Settings open ───────────────
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let pollFailures = 0;

  function shouldPoll(): boolean {
    if (!showSettingsModal.value) return false;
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

  function stopPolling(): void {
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
          stopPolling();
          return;
        }
        if (document.visibilityState !== "visible") return;
        const before = sandboxState.value;
        await loadSandboxState({ silent: true });
        if (sandboxState.value === before) {
          if (++pollFailures >= 20) stopPolling();
        } else {
          pollFailures = 0;
        }
      })();
    }, 1500);
  }

  async function loadSandboxState(opts: { silent?: boolean } = {}): Promise<void> {
    const r = await http.get("/api/sandbox/me", schemaReponseBacMoi);
    if (r.type !== "ok") {
      // The session has changed: the answer was for the previous account.
      if (!opts.silent && r.type !== "stale" && r.type !== "expired") stateUnreadable.value = true;
      return;
    }
    stateUnreadable.value = false;
    sandboxState.value = r.value;
    if (shouldPoll()) startPolling();
  }

  /** GET answer validated by its contract schema; `null`, logged, when it is missing or off contract. */
  async function readChecked<T>(url: string, schema: z.ZodType<T>): Promise<T | null> {
    const r = await http.get(url, schema);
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
    const r = await http.delete("/api/sandbox/snapshots/" + encodeURIComponent(snap.id));
    if (r.type === "ok") showToast(t("settings:sandbox.snapshot_delete.done"), "success");
    else reportFailure(showToast, r, failureText());
    await loadSpaceAndSnapshots();
  }

  async function changeSandboxMode(): Promise<void> {
    if (transitionState.value.active) return;
    const mode = "docker";
    const steps: TransitionStep[] = [
      { label: t("settings:sandbox.step.saving"), target: 12 },
      { label: t("settings:sandbox.step.preparing"), target: 35 },
      { label: t("settings:sandbox.step.creating"), target: 60 },
      { label: t("settings:sandbox.state.starting"), target: 80 },
      { label: t("settings:sandbox.step.configuring_network"), target: 92 },
    ];
    await runTransition(steps, t("settings:sandbox.ready_toast"), async (advance) => {
      const r = await http.post("/api/sandbox/me", { mode }, z.unknown());
      if (r.type !== "ok") throw new Error("POST /api/sandbox/me: " + r.type);
      const choice = readChoice(r.value);
      applyBootstrap(choice);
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
    });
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
      ? [{ label: t("settings:sandbox.step.restarting"), target: 80 }]
      : [
          { label: t("settings:sandbox.state.starting"), target: 45 },
          { label: t("settings:sandbox.step.configuring_network"), target: 85 },
        ];
    const done = t(restarting ? "settings:sandbox.restart.done" : "settings:sandbox.start_done");
    await runTransition(steps, done, async (advance) => {
      const r = await http.post("/api/sandbox/me/restart");
      if (r.type !== "ok") throw new Error("POST /api/sandbox/me/restart: " + r.type);
      advance(steps.length - 1);
      await loadSandboxState();
    });
  }

  return {
    sandboxState,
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
    loadSandboxState,
    loadSandboxTab,
    loadSpaceAndSnapshots,
    deleteSandboxSnapshot,
    changeSandboxMode,
    restartSandboxContainer,
  };
}
