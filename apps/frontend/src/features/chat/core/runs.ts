// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/runs.ts — background runs (ported from `app-chat.js`): live run pills, polling follow of a non-replayable run, detaching on leaving a conversation, re-attaching to a running run's log. */
import { recordedRun } from "@elpis/common/thread-runs";
import { schemaResumeReveil } from "@elpis/contracts";
import type { ResumeReveil } from "@elpis/contracts";
import { readLocal, writeLocal } from "../../../platform/browser-storage";
import { t } from "../../../platform/i18n";
import { safely, log } from "../../../platform/log";
import { nextTick, watch } from "vue";
import { z } from "zod";

import { readNdjson } from "../../../platform/streams/ndjson";
import type { SessionManager } from "../../auth/session";
import type { ChatRunData } from "../../auth/system-sse";
import { failedChat } from "../history/opening";
import { StreamTracker } from "../stream-tracker";
import { assistantBubble } from "./generation.ts";
import type { ReadRun } from "./state.ts";
import type { ChatCore, GenerationStatus } from "./links.ts";
import type { StreamData } from "./types.ts";

/** Safety net under the `chat_run` events. */
const ACTIVE_POLL_MS = 30_000;
/** Last run whose end was watched or announced by a page of this browser. */
const SEEN_KEY = "elpis.seen_run";
/** Time left to the page that has the focus to say it watched the end. */
const SEEN_WAIT_MS = 300;
const TRACKING_POLL_MS = 4000;
const TRACKING_MAX_TURNS = 5400;
const TRACKING_MAX_FAILURES = 15;

const schemaBody = z.unknown();

