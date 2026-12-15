// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/generation.ts — generation turn (ported from `app-chat.js`): send, NDJSON stream read and followed, resumes (409, cut after tools), stop, continuation, "answer now", regeneration, live context gauge. */
import { schemaReponseNouveauChat } from "@elpis/contracts";
import { nextTick } from "vue";
import { z } from "zod";

import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";

import { fmtElapsed } from "../../../utils/pure-utils.ts";
import { readNdjson } from "../../../platform/streams/ndjson";
import type { SessionManager } from "../../auth/session";
import { StreamTracker } from "../stream-tracker";
import { endTurn } from "./turn-end.ts";
import type { ReadRun } from "./state.ts";
import { fmtTokens } from "./formats.ts";
import { WAITING_PHRASES } from "./waiting-phrase.ts";
import type { ChatCore } from "./links.ts";
import { captureSession } from "../../auth/session-guard";
import { keepForPersistence, projectForPersistence } from "./persistence.ts";
import { PRE_RENDER_CLEAR, STREAM_RENDER_CLEAR } from "./stream-render.ts";
import type { StreamData, ChatMessageData, Dict } from "./types.ts";

// Same markers as the server writes in the history (apps/core/src/turn): stored data, not interface text.
const IMAGE_STOPPED_MARKER = "[Génération d'image arrêtée]";
const GENERATION_INTERRUPTED_MARKER = "_(génération interrompue)_";
const RETRIES_MAX = 2;
const TITLE_REREAD_MS = 5000;
const RESUME_CLEAR: Readonly<Dict> = Object.freeze({
  isTruncated: false,
  toolLoopTruncated: false,
  toolLoopStats: null,
});

const isObject = (v: unknown): v is Dict => !!v && typeof v === "object" && !Array.isArray(v);
const wait = (ms: number): Promise<void> => new Promise((res) => setTimeout(res, ms));

/** Empty assistant bubble of a new turn. */
export function assistantBubble(): ChatMessageData {
  return {
    role: "assistant",
    content: "",
    thinking: "",
    thinkingOpen: false,
    _statusLine: "",
    isStreaming: true,
    isError: false,
    errorMessage: "",
    isTruncated: false,
  };
}

/** Resume markers only apply to the last bubble: the others are purged. */
export function dropStaleResumes(msgs: ChatMessageData[], except: number): void {
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    if (i !== except && m && m.role === "assistant" && (m.isTruncated || m.toolLoopTruncated))
      msgs[i] = Object.assign({}, m, RESUME_CLEAR);
  }
}

class Erreur401 extends Error {}