export function createRuns(c: ChatCore, session: SessionManager) {
  const { r, ctx, e, f, l } = c;
  let runsTimer: ReturnType<typeof setTimeout> | null = null;
  let trackingTimer: ReturnType<typeof setTimeout> | null = null;
  let trackingTurns = 0;
  let trackingFailures = 0;
  const isShown = (id: string): boolean => String(r.currentChatId.value || "") === id;

  function markRunActive(chatId: unknown): void {
    const id = String(chatId || "");
    if (!id || id.startsWith("__")) return;
    if (!e.activeRunIds.value.includes(id)) e.activeRunIds.value = e.activeRunIds.value.concat([id]);
    schedulePolling();
  }

  function markRunDone(chatId: unknown): void {
    const id = String(chatId || "");
    if (e.activeRunIds.value.includes(id))
      e.activeRunIds.value = e.activeRunIds.value.filter((x) => x !== id);
  }

  function schedulePolling(): void {
    if (runsTimer || !e.activeRunIds.value.length) return;
    runsTimer = setTimeout(() => {
      runsTimer = null;
      void refreshActiveRuns();
    }, ACTIVE_POLL_MS);
  }

  /** Announces the end of a run once per browser; not when a page with the focus shows its chat. */
  function announceEnd(id: string, runId: string, failed: boolean): void {
    const onScreen = isShown(id) && r.currentView.value === "chat";
    const announce = (): void => {
      if (!r.user.value || (runId && readLocal(SEEN_KEY) === runId)) return;
      if (runId) writeLocal(SEEN_KEY, runId);
      if (onScreen && document.hasFocus()) return;
      const title = e.chats.value.find((x) => String(x.id) === id)?.title ?? "";
      ctx.notifyChatEnd?.(id, { title, failed, onScreen });
    };
    if (document.hasFocus()) announce();
    else setTimeout(announce, SEEN_WAIT_MS);
  }

  let reading: Promise<void> = Promise.resolve();

  /** Reads the thread on screen again, after a read already under way, unless `known`; a message sent or edited meanwhile is left alone. */
  function readThread(id: string, known = (): boolean => false): Promise<void> {
    return (reading = reading.then(() =>
      isShown(id) && !r.isStreaming.value && !l.isEditing() && !known()
        ? l.loadChat(id, { force: true })
        : undefined,
    ));
  }

  let heard = 0;

  /** A run of the account starts or ends, here or elsewhere: list up to date, end announced, thread on screen caught up. */
  function onChatRun({ chat_id: id, run_id: runId, status, origin }: ChatRunData): void {
    const run = recordedRun(runId);
    heard++;
    if (status === "started") {
      markRunActive(id);
      // An archived chat that gets a message is active again.
      if (!e.chats.value.some((c) => String(c.id) === id && !c["archived"])) void l.loadChatsList();
    } else {
      if ((isShown(id) || e.activeRunIds.value.includes(id)) && status !== "cancelled")
        announceEnd(id, runId, status === "error");
      markRunDone(id);
      // The page that reads the run reads the list again at the end of its stream.
      if (!isShown(id) || !f.knownRuns.has(run)) void l.loadChatsList();
    }
    // A failed run leaves no answer to read. A wake-up has its own event, followed with the background tasks.
    const known = (): boolean =>
      status === "started" || status === "error" ? f.knownRuns.has(run) : !!f.knownRuns.get(run);
    if (origin === "user" && isShown(id)) void readThread(id, known);
  }

  /** Last turn the thread was read again for: one it does not carry is not looked for twice. */
  let looked = "";

  /** Page back on screen, or event stream found again: the thread on screen catches up with what it missed. */
  async function resync(): Promise<void> {
    const id = String(r.currentChatId.value || "");
    if (!id || !r.user.value || r.isStreaming.value) return;
    const st = await readStatus(id);
    if (!st) return;
    const { generation_running: running, last_run_id: last = "" } = st;
    const missed = last !== looked && !!last && !f.knownRuns.has(last);
    if (missed) looked = last;
    if (running || missed || failedChat.value === id) await readThread(id);
  }

  async function readStatus(id: string): Promise<GenerationStatus | null> {
    const rep = await ctx.http.get("/api/chat/" + encodeURIComponent(id) + "/generation-status", schemaBody);
    return rep.type === "ok" && rep.value && typeof rep.value === "object" ? rep.value : null;
  }

  // A run that leaves the list while its conversation is not displayed: its end event was missed.
  async function refreshActiveRuns(): Promise<void> {
    if (!r.user.value) return;
    let ids: string[] | null = null;
    const before = heard;
    const rep = await ctx.http.get("/api/chats/active-runs", schemaBody);
    // A run started or ended meanwhile: this list may be older.
    if (before !== heard) return refreshActiveRuns();
    if (rep.type === "ok") {
      const d = rep.value;
      const raw = d && typeof d === "object" ? (d as { chat_ids?: unknown }).chat_ids : null;
      if (Array.isArray(raw)) ids = raw.map(String);
    }
    if (ids === null) {
      schedulePolling();
      return;
    }
    const live = ids;
    const shown = String(r.currentChatId.value || "");
    const finished = e.activeRunIds.value.filter(
      (id) => !live.includes(id) && !(id === shown && r.isStreaming.value),
    );
    const keep = shown && r.isStreaming.value && e.activeRunIds.value.includes(shown) ? [shown] : [];
    e.activeRunIds.value = Array.from(new Set(live.concat(keep)));
    if (finished.length) {
      safely("[chat] chat list refresh failed", () => void l.loadChatsList());
      for (const id of finished) if (id !== shown) announceEnd(id, "", false);
    }
    schedulePolling();
  }

  watch(
    r.user,
    (u) => {
      if (u) void refreshActiveRuns();
    },
    { immediate: true },
  );
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !r.user.value) return;
    void refreshActiveRuns();
    void resync();
  });

  // Follow bubble: removed by search (it is no longer the last as soon as a message follows it).
  function setFollowBubble(on: boolean): void {
    const msgs = r.messages.value;
    const last = msgs.length ? msgs[msgs.length - 1] : null;
    if (on) {
      if (last && last.role === "assistant" && last._followBubble) return;
      msgs.push({
        role: "assistant",
        content: "",
        thinking: "",
        thinkingOpen: false,
        _statusLine: t("chat:core.status.generating"),
        _statusKind: "think",
        isStreaming: true,
        isError: false,
        errorMessage: "",
        isTruncated: false,
        _followBubble: true,
      });
    } else
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i]?._followBubble) msgs.splice(i, 1);
      }
  }

  function stopFollowRun(): void {
    if (trackingTimer) {
      clearTimeout(trackingTimer);
      trackingTimer = null;
    }
    trackingTurns = 0;
    trackingFailures = 0;
    const id = e.followedRunChatId.value;
    if (!id) return;
    e.followedRunChatId.value = null;
    markRunDone(id);
    if (String(r.currentChatId.value) === String(id)) setFollowBubble(false);
    // Without a local stream or controller, the "running" flag belongs to the follow: it can be lowered.
    if (r.isStreaming.value && !e.abortController.value) {
      r.isStreaming.value = false;
      e.isThinking.value = false;
      e.statusText.value = "";
    }
  }

  function showTracking(id: string): void {
    if (String(r.currentChatId.value) === id && !e.abortController.value) {
      setFollowBubble(true);
      r.isStreaming.value = true;
      f.streamingForChatId = id;
    }
  }

  // Probes the generation state and reloads the conversation at the end; no turn is ever replayed.
  function followRun(chatId: unknown, opts?: { silent?: boolean }): void {
    const id = String(chatId || "");
    if (!id) return;
    if (e.followedRunChatId.value === id) {
      showTracking(id);
      return;
    }
    stopFollowRun();
    e.followedRunChatId.value = id;
    markRunActive(id);
    showTracking(id);
    if (!opts?.silent) ctx.showToast(t("chat:core.runs.continues"), "info", { duration: 8000 });
    const turn = async (): Promise<void> => {
      trackingTimer = null;
      if (e.followedRunChatId.value !== id) return;
      if (++trackingTurns > TRACKING_MAX_TURNS) {
        stopFollowRun();
        return;
      }
      let inProgress: boolean | null = null;
      let vanished = false;
      const rep = await ctx.http.get(
        "/api/chat/" + encodeURIComponent(id) + "/generation-status",
        schemaBody,
      );
      if (rep.type === "ok") {
        const d = rep.value;
        if (d && typeof d === "object") inProgress = !!(d as GenerationStatus).generation_running;
      } else if (rep.type === "rejected" && rep.status === 404) vanished = true;
      if (e.followedRunChatId.value !== id) return;
      if (vanished) {
        stopFollowRun();
        return;
      }
      if (inProgress === null) {
        if (++trackingFailures >= TRACKING_MAX_FAILURES) {
          stopFollowRun();
          ctx.showToast(t("chat:core.runs.follow_lost"), "warning", { duration: 8000 });
          return;
        }
      } else trackingFailures = 0;
      if (inProgress === false) {
        stopFollowRun();
        if (String(r.currentChatId.value) === id && !r.isStreaming.value) {
          try {
            await l.loadChat(id, { force: true });
          } catch (err) {
            log.warn("[chat] chat reload after run failed", err);
          }
          ctx.showToast(t("chat:core.runs.done_updated"), "success", { duration: 5000 });
        } else {
          ctx.showToast(t("chat:core.runs.done_background"), "info", { duration: 5000 });
          safely("[chat] chat list refresh failed", () => void ctx.loadChatsList?.());
        }
        return;
      }
      trackingTimer = setTimeout(() => void turn(), TRACKING_POLL_MS);
    };
    trackingTimer = setTimeout(() => void turn(), TRACKING_POLL_MS);
  }

  function resetStreamState(): void {
    l.abandonStream({ body: true, thinking: true, narration: true });
    f.streamToolPhase = false;
    f.toolsExecutedThisTurn = false;
    f.pendingAskUser = null;
    l.resetDeltaStatus();
    if (f.ctxLive) l.clearLiveCtx();
    l.stopCompressionTick();
    e.compressionProgress.value = 0;
    e.compressionStatus.value = null;
    e.queueStatus.value = null;
  }

  /** Leaving the conversation that generates: reading stops, the run continues server-side. */
  function detachFromStream(): boolean {
    const run = f.currentRun;
    const id = f.streamingForChatId;
    if (e.followedRunChatId.value) setFollowBubble(false);
    if (!run || run.detached || !r.isStreaming.value) {
      if (r.isStreaming.value && !e.abortController.value) {
        r.isStreaming.value = false;
        e.isThinking.value = false;
        e.statusText.value = "";
      }
      return false;
    }
    run.detached = true;
    f.pendingReattach = null;
    f.activeGen++;
    if (run.posted) {
      markRunActive(id);
      e.abortController.value?.abort();
    }
    e.abortController.value = null;
    l.closeToolStreamsFor(id || null);
    resetStreamState();
    l.abandonStream({ shell: true });
    r.isStreaming.value = false;
    e.isThinking.value = false;
    e.reconnecting.value = false;
    e.statusText.value = "";
    e.pendingWrite.value = null;
    f.streamingForChatId = null;
    f.currentRun = null;
    return true;
  }

  async function reattachOrFollow(chatId: string, wake?: ResumeReveil): Promise<void> {
    const id = String(chatId || "");
    if (!id) return;
    const st = await readStatus(id);
    if (st) (st.generation_running ? markRunActive : markRunDone)(id);
    if (!isShown(id)) return;
    if (!st || !st.generation_running) {
      try {
        await l.loadChat(id, { force: true, noAttach: true });
      } catch (err) {
        log.warn("[chat] chat reload failed", err);
      }
      return;
    }
    if (st.resumable && st.run_id) await attachRun(id, st, wake);
    else followRun(id, { silent: true });
  }

  // Reconciles the thread (the database is in its pre-turn state), then places the question (already waking if known) and the turn bubble.
  function reconcileThread(st: GenerationStatus, wake?: ResumeReveil): void {
    const msgs = r.messages.value;
    const base = Math.max(0, Number(st.base_count) || 0);
    if (st.is_continue) {
      let li = -1;
      for (let i = msgs.length - 1; i >= 0; i--)
        if (msgs[i]?.role === "assistant") {
          li = i;
          break;
        }
      const cur = msgs[li];
      if (li >= 0 && cur)
        msgs[li] = Object.assign({}, cur, {
          isStreaming: true,
          isTruncated: false,
          isError: false,
          errorMessage: "",
          iterBudget: null,
        });
      else msgs.push(assistantBubble());
      return;
    }
    // Question already read with the thread: kept, with the images and files the log does not carry.
    const question = msgs[base - 1];
    const known = question?.role === "user" && (question.content ?? "").startsWith(st.user_message ?? "");
    const keep = base > 0 ? base - (known ? 0 : 1) : msgs.length;
    if (msgs.length > keep) msgs.splice(keep);
    if (st.user_message && !known)
      msgs.push(
        Object.assign({ role: "user", content: st.user_message }, wake ? { origin: "job_wake", wake } : {}),
      );
    msgs.push(assistantBubble());
  }

  /** Wake turn: the question asked in place of the user becomes a wake line. */
  function markWake(evt: unknown): void {
    const ev = (evt ?? {}) as { origin?: unknown; wake?: unknown; user_message?: unknown };
    if (ev.origin !== "job_wake") return;
    const wake = schemaResumeReveil.safeParse(ev.wake);
    const msgs = r.messages.value;
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m?.role !== "user") continue;
      if (typeof ev.user_message === "string" && m.content !== ev.user_message) return;
      msgs[i] = Object.assign({}, m, { origin: "job_wake" }, wake.success ? { wake: wake.data } : {});
      return;
    }
  }

  /** Re-attaches to the running run of the displayed conversation: replays its log at its events' times (server clock brought back to the client's), then follows live. */
  async function attachRun(
    chatId: unknown,
    st: GenerationStatus | null | undefined,
    wake?: ResumeReveil,
  ): Promise<boolean> {
    const id = String(chatId || "");
    if (!id || !st || !st.run_id) return false;
    if (String(r.currentChatId.value) !== id) return false;
    if (r.isStreaming.value && e.abortController.value) return false;
    if (String(e.followedRunChatId.value || "") === id) stopFollowRun();
    const mine = ++f.activeGen;
    const run: ReadRun = {
      id: st.run_id,
      known: f.knownRuns,
      gen: mine,
      chatId: id,
      posted: true,
      detached: false,
      attached: true,
      stopped: false,
    };
    f.currentRun = run;
    run.known.set(recordedRun(run.id), false);
    l.giveBack(id);
    resetStreamState();
    l.clearToolStreams();
    reconcileThread(st, wake);
    r.isStreaming.value = true;
    e.isThinking.value = true;
    e.statusText.value = "";
    r.isUserScrolling.value = false;
    f.streamingForChatId = id;
    const ctl = new AbortController();
    e.abortController.value = ctl;
    markRunActive(id);
    l.seedLiveCtx();
    const offset = typeof st.server_now === "number" ? Date.now() - st.server_now * 1000 : null;
    if (offset !== null && typeof st.started_at === "number")
      f.genStartMs = Math.min(Date.now(), st.started_at * 1000 + offset);
    void nextTick(() => l.scrollToBottom(true));

    let finalVu = false;
    let lost = false;
    f.replaying = true;
    try {
      const rep = await fetch(
        "/api/chat/" + encodeURIComponent(id) + "/run/events?run_id=" + encodeURIComponent(st.run_id),
        { signal: ctl.signal, credentials: "same-origin" },
      );
      if (rep.status === 401) {
        lost = true;
        try {
          await ctx.checkAuth?.();
        } catch (err) {
          log.warn("[chat] auth check after lost stream failed", err);
        }
      } else if (!rep.ok || !rep.body) lost = true;
      else {
        // An unknown or unreadable event, from an expired session or another chat, is never applied.
        const tracker = new StreamTracker({
          chatId: id,
          generation: session.generation,
          currentGeneration: () => session.generation,
          active: () => mine === f.activeGen,
        });
        for await (const evt of readNdjson(rep.body)) {
          const ev = tracker.receive(evt);
          if (mine !== f.activeGen) break;
          if (!ev) continue;
          const t = ev.type;
          if (t === "replay_done") {
            f.replaying = false;
            void nextTick(() => l.scrollToBottom(true));
            continue;
          }
          if (t === "run_started") {
            markWake(ev);
            continue;
          }
          if (t === "ping") continue;
          if (t === "run_end") break;
          if (t === "run_lost" || t === "session_expired") {
            lost = true;
            break;
          }
          if (t === "final") finalVu = true;
          f.replayInstant =
            f.replaying && offset !== null && typeof ev._t === "number" ? ev._t + offset : null;
          try {
            await l.handleStreamEvent(ev as unknown as StreamData);
          } catch (err) {
            log.error("[chat] reattach: event failed", err, t);
          } finally {
            f.replayInstant = null;
          }
        }
      }
    } catch (err) {
      if (!(err instanceof Error) || err.name !== "AbortError") lost = true;
    } finally {
      f.replaying = false;
      l.stopStreamFlush();
    }
    if (mine !== f.activeGen) return true;
    if (f.ctxLive) l.clearLiveCtx();
    l.abandonStream({ thinking: true, narration: true });
    e.abortController.value = null;
    e.pendingWrite.value = null;
    e.pendingApproval.value = null;
    f.streamingForChatId = null;
    if (f.currentRun === run) f.currentRun = null;
    r.isStreaming.value = false;
    e.isThinking.value = false;
    e.statusText.value = "";
    markRunDone(id);
    // End without `final`: the truth is in the database (a user Stop has already finalised the bubble).
    if ((lost || !finalVu) && !run.stopped && String(r.currentChatId.value) === id) {
      try {
        await l.loadChat(id, { force: true, noAttach: true });
      } catch (err) {
        log.warn("[chat] chat reload after stream failed", err);
      }
    } else if (finalVu)
      void nextTick(() => {
        if (r.user.value) void l.loadChatsList();
      });
    return true;
  }

  // Deleting a conversation that generates: the run stops first (foreground, followed or detached).
  function stopRunForChat(chatId: unknown): boolean {
    const id = String(chatId || "");
    if (!id || id.startsWith("__")) return false;
    if (r.isStreaming.value && String(f.streamingForChatId || "") === id) {
      l.stopGeneration();
      return true;
    }
    const tracker = String(e.followedRunChatId.value || "") === id;
    if (tracker || e.activeRunIds.value.includes(id)) {
      void ctx.http.post("/api/chat/cancel", { chat_id: id }).then((rep) => {
        if (rep.type !== "ok") log.warn("[chat] cancel before delete failed", rep.type);
      });
      if (tracker) stopFollowRun();
      markRunDone(id);
      return true;
    }
    return false;
  }

  function forgetRuns(): void {
    f.currentRun = null;
    f.streamingForChatId = null;
    e.activeRunIds.value = [];
    if (runsTimer) {
      clearTimeout(runsTimer);
      runsTimer = null;
    }
  }

  return {
    markRunActive,
    markRunDone,
    refreshActiveRuns,
    readThread,
    onChatRun,
    resync,
    setFollowBubble,
    stopFollowRun,
    followRun,
    detachFromStream,
    reattachOrFollow,
    attachRun,
    stopRunForChat,
    forgetRuns,
  };
}