export function createGeneration(c: ChatCore, session: SessionManager) {
  const { r, ctx, e, f, l } = c;

  // The gauge only makes sense for the built-in engine, or a connector whose engine announces its window (llama.cpp, vLLM, SGLang).
  function ctxGaugeApplicable(): boolean {
    if (!e.selectedConnector.value) return true;
    const meta = e.selectedEngineMeta.value as { llamacpp?: unknown; context?: unknown } | null;
    return !!meta?.llamacpp || !!meta?.context;
  }

  function getCtxSize(): number {
    if (!ctxGaugeApplicable()) return 0;
    if (e.selectedConnector.value)
      return Number((e.selectedEngineMeta.value as { n_ctx?: unknown } | null)?.n_ctx) || 0;
    return Number(e.llmHealth.value?.props?.n_ctx) || 0;
  }

  function stopGenTicker(): void {
    if (f.genTicker) {
      clearInterval(f.genTicker);
      f.genTicker = null;
    }
  }

  function clearLiveCtx(): void {
    f.ctxLive = null;
    stopGenTicker();
    e.liveGen.value = null;
  }

  // Live line (run duration, tokens/s reported by the engine): reassigned only when the display changes.
  function startGenTicker(): void {
    stopGenTicker();
    const tic = (): void => {
      const live = f.ctxLive;
      if (!live) {
        stopGenTicker();
        e.liveGen.value = null;
        return;
      }
      const sec = Math.max(0, (Date.now() - f.genStartMs) / 1000);
      const raw = live.base;
      if (raw > 0) f.lastCtxUsed = raw;
      // Real occupancy, never capped to the window; the generating part is added to the last measured prompt.
      const used = live.total && raw > 0 ? raw : 0;
      const inProgress = used > 0 ? live.inProgress : 0;
      const suite = {
        model: e.selectedModel.value || "",
        sec,
        secLabel: fmtElapsed(sec, { live: true }),
        tokPerSec: live.rate === null ? null : Math.round(live.rate),
        ctxLabel:
          live.total > 0
            ? fmtTokens(used) +
              (inProgress > 0 ? " + " + fmtTokens(inProgress) : "") +
              " / " +
              fmtTokens(live.total)
            : "",
        pct: used > 0 ? Math.min(100, Math.round(((used + inProgress) / live.total) * 100)) : 0,
        part: used > 0 ? Math.min(1, (used + inProgress) / live.total) : 0,
      };
      const cur = e.liveGen.value;
      if (
        !cur ||
        cur.model !== suite.model ||
        cur.secLabel !== suite.secLabel ||
        cur.tokPerSec !== suite.tokPerSec ||
        cur.ctxLabel !== suite.ctxLabel ||
        cur.pct !== suite.pct ||
        cur.part !== suite.part
      )
        e.liveGen.value = suite;
    };
    tic();
    f.genTicker = setInterval(tic, 200);
  }

  // Base = last known real occupancy (no estimate); tokens the engine reports since are added as "generating".
  function seedLiveCtx(): void {
    const applicable = ctxGaugeApplicable();
    const health = e.llmHealth.value;
    const kv =
      applicable && !e.selectedConnector.value && health?.kvIsWindow !== false
        ? health?.kv_cache || null
        : null;
    const total = applicable ? getCtxSize() || kv?.total || 0 : 0;
    f.ctxLive = {
      base: f.lastCtxUsed > 0 ? f.lastCtxUsed : 0,
      inProgress: 0,
      call: 0,
      iter: null,
      rate: null,
      total,
    };
    f.genStartMs = Date.now();
    startGenTicker();
  }

  /** Creates the chat server-side if it does not exist (the armed plan mode is sealed in the same call). */
  async function ensureServerChat(source: string, run?: ReadRun): Promise<string | false> {
    if (r.currentChatId.value) return r.currentChatId.value;
    const res = await ctx.http.request(
      "/api/saved/chats/new",
      { method: "POST" },
      { json: { plan_mode: !!e.planMode.value }, schema: schemaReponseNouveauChat },
    );
    if (res.type !== "ok" || !res.value.id) return false;
    const id = res.value.id;
    const title =
      String(source || "")
        .substring(0, 60)
        .trim()
        .replace(/\n.*/s, "") || t("chat:page.sidebar.new_chat");
    if (!run || !run.detached) {
      r.currentChatId.value = id;
      e.currentChatTitle.value = title;
    }
    e.chats.value.unshift({ id, title, updated_at: Date.now() / 1000 });
    return id;
  }

  function activeServers(mcp: boolean): Dict[] {
    const active: Dict[] = [];
    if (!mcp) return active;
    const cats = Object.keys(e.localTools.value).filter((k) => e.localTools.value[k]);
    if (cats.length > 0)
      active.push({
        type: "stdio",
        name: "Outils Locaux",
        command: "DEFAULT_LOCAL_PYTHON",
        filter_categories: cats,
      });
    for (const s of e.manifestServers.value || [])
      if (s && e.manifestTools.value[s.name])
        active.push({ manifest: s.name, name: s.name, type: "manifest" });
    // Reference only: the server resolves URL and authentication from its store.
    for (const id of r.config.value.active_mcp_ids || []) {
      const srv = l.pinnedServers().find((s) => s.id === id);
      if (srv)
        active.push({ id: srv.id, name: srv.name, type: srv.type, ...(srv.shared ? { shared: true } : {}) });
    }
    return active;
  }

  function markError(p: Dict): void {
    const msgs = l.getStreamMsgs();
    const li = l.streamIdx(msgs);
    if (li >= 0 && msgs[li]?.role === "assistant")
      l.patch(li, { ...p, isStreaming: false, ...STREAM_RENDER_CLEAR });
  }

  /** Reply refused before the stream (business states, no retry); true if the turn is closed. */
  async function domainRefusal(rep: Response, imageGen: Dict | null): Promise<boolean> {
    if (rep.status === 429) {
      const msg = t("chat:core.generation.too_many_requests");
      const msgs = l.getStreamMsgs();
      const li = msgs.length - 1;
      if (li >= 0 && msgs[li]?.role === "assistant")
        l.patch(li, {
          isError: true,
          errorMessage: msg,
          errorKind: "account_busy",
          isStreaming: false,
          ...STREAM_RENDER_CLEAR,
        });
      ctx.showToast(msg, "info");
      return true;
    }
    if (rep.status === 409) {
      await refus409(rep, imageGen);
      return true;
    }
    if (imageGen && [400, 403, 404, 413, 503].includes(rep.status)) {
      let detail: unknown = null;
      try {
        const body: unknown = await rep.json();
        detail = isObject(body) ? body["detail"] : null;
      } catch (err) {
        log.debug("[chat] error body unreadable", err);
      }
      const codes: Readonly<Record<number, string>> = {
        403: "forbidden",
        413: "too_large",
        503: "unavailable",
      };
      const code = (isObject(detail) && detail["code"]) || codes[rep.status] || "invalid";
      const msg = typeof detail === "string" ? detail : String((isObject(detail) && detail["message"]) || "");
      markError({
        _imageErrorLive: true,
        image_error: { code, message: msg, retryable: rep.status === 503 },
        _imageProgress: null,
      });
      return true;
    }
    return false;
  }

  // 409: server unavailable (pair abandoned), generation already running (followed), other operation.
  async function refus409(rep: Response, imageGen: Dict | null): Promise<void> {
    let reason = "";
    let detail: unknown = null;
    try {
      const body: unknown = await rep.json();
      detail = isObject(body) ? body["detail"] : null;
      reason = typeof detail === "string" ? detail : String((isObject(detail) && detail["code"]) || "");
    } catch (err) {
      log.debug("[chat] error body unreadable", err);
    }
    if (reason === "engine_unavailable" && imageGen) {
      markError({
        _imageErrorLive: true,
        image_error: {
          code: "enhance",
          retryable: true,
          message: t("chat:core.generation.enhance_unavailable"),
        },
        _imageProgress: null,
      });
      return;
    }
    if (reason === "engine_unavailable") {
      const em = String(
        (isObject(detail) && detail["message"]) || t("chat:core.generation.server_unavailable"),
      );
      markError({
        isError: true,
        errorMessage: em + " " + t("chat:core.generation.pick_other_server"),
        errorKind: "unreachable",
      });
      ctx.showToast(em, "error");
      if (e.selectedConnector.value) {
        e.selectedConnector.value = "";
        try {
          localStorage.setItem("selected_connector", "");
        } catch (err) {
          log.debug("[chat] selected connector not stored", err);
        }
      }
      void l.loadLlmConnectors();
      void l.loadAvailableModels();
      return;
    }
    const inProgress = reason === "generation_running";
    const msg =
      reason === "compression_running"
        ? t("chat:core.generation.compaction_running")
        : inProgress
          ? t("chat:core.generation.already_running")
          : t("chat:core.generation.operation_running");
    markError({ isError: !inProgress, errorMessage: msg, ...(inProgress ? {} : { errorKind: "busy" }) });
    ctx.showToast(msg, "info");
    if (inProgress) {
      const sfc = String(f.streamingForChatId || "");
      l.followRun(r.currentChatId.value || (sfc.indexOf("__pending_") === 0 ? "" : sfc), { silent: true });
    }
  }

  function idFinal(): string {
    const sfc = String(f.streamingForChatId || "");
    return r.currentChatId.value || (sfc.indexOf("__pending_") === 0 ? "" : sfc);
  }

  // Never replay a turn whose tools ran, nor an image turn the server accepted.
  function networkFailure(err: unknown, mainServer: boolean, imageGen: Dict | null): void {
    // Text received but not yet poured stays in the bubble: reasoning and narration poured, body added.
    l.stopThinkFlush();
    l.stopPreContentFlush();
    l.stopStreamFlush();
    const rest = f.streamBuf;
    f.streamBuf = "";
    const msgs = l.getStreamMsgs();
    const li = l.streamIdx(msgs);
    const assistant = li >= 0 && msgs[li]?.role === "assistant";
    if (imageGen && !mainServer && assistant) {
      l.patch(li, {
        _imageErrorLive: true,
        image_error: { code: "engine", retryable: true, message: t("chat:core.generation.not_sent") },
        _imageProgress: null,
        isStreaming: false,
        ...STREAM_RENDER_CLEAR,
      });
      ctx.showToast(t("chat:core.generation.connection_error"), "error");
      return;
    }
    if (assistant)
      l.patch(li, {
        ...(rest ? { content: (msgs[li]?.content || "") + rest } : null),
        isError: !mainServer,
        errorMessage: mainServer
          ? t("chat:core.generation.connection_lost")
          : (err instanceof Error && err.message) || t("common:errors.network"),
        ...(mainServer ? {} : { errorKind: "network" }),
        isStreaming: false,
        ...STREAM_RENDER_CLEAR,
      });
    if (mainServer) {
      const cut = idFinal();
      if (cut) f.pendingReattach = String(cut);
      ctx.showToast(t("chat:core.generation.connection_lost_resuming"), "info");
    } else ctx.showToast(t("chat:core.generation.connection_error"), "error");
  }

  /** Resets the buffers and timers of a newly displayed turn. */
  function prepareTurn(continuation: boolean): void {
    l.abandonStream({ body: true, thinking: true, narration: true });
    seedLiveCtx();
    if (!continuation) l.closeToolStreamsFor(r.currentChatId.value || f.streamingForChatId || null);
    e.isThinking.value = true;
    e.statusText.value = "";
  }

  /** Re-pins the thread to the bottom: the rest of the turn follows it until the user scrolls up. */
  function pasteAtBottom(): void {
    r.isUserScrolling.value = false;
    ctx._lockAutoScroll?.();
    void nextTick(() => l.scrollToBottom(true));
  }

  /** Places the waiting bubble of the new turn after the sent message; returns its index. */
  function setBubble(runMsgs: ChatMessageData[]): number {
    dropStaleResumes(runMsgs, -1);
    const req = l.imageGenFor(runMsgs);
    return (
      runMsgs.push({
        ...assistantBubble(),
        ...(req
          ? { _imageTurn: true, _imageProgress: l.imageInitialProgress(req) }
          : {
              _statusLine: t("chat:core.status.thinking"),
              _statusKind: "think" as const,
              _waitPhrase: WAITING_PHRASES.draw(),
            }),
      }) - 1
    );
  }

  /** Error before the request is sent: the waiting bubble is closed in error (never left running). */
  function closeBubbleOnError(runMsgs: ChatMessageData[], idx: number, err: unknown): void {
    const cur = runMsgs[idx];
    if (!cur || cur.role !== "assistant" || !cur.isStreaming) return;
    runMsgs[idx] = Object.assign(
      {},
      cur,
      {
        isError: true,
        errorMessage: (err instanceof Error && err.message) || t("common:errors.network"),
        errorKind: "network",
        _statusLine: "",
        isStreaming: false,
      },
      STREAM_RENDER_CLEAR,
    );
  }

  function load(
    sMsgs: ChatMessageData[],
    continuation: boolean,
  ): { payload: Dict[]; prefill: string | null } {
    const raw = continuation ? sMsgs : sMsgs.slice(0, -1);
    // "Answer now": prefill captured then cleared from the source (once only).
    let prefill: string | null = null;
    const last = raw[raw.length - 1];
    if (continuation && last && last.role === "assistant" && last._respondNowPrefill) {
      prefill = last._respondNowPrefill;
      const cleaned = Object.assign({}, last);
      delete cleaned._respondNowPrefill;
      sMsgs[sMsgs.length - 1] = cleaned;
    }
    const payload = raw.filter(keepForPersistence).map(projectForPersistence);
    if (prefill) payload.push({ role: "assistant", content: prefill });
    return { payload, prefill };
  }

  function requestBody(
    run: ReadRun,
    payload: Dict[],
    prefill: string | null,
    continuation: boolean,
    skills: string[],
    imageGen: Dict | null,
    mcp: boolean,
    secrets: readonly number[] | null,
  ): string {
    const budget = l.thinkingBudget();
    return JSON.stringify({
      messages: payload,
      chat_id: run.chatId && !run.chatId.startsWith("__") ? run.chatId : "",
      resumable: true,
      ctx_size: getCtxSize(),
      active_mcp_servers: activeServers(mcp),
      excluded_tools: mcp ? l.excludedNames() : [],
      model: e.selectedModel.value || null,
      connector_id: e.selectedConnector.value || null,
      // An assistant prefill is incompatible with reasoning on the llama.cpp side.
      thinking_mode: prefill ? false : typeof budget === "number" && budget > 0,
      is_continue: continuation,
      pinned_skills: skills,
      sampling_override: l.cleanSamplingOverride(),
      ...(imageGen ? { image_gen: imageGen } : {}),
      ...(secrets && secrets.length ? { secrets } : {}),
    });
  }

  /** Reads the stream of an accepted reply; a clean end without an applied conclusion (missing or off-contract) arms the re-attach. */
  async function readStream(rep: Response, run: ReadRun, mine: number): Promise<void> {
    if (!rep.body) throw new Error("HTTP " + rep.status);
    const tracker = new StreamTracker({
      chatId: run.chatId && !run.chatId.startsWith("__") ? run.chatId : null,
      generation: session.generation,
      currentGeneration: () => session.generation,
      active: () => mine === f.activeGen,
      replay: false,
    });
    let cleanEnd = true;
    let concluded = false;
    for await (const evt of readNdjson(rep.body)) {
      const res = tracker.receive(evt);
      if (mine !== f.activeGen) {
        cleanEnd = false;
        break;
      }
      const ev = res.ev;
      if (!res.apply || !ev) continue;
      if (ev.type === "final" || ev.type === "error") concluded = true;
      else if (ev.type === "title") run.expectedTitle = false;
      try {
        await l.handleStreamEvent(ev as unknown as StreamData);
      } catch (err) {
        log.error("[chat] handleStreamEvent failed:", err, res.type);
      }
      if (mine !== f.activeGen) {
        cleanEnd = false;
        break;
      }
    }
    if (cleanEnd && (tracker.state.terminal === null || !concluded) && mine === f.activeGen) {
      const end = idFinal();
      if (end) f.pendingReattach = String(end);
    }
  }

  function resetRetry(): void {
    const msgs = l.getStreamMsgs();
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m && m.role === "assistant" && m.isStreaming) {
        msgs[i] = Object.assign(
          {},
          m,
          {
            content: "",
            thinking: "",
            _pendingPreContent: "",
            isError: false,
            errorMessage: "",
            isTruncated: false,
          },
          STREAM_RENDER_CLEAR,
          PRE_RENDER_CLEAR,
        );
        break;
      }
    }
    l.abandonStream({ body: true, narration: true });
    f.streamToolPhase = false;
  }

  // Epilogue guarded by the token: a superseded generation does not touch its replacement's state.
  function epilogue(run: ReadRun, mine: number): void {
    if (mine !== f.activeGen) return;
    if (f.ctxLive) clearLiveCtx();
    l.abandonStream({ thinking: true, narration: true });
    f.pendingAskUser = null;
    // Detached run followed on the displayed conversation: the "running" state stays (Stop button offered).
    const tracker =
      !!e.followedRunChatId.value && String(e.followedRunChatId.value) === String(r.currentChatId.value);
    r.isStreaming.value = tracker;
    e.isThinking.value = false;
    e.reconnecting.value = false;
    if (tracker) e.statusText.value = t("chat:core.generation.background");
    e.abortController.value = null;
    e.pendingWrite.value = null;
    if (!f.pendingReattach) l.markRunDone(run.chatId);
    f.streamingForChatId = null;
    if (f.currentRun === run) f.currentRun = null;
  }

  async function postLoop(
    run: ReadRun,
    mine: number,
    continuation: boolean,
    runMsgs: ChatMessageData[],
    skills: string[],
    secrets: readonly number[] | null,
  ): Promise<void> {
    let attempts = 0;
    let imageGen: Dict | null = null;
    let imageAccepted = false;
    for (;;) {
      if (attempts > 0) {
        resetRetry();
        await wait(attempts * 1500);
      }
      try {
        const sMsgs = run.detached ? runMsgs : l.getStreamMsgs();
        const { payload, prefill } = load(sMsgs, continuation);
        // "External tools" switch off: nothing is sent (the server applies the same rule).
        const mcp = r.settings.value.enable_mcp !== false;
        const ctl = (!run.detached && e.abortController.value) || new AbortController();
        imageGen = continuation ? null : l.imageGenFor(payload);
        imageAccepted = false;
        run.posted = true;
        // An image turn is not prepared by the server: the selection waits for the next turn.
        const sealed = imageGen ? null : secrets;
        const rep = await fetch("/api/chat-saved-stream3", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: requestBody(run, payload, prefill, continuation, skills, imageGen, mcp, sealed),
          signal: ctl.signal,
          credentials: "same-origin",
        });
        e.reconnecting.value = false;
        if (rep.ok && sealed && run.chatId && !run.chatId.startsWith("__")) l.sentSecrets(run.chatId);
        if (run.detached) {
          if (rep.ok) l.markRunActive(run.chatId);
          try {
            ctl.abort();
          } catch (err) {
            log.debug("[chat] abort already done", err);
          }
          return;
        }
        if (rep.ok) l.markRunActive(run.chatId);
        if (rep.ok && imageGen) imageAccepted = true;
        if (rep.status === 401) throw new Erreur401("401");
        if (await domainRefusal(rep, imageGen)) return;
        if (!rep.ok) throw new Error("HTTP " + rep.status);
        await readStream(rep, run, mine);
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
        if (err instanceof Erreur401) {
          ctx.showToast(t("chat:core.generation.session_expired"), "error");
          await ctx.checkAuth?.();
          return;
        }
        const mainServer = f.toolsExecutedThisTurn || (!!imageGen && imageAccepted);
        if (attempts < RETRIES_MAX && !mainServer && !imageGen) {
          attempts++;
          e.reconnecting.value = true;
          e.statusText.value = t("chat:core.generation.reconnecting", {
            attempt: attempts,
            max: RETRIES_MAX,
          });
          continue;
        }
        networkFailure(err, mainServer, imageGen);
        return;
      } finally {
        l.stopStreamFlush();
      }
    }
  }

  async function doGenerate(continuation: boolean): Promise<void> {
    // Double-send guard set before any wait.
    r.isStreaming.value = true;
    try {
      l.voice().onAssistantStart(continuation);
    } catch (err) {
      log.error("[voix]", err);
    }
    f.todoTouchedThisTurn = false;
    const mine = ++f.activeGen;
    const runMsgs = r.messages.value;
    const run: ReadRun = { gen: mine, chatId: null, posted: false, detached: false };
    f.currentRun = run;
    f.pendingReattach = null;
    let bubble = -1;
    try {
      const skills = l.pinnedSkillNames();
      l.clearPinnedSkills();
      const secrets = continuation ? null : l.pendingSecrets();
      l.resetAskUser();
      // The bubble and its waiting indicator arrive in the synchronous block of the sent message: one frame for both.
      if (!continuation) {
        bubble = setBubble(runMsgs);
        pasteAtBottom();
      }
      if (e.abortController.value) {
        try {
          e.abortController.value.abort();
        } catch (err) {
          log.debug("[chat] abort already done", err);
        }
        e.abortController.value = null;
        await wait(0);
      }
      e.abortController.value = new AbortController();
      if (!r.currentChatId.value && !continuation) {
        const first = r.messages.value.find((m) => m.role === "user");
        const created = await ensureServerChat(first ? first.displayContent || first.content || "" : "", run);
        if (created) {
          run.chatId = String(created);
          run.expectedTitle = true;
        } else ctx.showToast(t("chat:core.generation.not_saved"), "warning", { duration: 15000 });
      }
      // Stopped during creation: the stop already closed the bubble, nothing is sent.
      if (!run.detached && f.currentRun !== run) return;
      run.chatId ||= String(r.currentChatId.value || "__pending_" + Date.now());
      if (!run.detached) f.streamingForChatId = run.chatId;
      if (e.followedRunChatId.value && String(e.followedRunChatId.value) === String(f.streamingForChatId))
        l.stopFollowRun();
      // Conversation left before sending: the turn is sent anyway, the screen belongs to the next one.
      const tot = run.detached;
      if (!tot) prepareTurn(continuation);
      if (!tot) {
        if (continuation) pasteAtBottom();
        f.toolsExecutedThisTurn = false;
        f.streamToolPhase = false;
        l.resetDeltaStatus();
      }
      await postLoop(run, mine, continuation, runMsgs, skills, secrets);
      epilogue(run, mine);
      if (f.pendingReattach && mine === f.activeGen) {
        const rid = f.pendingReattach;
        f.pendingReattach = null;
        void l.reattachOrFollow(rid);
      }
      void nextTick(() => {
        if (r.user.value) void l.loadChatsList();
      });
      // Model title arrived after the stream (stop, slow engine): the list is read once more.
      if (run.expectedTitle)
        setTimeout(() => {
          if (r.user.value) void l.loadChatsList();
        }, TITLE_REREAD_MS);
    } catch (err) {
      // Early error: the double-send guard is released (except for a superseded generation) and the waiting bubble is closed.
      if (mine === f.activeGen) {
        r.isStreaming.value = false;
        e.isThinking.value = false;
        if (f.ctxLive) clearLiveCtx();
      }
      if (bubble >= 0 && !run.posted && (run.detached || f.currentRun === run))
        closeBubbleOnError(runMsgs, bubble, err);
      throw err;
    }
  }

  async function generateResponse(): Promise<void> {
    await doGenerate(false);
  }

  // Steps and sub-agents still running: stopped, with the duration reached.
  function closeStoppedTurn(): void {
    const msgs = l.getStreamMsgs();
    const now = Date.now();
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      const p = m ? endTurn(m, now) : null;
      if (m && p) msgs[i] = Object.assign({}, m, p);
    }
  }

  // Compaction interrupted: the running step is removed and the timer stopped.
  function cancelCompression(): void {
    l.stopCompressionTick();
    const cs = e.compressionStatus.value;
    const ci = cs && typeof cs.msg_idx === "number" ? cs.msg_idx : -1;
    if (ci >= 0)
      try {
        const cur = l.getStreamMsgs()[ci];
        if (cur && Array.isArray(cur.toolSteps)) {
          const steps = cur.toolSteps.slice();
          for (let i = steps.length - 1; i >= 0; i--) {
            const st = steps[i];
            if (st && st._kind === "compression" && st.status === "running") {
              steps.splice(i, 1);
              l.patch(ci, { toolSteps: steps });
              break;
            }
          }
        }
      } catch (err) {
        log.debug("[chat] compression step cleanup failed", err);
      }
    e.compressionProgress.value = 0;
    e.compressionStatus.value = null;
  }

  function finalizeStoppedBubble(rest: string): void {
    const msgs = l.getStreamMsgs();
    const li = l.streamIdx(msgs);
    const cur = msgs[li];
    if (li < 0 || !cur || cur.role !== "assistant") return;
    if (cur.webScreenshots && cur.webScreenshots.length)
      for (const s of cur.webScreenshots) s.pending = false;
    const thinking = !!(cur.thinking && cur.thinking.trim());
    const body = (cur.content || "") + rest;
    const live = (cur._pendingPreContent || "").trim();
    const withTools = !!((cur.toolSteps && cur.toolSteps.length) || (cur.taskRuns && cur.taskRuns.length));
    const text = body || (live ? cur._pendingPreContent || "" : "");
    if (cur._imageTurn) {
      const images =
        Array.isArray(cur["generated_images"]) && (cur["generated_images"] as unknown[]).length > 0;
      msgs[li] = Object.assign(
        {},
        cur,
        {
          content: images ? cur.content || "" : IMAGE_STOPPED_MARKER,
          isStreaming: false,
          isTruncated: false,
          _imageProgress: null,
          _toolImageProgress: null,
          ...(images
            ? {}
            : { image_error: { code: "cancelled", message: "", retryable: true }, _imageErrorLive: true }),
        },
        STREAM_RENDER_CLEAR,
        PRE_RENDER_CLEAR,
      );
      return;
    }
    // Stop during tools without text: same marker as the server (the bubble stays aligned on the base).
    const content = text || (withTools && !thinking ? GENERATION_INTERRUPTED_MARKER : "");
    msgs[li] = Object.assign(
      {},
      cur,
      {
        content,
        _pendingPreContent: "",
        _pendingToolThinking: "",
        isStreaming: false,
        isTruncated: !thinking,
        _toolImageProgress: null,
      },
      l.freezeBody(cur, content),
      PRE_RENDER_CLEAR,
    );
  }

  /** Requests the stop server-side; a server refusal or a transport failure is reported to the user. */
  function requestStop(cid: string): void {
    const sessionActive = captureSession(session);
    const warn = (): void => {
      if (!sessionActive()) return;
      ctx.showToast(t("chat:core.generation.stop_failed"), "error");
    };
    void ctx.http
      .request("/api/chat/cancel", { method: "POST" }, { json: cid ? { chat_id: cid } : {} })
      .then((rep) => {
        if (rep.type === "network" || rep.type === "server") warn();
      });
  }

  function cancelSide(chatId: string): void {
    const cid = chatId.startsWith("__") ? r.currentChatId.value || "" : chatId;
    requestStop(cid);
  }

  function stopGeneration(): void {
    if (f.currentRun && f.currentRun.attached) f.currentRun.stopped = true;
    clearLiveCtx();
    l.resetAskUser();
    // Chat of the run (followed or re-attached), not necessarily the displayed conversation.
    const chatStop = String(f.streamingForChatId || e.followedRunChatId.value || r.currentChatId.value || "");
    cancelSide(chatStop);
    if (e.abortController.value) {
      try {
        e.abortController.value.abort();
      } catch (err) {
        log.debug("[chat] abort already done", err);
      }
      e.abortController.value = null;
    }
    l.stopFollowRun();
    r.isStreaming.value = false;
    e.isThinking.value = false;
    e.statusText.value = "";
    // Witnesses that only end events (never read after the abandon) would remove.
    e.queueStatus.value = null;
    const sm = l.getStreamMsgs();
    const si = l.streamIdx(sm);
    const sc = sm[si];
    if (si >= 0 && sc && sc._statusLine) sm[si] = Object.assign({}, sc, { _statusLine: "" });
    if (chatStop && !chatStop.startsWith("__")) l.markRunDone(chatStop);
    l.setFollowBubble(false);
    closeStoppedTurn();
    l.stopThinkFlush();
    l.stopPreContentFlush();
    l.stopStreamFlush();
    l.cancelPendingChatSearch();
    cancelCompression();
    l.cancelAllToolStreams();
    const rest = f.streamBuf;
    f.streamBuf = "";
    finalizeStoppedBubble(rest);
    l.markRunDone(chatStop);
    f.currentRun = null;
    f.streamingForChatId = null;
    void nextTick(() => {
      l.scrollToBottom();
      void l.loadAvailableModels();
    });
  }

  async function continueGeneration(): Promise<void> {
    if (r.isStreaming.value) return;
    const msgs = r.messages.value;
    let li = msgs.length - 1;
    while (li >= 0 && msgs[li]?.role !== "assistant") li--;
    const last = msgs[li];
    if (!last || last.role !== "assistant" || !last.isTruncated) return;
    dropStaleResumes(msgs, li);
    // `thinkingTruncated` kept: the projection derives `resume_thinking` from it for resuming the reasoning.
    msgs[li] = Object.assign({}, last, RESUME_CLEAR, { isStreaming: true, _prefillPct: undefined });
    await doGenerate(true);
  }

  /** Interrupts the reasoning: native close by the engine, else a relaunch with the reasoning as prefill. */
  async function respondNow(assistantIdx: number): Promise<void> {
    const msgs = l.getStreamMsgs();
    if (typeof assistantIdx !== "number" || assistantIdx < 0 || assistantIdx >= msgs.length) return;
    const cur = msgs[assistantIdx];
    if (!cur || cur.role !== "assistant") return;
    const partial = (cur.thinking || "").trim();
    if (!partial || !r.isStreaming.value) return;
    const cid0 = r.currentChatId.value || "";
    if (cid0) {
      const rep = await ctx.http.request(
        "/api/chat/reasoning-end",
        { method: "POST" },
        { json: { chat_id: cid0 }, schema: z.unknown() },
      );
      if (rep.type === "ok" && isObject(rep.value) && rep.value["ok"]) {
        l.patch(assistantIdx, { thinkingOpen: false });
        return;
      }
    }
    const cid = r.currentChatId.value || "";
    requestStop(cid);
    if (e.abortController.value) {
      try {
        e.abortController.value.abort();
      } catch (err) {
        log.debug("[chat] abort already done", err);
      }
      e.abortController.value = null;
    }
    l.stopThinkFlush();
    l.stopPreContentFlush();
    l.stopStreamFlush();
    f.streamBuf = "";
    // Reasoning still in the write buffer was just flushed: it is part of the prefill.
    const current = msgs[assistantIdx] ?? cur;
    const thought = (current.thinking || "").trim() || partial;
    msgs[assistantIdx] = Object.assign(
      {},
      current,
      {
        _respondNowPrefill: "<think>\n" + thought + "\n</think>\n\n",
        content: "",
        thinking: thought,
        thinkingOpen: false,
        isStreaming: true,
        isTruncated: false,
        isError: false,
        errorMessage: "",
        _statusLine: "",
        _pendingPreContent: "",
        _pendingToolThinking: "",
      },
      STREAM_RENDER_CLEAR,
      PRE_RENDER_CLEAR,
    );
    await wait(50);
    await doGenerate(true);
  }

  // Resume after error: tools already run and partial text kept, the turn continues (else regeneration).
  async function resumeAfterError(index: number): Promise<void> {
    if (r.isStreaming.value) return;
    const msgs = r.messages.value;
    const target = msgs[index];
    if (!target || target.role !== "assistant") return;
    const hasContent =
      !!(target.tool_history && target.tool_history.length) || !!(target.content || "").trim();
    if (index !== msgs.length - 1 || !hasContent) {
      await retryGeneration(index);
      return;
    }
    msgs[index] = Object.assign({}, target, {
      isError: false,
      errorMessage: "",
      errorDetail: "",
      errorKind: "",
      isTruncated: false,
      toolLoopTruncated: false,
      toolLoopStats: null,
      isStreaming: true,
    });
    await doGenerate(true);
  }

  // Regenerate: truncation from the reply (confirmation if messages follow).
  async function retryGeneration(index: number): Promise<void> {
    if (r.isStreaming.value) return;
    const msgs = r.messages.value;
    const target = msgs[index];
    if (!target || target.role !== "assistant") return;
    const lost = msgs.length - index - 1;
    if (lost > 0) {
      const ok = await ctx.openConfirm(
        t("chat:core.generation.regenerate_title"),
        t("chat:message.edit.confirm_body", { count: lost }),
        false,
        t("chat:core.generation.regenerate"),
        t("common:actions.cancel"),
      );
      if (!ok) return;
    }
    msgs.splice(index);
    l.resetDiffCardState();
    await generateResponse();
  }

  return {
    ctxGaugeApplicable,
    getCtxSize,
    seedLiveCtx,
    clearLiveCtx,
    ensureServerChat,
    doGenerate,
    generateResponse,
    stopGeneration,
    continueGeneration,
    respondNow,
    resumeAfterError,
    retryGeneration,
  };
}
