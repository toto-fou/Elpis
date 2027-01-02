// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/stream-view.ts — generation stream view (ported from `handleStreamEvent` in `app-chat.js`): each event applied to the streaming assistant message (text, reasoning, tools, sub-agents, compaction, images, end of turn). */
import { approvalScopeSchema, schemaMetaOutils } from "@elpis/contracts";
import { t } from "../../../platform/i18n";
import { safely, log } from "../../../platform/log";
import { asArray, asString, asStringArray, isObject } from "../../../utils/json-read";
import { nextTick } from "vue";

import { decodeText } from "../../editor/reading";
import { revokeBlob } from "../message/web-captures";
import { readTaskSummary } from "../tools/task-summary";
import { resultIsError, shellFieldsFromResult } from "../tools/segments";
import { concludeApproval } from "./approval";
import { endTurn } from "./turn-end";
import { streamInstant } from "./state";
import { compactionSkipLabel } from "./formats";
import type { ChatCore } from "./links";
import { PRE_RENDER_CLEAR, STREAM_RENDER_CLEAR } from "./stream-render";
import type {
  ChatCapture,
  StreamData,
  TranscriptEntry,
  ChatStep,
  TaskRun,
  ChatMessageData,
  Dict,
  ToastOptions,
} from "./types";
import type { SessionTask } from "../tools/types";
import { WAITING_PHRASES } from "./waiting-phrase.ts";

type Toast = (message: string, type?: string, options?: ToastOptions) => void;

interface Turn {
  data: StreamData;
  msgs: ChatMessageData[];
  idx: number;
  toast: Toast;
}

const countOr = (v: unknown, fallback: number): number => (typeof v === "number" ? v : fallback);
const MEMORY_MUTANTS = ["add", "replace", "remove", "rewrite"];
const SILENT_REASONS = ["threshold_not_reached", "nothing_to_compress", "disabled", "not_run"];

/** Path brought back to the displayed root of the sandbox. */
function subRoot(path: string, root: string | null | undefined): string {
  return root && path.startsWith(root) ? path.substring(root.length).replace(/^\/+/, "") : path;
}

export function createStreamView(c: ChatCore) {
  const { r, ctx, e, f, l } = c;
  const nothing: Toast = () => undefined;

  function stepsOf(m: ChatMessageData | undefined): ChatStep[] {
    return [...(m?.toolSteps || [])];
  }

  function clearPending(idx: number): void {
    const cur = l.getStreamMsgs()[idx];
    if (cur && cur._statusLine) l.patch(idx, { _statusLine: "" });
    if (cur && cur._lastToolResultAt) l.patch(idx, { _lastToolResultAt: null });
    if (cur && typeof cur._prefillPct === "number") l.patch(idx, { _prefillPct: undefined });
  }

  function onThinking(turn: Turn): void {
    l.stopPreContentFlush();
    l.receiveThinking(turn.data.text || "");
    if (turn.idx >= 0) clearPending(turn.idx);
  }

  // End-of-turn resync: the text cleaned by the server replaces the bubble, unchanged head blocks are kept; outside the stream, everything is frozen.
  function onReplacement(turn: Turn): void {
    l.abandonStream({ body: true, narration: true });
    const cur = l.getStreamMsgs()[turn.idx];
    if (!(turn.idx >= 0 && cur)) return;
    const text = turn.data.text || "";
    const body = cur.isStreaming
      ? l.applyStreamRender(cur, text)
      : Object.assign({ content: text }, l.freezeBody(cur, text));
    l.patch(
      turn.idx,
      Object.assign({ _pendingPreContent: "" }, body, { isStreaming: cur.isStreaming }, PRE_RENDER_CLEAR),
    );
  }

  // Tools phase: the content goes into the container's live line, never into the body.
  function onContent(turn: Turn): void {
    l.stopThinkFlush();
    if (e.queueStatus.value) e.queueStatus.value = null;
    if (turn.idx >= 0) {
      clearPending(turn.idx);
      const cur = l.getStreamMsgs()[turn.idx];
      if (cur && cur._thinkingStartedAt && !cur._thinkingEndedAt)
        l.patch(turn.idx, { _thinkingEndedAt: streamInstant(f) });
    }
    if (f.streamToolPhase) {
      l.receiveNarration(turn.data.text || "");
      e.isThinking.value = true;
    } else {
      l.stopPreContentFlush();
      e.isThinking.value = false;
      e.statusText.value = "";
      l.receiveBody(turn.data.text || "");
    }
  }

  // Throughput and the "generating" share of the gauge: output of the current request reported by the engine (another iteration restarts at 0).
  function onRate(turn: Turn): void {
    const live = f.ctxLive;
    const tokens = turn.data["tokens"];
    if (!live || typeof tokens !== "number") return;
    const iter = typeof turn.data.iter === "number" ? turn.data.iter : null;
    if (iter !== live.iter) {
      live.iter = iter;
      live.call = 0;
    }
    live.inProgress = Math.max(0, live.inProgress + tokens - live.call);
    live.call = tokens;
    live.rate = typeof turn.data["tps"] === "number" ? turn.data["tps"] : null;
  }

  // Prefill: percentage of the useful input (excluding the cache-read part), carried by the message.
  function onPrefill(turn: Turn): void {
    const total = Number(turn.data["total"]) || 0;
    if (!(total > 0) || turn.idx < 0) return;
    const cache = Math.min(Math.max(0, Number(turn.data["cache"]) || 0), total);
    const useful = total - cache;
    // The context gauge does not count it: it only shows the size returned by the engine (kv_cache).
    const done = Math.max(0, Math.min(total, Number(turn.data["processed"]) || 0) - cache);
    l.patch(turn.idx, {
      _prefillPct: useful > 0 ? Math.min(100, Math.round((done / useful) * 100)) : 100,
      _prefillCachePct: Math.round((cache / total) * 100),
    });
  }

  function onQueueWait(turn: Turn): void {
    const d = turn.data;
    const pct = typeof d["progress_pct"] === "number" ? Math.max(0, Math.min(100, d["progress_pct"])) : null;
    const before = e.queueStatus.value;
    const kind = asString(d["kind"]) || "loading";
    const state = {
      kind,
      model: asString(d["model"]),
      loaded: d["loaded"] || null,
      position: Number(d["position"]) || 1,
      active: Number(d["active"]) || 1,
      est_ms: Number(d["est_ms"]) || 15000,
      pct,
      stage: asString(d["stage"]),
      stages: Array.isArray(d["stages"]) ? (d["stages"] as unknown[]) : [],
      started_at: before && before.kind === kind ? before.started_at : streamInstant(f),
    };
    e.queueStatus.value = state;
    if (turn.idx >= 0) {
      const loading =
        d["kind"] === "loading"
          ? { model: asString(d["model"]), pct: state.pct, stage: asString(d["stage"]), stages: state.stages }
          : null;
      if (loading || turn.msgs[turn.idx]?._modelLoad) l.patch(turn.idx, { _modelLoad: loading });
    }
  }

  function onOccupancy(turn: Turn): void {
    const total = turn.data["total"];
    if (typeof total !== "number" || !(total > 0)) return;
    const used = Number(turn.data["used"]) || 0;
    const pct = typeof turn.data["pct"] === "number" ? turn.data["pct"] : Math.round((used / total) * 100);
    // Health describes the built-in server (a connector does not write to it); a shared KV pool is not the window.
    if (!e.selectedConnector.value && e.llmHealth.value?.kvIsWindow !== false)
      e.llmHealth.value = {
        ...(e.llmHealth.value || { props: {} }),
        kv_cache: { used, total, pct },
      } as typeof e.llmHealth.value;
    if (f.ctxLive) {
      f.ctxLive.total = total;
      if (used > 0) {
        f.ctxLive.base = used;
        f.ctxLive.inProgress = f.ctxLive.call;
        f.ctxLive.call = 0;
      }
    }
    if (used > 0) {
      e.ctxRealPct.value = pct;
      e.ctxUsage.value = { used, total, pct };
    }
  }

  // Compaction: rendered as a grey tool step in the current segment.
  function onCompressionStart(turn: Turn): void {
    const d = turn.data;
    if (turn.idx >= 0) {
      const cur = l.getStreamMsgs()[turn.idx];
      if (cur && cur._statusLine) l.patch(turn.idx, { _statusLine: "" });
    }
    e.isThinking.value = false;
    e.statusText.value = "";
    const tokens = Number(d["tokens"]) || 0;
    const size = Number(d["ctx_size"]) || 0;
    const pct = size && tokens ? Math.round((tokens / size) * 100) : 0;
    const path = asString(d["path"]) || "self";
    const est_ms = l.estimateCompressionMs(path);
    const started_at = streamInstant(f);
    if (turn.idx >= 0) {
      const cur = l.getStreamMsgs()[turn.idx];
      const steps = stepsOf(cur);
      const segs = cur?.segTexts && cur.segTexts.length ? cur.segTexts : [""];
      steps.push({
        _kind: "compression",
        name: "context_compress",
        status: "running",
        seg: segs.length - 1,
        path,
        external: !!d["external"],
        model: asString(d["model"]),
        turns: Number(d["turns"]) || 0,
        tokens,
        ctx_size: size,
        pct,
        reason: asString(d["reason"]),
        threshold: Number(d["threshold"]) || 0,
        est_ms,
        started_at,
        progress: 0,
        args: null,
        result: null,
        stats: null,
      });
      l.patch(turn.idx, {
        toolSteps: steps,
        ...(cur?.segTexts && cur.segTexts.length ? {} : { segTexts: segs }),
      });
    }
    e.compressionStatus.value = {
      path,
      external: !!d["external"],
      model: asString(d["model"]),
      turns: Number(d["turns"]) || 0,
      tokens,
      ctx_size: size,
      pct,
      est_ms,
      started_at,
      msg_idx: turn.idx,
    };
    l.startCompressionTick(turn.idx);
  }

  function onCompressionEnd(turn: Turn): void {
    const stats = isObject(turn.data["stats"]) ? turn.data["stats"] : {};
    if (stats["compressed"] && stats["duration_ms"])
      l.recordCompressionDuration(asString(stats["path"]) || "self", Number(stats["duration_ms"]));
    const cs = e.compressionStatus.value;
    const target = cs && typeof cs.msg_idx === "number" ? cs.msg_idx : turn.idx;
    if (target >= 0) {
      safely("[chat] tool step update skipped", () => {
        const cur = l.getStreamMsgs()[target];
        if (cur && Array.isArray(cur.toolSteps)) {
          const suite = cur.toolSteps.slice();
          for (let i = suite.length - 1; i >= 0; i--) {
            const st = suite[i];
            if (st && st._kind === "compression" && st.status === "running") {
              suite[i] = stats["compressed"]
                ? { ...st, status: "done", progress: 100, stats }
                : {
                    ...st,
                    status: "skipped",
                    progress: 0,
                    stats,
                    reasonLabel: compactionSkipLabel(stats["reason"]),
                  };
              l.patch(target, { toolSteps: suite });
              break;
            }
          }
        }
      });
    }
    l.stopCompressionTick();
    e.compressionProgress.value = 0;
    e.compressionStatus.value = null;
    const reason = stats["reason"];
    if (!stats["compressed"] && reason && !SILENT_REASONS.includes(String(reason)))
      log.warn("[compression] not applied:", reason);
  }

  // Images of a chat come from the model's image tool: its progress tile, then its images.
  function onImageProgress(turn: Turn): void {
    const d = turn.data;
    const cur = turn.msgs[turn.idx] || ({} as ChatMessageData);
    const before = (isObject(cur["_toolImageProgress"]) ? cur["_toolImageProgress"] : {}) as Dict;
    const preview = d["preview"];
    const prog = {
      state: asString(d["state"]) || "generating",
      queue_position: d["queue_position"] || null,
      elapsed_s: Number(d["elapsed_s"]) || 0,
      eta_s: d["eta_s"] || null,
      pct: typeof d["pct"] === "number" ? d["pct"] : null,
      pct_real: !!d["pct_real"],
      width: d["width"] || before["width"],
      height: d["height"] || before["height"],
      n: d["n"] || before["n"] || 1,
      preview:
        typeof preview === "string" && preview.indexOf("data:image/") === 0
          ? preview
          : before["preview"] || null,
    };
    l.patch(turn.idx, { _toolImageProgress: d["state"] === "done" ? null : prog });
  }

  function onImage(turn: Turn): void {
    const items = Array.isArray(turn.data["items"]) ? (turn.data["items"] as unknown[]) : [];
    const cur = turn.msgs[turn.idx];
    const before = Array.isArray(cur?.["tool_images"]) ? (cur["tool_images"] as unknown[]) : [];
    l.patch(turn.idx, { _toolImageProgress: null, tool_images: before.concat(items) });
  }

  function onImageError(turn: Turn): void {
    l.patch(turn.idx, { _toolImageProgress: null });
  }

  function onMode(turn: Turn): void {
    e.isThinking.value = true;
    if (turn.idx < 0) return;
    const kind = turn.data["phase"] === "tools" ? "connect" : "think";
    const line = t(kind === "connect" ? "chat:core.status.connecting" : "chat:core.status.thinking");
    const cur = l.getStreamMsgs()[turn.idx];
    if (cur && cur._statusLine !== line) l.patch(turn.idx, { _statusLine: line, _statusKind: kind });
  }

  function onThinkingContent(turn: Turn): void {
    l.stopThinkFlush();
    const cur = l.getStreamMsgs()[turn.idx];
    const p: Dict = { thinking: turn.data.text || "" };
    if (cur && (!cur._thinkingStartedAt || cur._thinkingSet))
      Object.assign(p, {
        _thinkingStartedAt: streamInstant(f),
        _thinkingEndedAt: undefined,
        _thinkingMs: undefined,
        _thinkingSet: false,
      });
    l.patch(turn.idx, p);
  }

  // Context snapshot frozen in the message: last real server value of the turn, else the last prompt.
  function contextSnapshot(metrics: Dict): { used: number; total: number; pct: number } | null {
    const health = e.llmHealth.value;
    const kvWindow = health?.kvIsWindow !== false ? health?.kv_cache?.total : 0;
    const nCtx = !l.ctxGaugeApplicable()
      ? 0
      : l.getCtxSize() || kvWindow || Number(health?.props?.n_ctx) || 0;
    let used = f.lastCtxUsed > 0 ? f.lastCtxUsed : 0;
    if (!used) {
      if (typeof metrics["last_prompt_tokens"] === "number") used = metrics["last_prompt_tokens"];
      else if (typeof metrics["input_tokens"] === "number") used = metrics["input_tokens"];
    }
    if (!(used > 0) || !(nCtx > 0)) return null;
    return {
      used,
      total: nCtx,
      pct: Math.min(100, Math.round((used / nCtx) * 100)),
    };
  }

  function loopStats(d: StreamData): Dict | null {
    if (!d["tool_limit_reached"]) return null;
    const m = isObject(d["metrics"]) ? d["metrics"] : {};
    return {
      iterations:
        d["tool_limit_effective_iters"] ||
        m["tool_limit_effective_iters"] ||
        d["tool_limit_iters"] ||
        m["tool_limit_iters"] ||
        0,
      hard_iterations: d["tool_limit_iters"] || m["tool_limit_iters"] || 0,
      max_iterations: d["tool_limit_max"] || m["tool_limit_max"] || 0,
      tool_calls_done: d["tool_limit_calls"] || m["tool_limit_calls"] || 0,
      stop_reason: m["tool_limit_stop_reason"] || "",
    };
  }

  // End-of-turn todo: settled → disappears; touched (or turn cancelled) → collapsed; ignored → abandoned.
  function todoEnd(cancelled: boolean): void {
    const list = e.todoList.value;
    if (!list.length) return;
    if (list.every((x) => x.status === "completed" || x.status === "cancelled")) e.todoList.value = [];
    else if (f.todoTouchedThisTurn || cancelled) e.todoPanelOpen.value = false;
    else e.todoList.value = [];
  }

  function onFinal(turn: Turn): void {
    const d = turn.data;
    e.pendingApproval.value = null;
    l.stopThinkFlush();
    l.stopPreContentFlush();
    if (f.ctxLive && f.ctxLive.base > 0) f.lastCtxUsed = f.ctxLive.base;
    l.clearLiveCtx();
    void l.refreshCompressionState();
    l.stopStreamFlush();
    const cur = turn.msgs[turn.idx];
    if (!cur) return;
    l.purgeToolStreams(d.chat_id || r.currentChatId.value || "local");
    if (cur.webScreenshots && cur.webScreenshots.length)
      for (const s of cur.webScreenshots) s.pending = false;
    let diffuse = (cur.content || "") + f.streamBuf;
    f.streamBuf = "";
    if (f.streamToolPhase && !diffuse.trim() && (cur._pendingPreContent || "").trim())
      diffuse = cur._pendingPreContent || "";
    const assistant = asString(d["assistant"]);
    const content = assistant && assistant.length >= diffuse.length ? assistant : diffuse || assistant || "";
    const withTools = !!(cur.toolSteps && cur.toolSteps.length > 0);
    const streamMetrics = isObject(d["metrics"]) ? d["metrics"] : null;
    const thinking = withTools
      ? cur.thinking || ""
      : cur.thinking || asString(d["thinking"]) || asString(streamMetrics?.["thinking"]) || "";
    const cutInThinking = !!d["truncated_in_think"];
    const expand = !content && !!thinking;
    const base = streamMetrics || cur.metrics || {};
    const instant = contextSnapshot(streamMetrics || {});
    const metrics = instant ? { ...base, kv_cache: instant } : base;
    if (f.pendingAskUser) {
      l.openAskUser(f.pendingAskUser);
      f.pendingAskUser = null;
    }
    const runIds = d["run_ids"];
    const compactions = d["compactions"];
    const meta = d["tool_meta"] === undefined ? null : schemaMetaOutils.safeParse(d["tool_meta"]);
    l.patch(turn.idx, {
      ...endTurn(cur, streamInstant(f)),
      ...(meta?.success ? { tool_meta: meta.data } : {}),
      content,
      thinking,
      reasoning_content: asString(d["reasoning_content"]) || undefined,
      thinkingOpen: expand,
      thinkingTruncated: cutInThinking,
      _pendingPreContent: "",
      ...PRE_RENDER_CLEAR,
      _pendingToolThinking: "",
      _liveThinkingOpen: undefined,
      _statusLine: "",
      metrics,
      _prefillPct: undefined,
      isStreaming: false,
      ...l.freezeBody(cur, content),
      isTruncated: !!d["tool_limit_reached"] || !!d["cancelled"] || !!d["truncated"],
      run_ids: Array.isArray(runIds) && runIds.length ? runIds : cur.run_ids || null,
      compactions: Array.isArray(compactions) && compactions.length ? compactions : cur.compactions || null,
      pruned: d["pruned"] || cur.pruned || 0,
      ...(cur._thinkingStartedAt && !cur._thinkingEndedAt ? { _thinkingEndedAt: streamInstant(f) } : {}),
      tool_history: (streamMetrics && streamMetrics["tool_history"]) || cur.tool_history || null,
      tool_history_delta:
        streamMetrics && streamMetrics["tool_history"]
          ? !!streamMetrics["tool_history_delta"]
          : !!cur.tool_history_delta,
      toolLoopTruncated: !!d["tool_limit_reached"],
      toolLoopStats: loopStats(d),
    });
    const toolImages = d["tool_images"];
    if (Array.isArray(toolImages) && toolImages.length)
      l.patch(turn.idx, { tool_images: toolImages, _toolImageProgress: null });
    else if (cur["_toolImageProgress"]) l.patch(turn.idx, { _toolImageProgress: null });
    l.mergeFilesChanged(turn.idx, d["files_changed"]);
    if (Array.isArray(runIds)) for (const id of runIds) f.knownRuns.set(String(id), true);
    l.markRunDone(d.chat_id || f.streamingForChatId || r.currentChatId.value);
    if (d.chat_id) r.currentChatId.value = d.chat_id;
    safely("[chat] todo finish skipped", () => todoEnd(!!d["cancelled"]));
    const title = d["title"];
    if (typeof title === "string" && title) {
      const renamed = title !== e.currentChatTitle.value;
      e.currentChatTitle.value = title;
      const entry = e.chats.value.find((x) => String(x.id) === String(r.currentChatId.value));
      if (entry) entry.title = title;
      if (renamed) l.flashRenamedTitle(entry);
    }
    e.isThinking.value = false;
    e.statusText.value = "";
    r.isStreaming.value = false;
    void nextTick(() => {
      l.scrollToBottom();
      void l.loadAvailableModels();
    });
    ctx.announce?.(d["cancelled"] ? t("chat:core.flow.announce_stopped") : t("chat:core.flow.announce_done"));
    try {
      l.voice().onAssistantFinal(content, !!d["cancelled"]);
    } catch (err) {
      log.error("[voix]", err);
    }
    if (d["plan_mode_done"]) {
      e.planMode.value = false;
      turn.toast(t("chat:core.flow.plan_done"), "info");
    }
    if (d["persisted"] === false) {
      const notSaved =
        d["persist_error"] === "collision"
          ? t("chat:core.flow.not_saved_conflict")
          : t("chat:core.flow.not_saved_database");
      turn.toast(notSaved, "error");
    }
  }

  // Iteration replayed or abandoned by the server: fragments, narration and tool names of the iteration purged.
  async function onDeltaReset(turn: Turn): Promise<void> {
    try {
      await l.resetToolStreamsForIter(turn.data.chat_id || r.currentChatId.value || "local", turn.data.iter);
    } catch (err) {
      log.warn("[tool_call_delta] reset error — silent fallback", err);
    }
    l.abandonStream({ narration: true });
    l.forgetDeltaNames(turn.data.iter);
    const cur = turn.msgs[turn.idx];
    if (turn.idx >= 0 && cur) {
      if (cur._pendingPreContent)
        l.patch(turn.idx, Object.assign({ _pendingPreContent: "" }, PRE_RENDER_CLEAR));
      if (!(cur.toolSteps && cur.toolSteps.length)) f.streamToolPhase = false;
    }
  }

  // First reliable signal of a tool call: the text already streamed moves into the live line.
  async function onDelta(turn: Turn): Promise<void> {
    if (!f.streamToolPhase) {
      f.streamToolPhase = true;
      l.stopStreamFlush();
      const msgs = l.getStreamMsgs();
      const i = l.streamIdx(msgs);
      const cur = i >= 0 ? msgs[i] : undefined;
      const body = (cur?.content || "") + f.streamBuf;
      f.streamBuf = "";
      if (cur && body) {
        const pre = body.trim() ? (cur._pendingPreContent || "") + body : null;
        msgs[i] = Object.assign(
          {},
          cur,
          pre !== null ? l.applyPreRender(cur, pre) : {},
          { content: "" },
          STREAM_RENDER_CLEAR,
        );
        if (pre !== null) e.isThinking.value = true;
      }
    }
    l.noteDeltaStatus(turn.data, turn.idx);
    try {
      await l.handleToolCallDelta(
        turn.data,
        turn.data.chat_id || r.currentChatId.value || "local",
        f.replaying,
      );
    } catch (err) {
      log.warn("[tool_call_delta] parse/stream error — silent fallback", err);
    }
  }

  function onToolCall(turn: Turn): void {
    const d = turn.data;
    f.toolsExecutedThisTurn = true;
    f.streamToolPhase = true;
    l.forgetDeltaLabel();
    const name = d.name || "";
    const args = isObject(d.args) ? d.args : null;
    if (name === "ask_user") {
      const qs = l.normalizeAskUser(args?.["questions"]);
      if (qs) f.pendingAskUser = qs;
    }
    const cur = turn.msgs[turn.idx];
    if (!cur) return;
    const steps = stepsOf(cur);
    const task = name === "task";
    l.stopPreContentFlush();
    l.stopThinkFlush();
    l.stopStreamFlush();
    const textBefore = (turn.msgs[turn.idx]?.content || "") + f.streamBuf;
    f.streamBuf = "";
    const current = turn.msgs[turn.idx] ?? cur;
    if (textBefore.trim())
      turn.msgs[turn.idx] = Object.assign({}, current, { content: "" }, STREAM_RENDER_CLEAR);
    const src = turn.msgs[turn.idx] ?? cur;
    // The round's narration opens a new segment; the following calls of the round join it.
    const narration = [textBefore.trim(), (src._pendingPreContent || "").trim()].filter(Boolean).join("\n\n");
    const segTexts = [...(cur.segTexts || [])];
    if (narration) segTexts.push(narration);
    if (!segTexts.length) segTexts.push("");
    const thinking = src.thinking || "";
    const thinkingMs =
      thinking && src._thinkingStartedAt
        ? Math.max(0, (src._thinkingEndedAt ?? streamInstant(f)) - src._thinkingStartedAt)
        : thinking
          ? src._thinkingMs
          : undefined;
    const memory =
      name === "memory" && !!args && MEMORY_MUTANTS.includes(String(args["action"] || "").toLowerCase());
    const todo = name === "todowrite";
    // Steps rendered off-list (agent card, effect lines): their reasoning also stays on the message (Classic layout).
    const thinkingOnMessage = task || memory || todo;
    steps.push({
      name,
      args,
      result: null,
      status: "running",
      startedAt: streamInstant(f),
      callId: d.call_id || null,
      seg: segTexts.length - 1,
      thinking,
      ...(thinkingMs === undefined ? {} : { thinkingMs }),
      thinkingOpen: false,
      ...(memory ? { _kind: "memory" } : {}),
      ...(todo ? { _kind: "todo" } : {}),
      ...(task ? { _kind: "task" } : {}),
    });
    const runs: TaskRun[] | undefined = task
      ? [
          ...(cur.taskRuns || []),
          {
            id: null,
            callId: d.call_id || null,
            agent: asString(args?.["subagent_type"]) || "agent",
            label: asString(args?.["description"]),
            prompt: asString(args?.["prompt"]),
            state: "running",
            tokens: 0,
            steps_total: 0,
            tools: [],
            progress: null,
          },
        ]
      : undefined;
    l.patch(turn.idx, {
      _pendingPreContent: "",
      ...PRE_RENDER_CLEAR,
      _pendingToolThinking: "",
      thinking: thinkingOnMessage ? thinking : "",
      // Reasoning set on the step: the next one restarts from zero (text and duration).
      _thinkingStartedAt: undefined,
      _thinkingEndedAt: undefined,
      _thinkingMs: thinkingOnMessage ? thinkingMs : undefined,
      _thinkingSet: thinkingOnMessage && !!thinking,
      thinkingOpen: false,
      _liveThinkingOpen: undefined,
      _statusLine: memory || todo || task ? "" : name,
      _statusKind: undefined,
      toolSteps: steps,
      segTexts,
      ...(runs ? { taskRuns: runs } : {}),
    });
    const captures = turn.msgs[turn.idx]?.webScreenshots || [];
    if (name.startsWith("pw_") && captures.length > 0) {
      const shots = [...captures];
      const last = shots.length - 1;
      const s = shots[last];
      if (s) shots[last] = { ...s, pending: true };
      l.patch(turn.idx, { webScreenshots: shots });
    }
    e.isThinking.value = true;
    e.statusText.value = name;
    const tn = name.toLowerCase();
    const raw = args ? args["path"] || args["filename"] : null;
    if (
      (tn.includes("write") || tn.includes("save") || tn.includes("edit")) &&
      typeof raw === "string" &&
      raw
    ) {
      const path = subRoot(raw, r.settings.value.sandbox_path_display);
      e.pendingWrite.value = { path };
      if (!ctx.isStreamActive?.(path)) turn.toast(t("chat:core.tools.editing_dots", { path }));
    }
    void nextTick(() => l.scrollToBottom());
  }

  function finishStep(st: ChatStep, d: StreamData, error: boolean): ChatStep {
    const update: ChatStep = {
      ...st,
      result: d.result,
      status: "done",
      // A long result comes cut and cannot be read: its call already said how it ended.
      _is_error: error || (st.status === "done" && !!st._is_error),
    };
    if (typeof d["duration_ms"] === "number") update.durationMs = d["duration_ms"];
    // Terminal console filled from the result when nothing was streamed.
    if (update.name === "execute_shell" && !update.shellDone) {
      const shf = shellFieldsFromResult(d.result);
      if (shf) {
        update.shellDone = true;
        update.shellRc = shf.shellRc;
        update.shellMs = shf.shellMs;
        if (shf.shellOut != null && update.shellOut == null) update.shellOut = shf.shellOut;
      }
    }
    return update;
  }

  /** Last step that the first test to find one accepts; -1 without any. */
  function lastStep(steps: readonly ChatStep[], ...tests: ((s: ChatStep) => boolean)[]): number {
    for (const test of tests) {
      const i = steps.findLastIndex(test);
      if (i >= 0) return i;
    }
    return -1;
  }

  // Matching: by call_id (parallel calls), then running name, then last running one.
  function pair(steps: ChatStep[], d: StreamData, update: (s: ChatStep) => ChatStep): void {
    const running = (s: ChatStep): boolean => s.status === "running";
    const i = lastStep(
      steps,
      (s) => !!d.call_id && s.callId === d.call_id && (running(s) || (s.status === "done" && !s.result)),
      (s) => s.name === (d.name || "") && running(s),
      running,
    );
    const step = steps[i];
    if (step) steps[i] = update(step);
  }

  // Playwright tool without capture (step captures off, failure): the last thumbnail no longer waits for one.
  function finishCaptureWait(turn: Turn): void {
    const caps = turn.msgs[turn.idx]?.webScreenshots;
    if (caps?.some((s) => s.pending))
      l.patch(turn.idx, { webScreenshots: caps.map((s) => (s.pending ? { ...s, pending: false } : s)) });
  }

  // Screenshot of a Playwright tool: downloaded as a blob, revoked if the chat or the message changed.
  function captureScreen(turn: Turn, name: string, steps: ChatStep[]): void {
    const d = turn.data;
    const url = asString(d["screenshot_url"]);
    const cur = turn.msgs[turn.idx];
    if (!url || !cur) return;
    const before = (cur.webScreenshots || []).map((s) => (s.pending ? { ...s, pending: false } : s));
    const step = Number(d["screenshot_step"]) || before.length + 1;
    const capture: ChatCapture = {
      blobUrl: null,
      serverUrl: url,
      tool: name,
      stepIdx: steps.length - 1,
      step,
      sid: asString(d["screenshot_session"]) || null,
      ts: streamInstant(f),
      args: steps[steps.length - 1]?.args || null,
      pending: true,
    };
    l.patch(turn.idx, {
      webScreenshots: [...before, capture],
      webScreenshotIdx: before.length,
      webScreenshotExpanded: cur.webScreenshotExpanded == null ? false : cur.webScreenshotExpanded,
    });
    const idx = turn.idx;
    const chat = r.currentChatId.value;
    void (async () => {
      let blob: string | null = null;
      try {
        const rep = await ctx.http.bytes(url);
        if (rep.type !== "ok") return;
        blob = URL.createObjectURL(rep.value);
        const m = l.getStreamMsgs();
        const c2 = m[idx];
        const ti =
          chat === r.currentChatId.value && c2?.webScreenshots
            ? c2.webScreenshots.findIndex((s) => s.step === step)
            : -1;
        const target = c2?.webScreenshots?.[ti];
        if (!c2 || !c2.webScreenshots || !target) {
          URL.revokeObjectURL(blob);
          blob = null;
          return;
        }
        revokeBlob(target.blobUrl);
        const shots = c2.webScreenshots.slice();
        shots[ti] = { ...target, blobUrl: blob, pending: false };
        m[idx] = Object.assign({}, c2, { webScreenshots: shots });
      } catch {
        revokeBlob(blob);
      }
    })();
  }

  /** Final content and disk description of a written file, read in the same reply (3 tries). */
  async function readFinalFile(path: string): Promise<{ text: string | null; disk: Dict | null }> {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await new Promise((res) => setTimeout(res, 300));
      const rep = await ctx.http.bytes("/api/sandbox/download?path=" + encodeURIComponent(path));
      if (rep.type === "ok") {
        const dec = decodeText(new Uint8Array(await rep.value.arrayBuffer()));
        const mt = parseFloat(rep.headers.get("X-Mtime") || "");
        const sh = rep.headers.get("X-Sha256");
        return {
          text: dec.text,
          disk: {
            ...dec,
            mtime: Number.isFinite(mt) ? mt : null,
            sha: sh && /^[0-9a-f]{64}$/.test(sh) ? sh : null,
          },
        };
      }
    }
    return { text: null, disk: null };
  }

  function cardWithoutDiff(idx: number, path: string, result: unknown): void {
    l.recordDiffForMessage(idx, path, null);
    l.extractAndStoreDiffStats(idx, path, result);
  }

  // Successful write, editor active: reconciles the open stream or updates the tab, then the diff card.
  async function reconcileWrite(turn: Turn, path: string): Promise<void> {
    const d = turn.data;
    const chatStream = d.chat_id || r.currentChatId.value || "local";
    const activeStream = !!ctx.isStreamActive?.(path);
    const viewer = !activeStream && !!ctx.editorIsViewerPath?.(path);
    const read = viewer ? { text: null, disk: null } : await readFinalFile(path);
    if (activeStream) {
      const preSnapshot = ctx.getStreamPreSnapshot ? ctx.getStreamPreSnapshot(path) : null;
      const end = await l.finalizeToolStream(d, chatStream, {
        resultStr: d.result,
        finalContent: read.text,
        disk: read.disk,
      });
      const pre = end.preSnapshot || preSnapshot;
      if (pre !== null && read.text !== null && pre !== read.text)
        l.recordDiffForMessage(turn.idx, path, pre);
      else cardWithoutDiff(turn.idx, path, d.result);
    } else {
      const preSnapshot = ctx.capturePreWrite ? ctx.capturePreWrite(path) : null;
      if (viewer) {
        await ctx.editorRefreshViewer?.(path);
        cardWithoutDiff(turn.idx, path, d.result);
      } else if (read.text !== null) {
        await ctx.updateEditor?.(path, read.text, read.disk);
        if (preSnapshot !== null && preSnapshot !== read.text)
          l.recordDiffForMessage(turn.idx, path, preSnapshot);
        else cardWithoutDiff(turn.idx, path, d.result);
      }
    }
    void ctx.loadSandboxFiles?.();
  }

  async function handleWrite(turn: Turn, path: string, error: boolean): Promise<void> {
    e.pendingWrite.value = null;
    try {
      let ok = true;
      try {
        const p: unknown = JSON.parse(asString(turn.data.result));
        if (isObject(p) && p["ok"] === false) ok = false;
      } catch (err) {
        log.debug("[chat] tool result is not JSON", err instanceof Error ? err.name : "unknown");
      }
      // Write refused: the stream closes at once (model restored, ghost tab removed).
      if ((!ok || error) && ctx.isStreamActive?.(path))
        try {
          await ctx.streamFinalize?.(path, { success: false });
        } catch (err) {
          log.debug("[chat] editor stream finalize unavailable", err);
        }
      if (ok && r.settings.value.enable_editor) await reconcileWrite(turn, path);
      else if (ok) {
        cardWithoutDiff(turn.idx, path, turn.data.result);
        void ctx.loadSandboxFiles?.();
      }
    } catch (err) {
      log.warn("[chat] write tool result handling failed", err);
    }
  }

  async function onToolResult(turn: Turn): Promise<void> {
    const d = turn.data;
    const name = d.name || "";
    const error = resultIsError(d.result);
    const cur = turn.msgs[turn.idx];
    if (!cur) return;
    const steps = stepsOf(cur);
    pair(steps, d, (s) => finishStep(s, d, error));
    // The model runs again after a tool, whatever the engine reports: that wait gets a new phrase.
    l.patch(turn.idx, { toolSteps: steps, _statusLine: "", _waitPhrase: WAITING_PHRASES.draw() });
    if (name.startsWith("pw_")) {
      if (d["screenshot_url"]) captureScreen(turn, name, steps);
      else finishCaptureWait(turn);
    }
    let path = asString(d["path"]) || e.pendingWrite.value?.path || null;
    if (path) path = subRoot(path, r.settings.value.sandbox_path_display);
    // Log replay: write already done, only the close of a still-open stream is handled.
    const replayedStream = f.replaying && !!path && !!ctx.isStreamActive?.(path);
    if (!f.replaying || replayedStream) {
      const tn = name.toLowerCase();
      if (d["dry_run"] && path) {
        if (ctx.isStreamActive?.(path))
          try {
            await ctx.streamFinalize?.(path, { success: false });
          } catch (err) {
            log.debug("[chat] editor stream finalize unavailable", err);
          }
      } else if ((tn.includes("write") || tn.includes("save") || tn.includes("edit")) && path)
        await handleWrite(turn, path, error);
      else if (/delete|move|mkdir|manage|copy|rename|shell|exec|run|git|command|terminal/.test(tn)) {
        void ctx.loadSandboxFiles?.();
        ctx.checkExternalModsSoon?.();
      }
    }
    l.mergeFilesChanged(turn.idx, d["files"]);
    l.patch(turn.idx, { _lastToolResultAt: streamInstant(f) });
    void nextTick(() => l.scrollToBottom());
  }

  /** Changes the running step a frame is about: the one of its call_id if given, else the last one of that name. */
  function updateRunning({ data: d, msgs, idx }: Turn, change: (s: ChatStep) => Partial<ChatStep>): void {
    const cur = msgs[idx];
    if (!cur) return;
    const steps = stepsOf(cur);
    const aimed = (s: ChatStep): boolean => (d.call_id ? s.callId === d.call_id : s.name === (d.name || ""));
    const i = lastStep(steps, (s) => s.status === "running" && aimed(s));
    const s = steps[i];
    if (!s) return;
    steps[i] = { ...s, ...change(s) };
    l.patch(idx, { toolSteps: steps });
  }

  /** A call of a batch is over before its result, which comes with the others. */
  function onToolDone(turn: Turn): void {
    const { state, duration_ms: ms } = turn.data;
    const end = { status: "done", _is_error: state !== "done", denied: state === "denied" };
    updateRunning(turn, () => ({ ...end, durationMs: countOr(ms, 0) }));
  }

  function onToolProgress(turn: Turn): void {
    const d = turn.data;
    const total = typeof d["total"] === "number" && d["total"] > 0 ? d["total"] : null;
    const progression = Number(d["progress"]);
    updateRunning(turn, () => ({
      progressInfo: {
        value: progression || 0,
        total,
        pct: total ? Math.max(0, Math.min(100, Math.round((progression / total) * 100))) : null,
        message: asString(d["message"]),
        at: streamInstant(f),
      },
    }));
  }

  function onToolLog(turn: Turn): void {
    const d = turn.data;
    const line = {
      level: asString(d["level"]) || "info",
      message: asString(d["message"]),
      logger: asString(d["logger"]),
      at: streamInstant(f),
    };
    updateRunning(turn, (s) => ({ logs: [...(s.logs || []).slice(-49), line] }));
  }

  const shellStepIndex = (steps: ChatStep[], d: StreamData): number =>
    lastStep(
      steps,
      (s) => !!d.call_id && s.callId === d.call_id,
      (s) => s.name === (d.name || "") && s.status === "running",
      (s) => s.name === (d.name || ""),
    );

  // Live terminal: chunks coalesced per step (no patch here), end applied at once.
  function onShellOutput(turn: Turn): void {
    const d = turn.data;
    if (r.settings.value.live_shell_enabled === false) return;
    const cur = turn.msgs[turn.idx];
    if (!cur) return;
    const steps = stepsOf(cur);
    const si = shellStepIndex(steps, d);
    const st = steps[si];
    if (si < 0 || !st) return;
    const key = turn.idx + ":" + si;
    const pending = f.shellPend.get(key);
    const base = Math.max(st.shellSeq || 0, pending?.seq || 0);
    const seq = d["seq"];
    if (typeof seq === "number" && seq <= base) return;
    const chunk = d["chunk"];
    if (!d["done"] && typeof chunk === "string" && chunk) {
      const p = pending || { chunk: "", seq: 0 };
      p.chunk += chunk;
      p.seq = Math.max(p.seq, countOr(seq, 0) || base + 1);
      f.shellPend.set(key, p);
      l.armShell();
      return;
    }
    const update: ChatStep = { ...st, shellSeq: countOr(seq, 0) || base + 1 };
    if (d["done"]) {
      if (pending) {
        update.shellOut = l.shellFoldPend(st, pending);
        f.shellPend.delete(key);
      }
      update.shellDone = true;
      update.shellRc = typeof d["returncode"] === "number" ? d["returncode"] : null;
      update.shellMs = Number(d["duration_ms"]) || 0;
      update.shellLiveTruncated = !!d["live_truncated"];
    }
    steps[si] = update;
    l.patch(turn.idx, { toolSteps: steps });
  }

  function deferredCancellation(run: TaskRun, cid: string): void {
    if (!run.cancelRequested || run.cancelSent) return;
    run.cancelSent = true;
    void ctx.http.post("/api/chat/task-cancel", { child_id: cid }).then((rep) => {
      if (rep.type === "network" || rep.type === "server") {
        ctx.showToast(t("chat:core.flow.task_stop_failed"), "error");
      }
    });
  }

  // Consumption reported by the engine ("tick" step on each request, final step); `tokens` stays the context.
  function readUsage(run: TaskRun, d: StreamData): void {
    for (const k of ["input_tokens", "output_tokens", "cache_tokens", "think_tokens"] as const) {
      const v = d[k];
      if (typeof v === "number") run[k] = v;
    }
  }

  function subAgentEnd(run: TaskRun, d: StreamData): void {
    run.state = asString(d["state"]) || "completed";
    run.steps_total = Number(d["steps_total"]) || 0;
    readUsage(run, d);
    run.duration_ms = Number(d["duration_ms"]) || 0;
    if (Number(d["context_tokens"]) > 0) run.tokens = Number(d["context_tokens"]);
    run.progress = null;
    if (Array.isArray(d["transcript"]) && d["transcript"].length)
      run.transcript = d["transcript"] as TranscriptEntry[];
    if (typeof d["result"] === "string" && d["result"]) run.result = d["result"];
    const summary = readTaskSummary(d["harness"]);
    if (summary) run.harness = summary;
  }

  function subAgentStep(run: TaskRun, d: StreamData): void {
    const tools = [...(run.tools || [])];
    const expanded: TranscriptEntry[] = [...(run.transcript || [])];
    const tool = asString(d["tool"]);
    if (d["status"] === "running") {
      const entry = { tool, args_preview: asString(d["args_preview"]), status: "running" };
      run.tools = tools.length >= 50 ? [...tools.slice(-49), entry] : [...tools, entry];
      if (expanded.length < 120) expanded.push({ ...entry, result_preview: "" });
      run.transcript = expanded;
      // "step N/M": turns counted by the server; without a value, the known progress is kept.
      run.progress = {
        step: Number(d["step"]) || run.progress?.step || 1,
        max_steps: Number(d["max_steps"]) || run.progress?.max_steps || 0,
      };
      return;
    }
    for (let j = tools.length - 1; j >= 0; j--) {
      const o = tools[j];
      if (o && o.status === "running" && o.tool === tool) {
        tools[j] = { ...o, status: asString(d["status"]) };
        break;
      }
    }
    for (let j = expanded.length - 1; j >= 0; j--) {
      const o = expanded[j];
      if (o && o.status === "running" && o.tool === tool) {
        expanded[j] = { ...o, status: asString(d["status"]), result_preview: asString(d["result_preview"]) };
        break;
      }
    }
    run.tools = tools;
    run.transcript = expanded;
  }

  // Sub-agent: the line of its `task` call (call_id); without call_id, the running run with the same id.
  function onSubAgentStep(turn: Turn): void {
    const d = turn.data;
    const cid = asString(d["child_id"]);
    const call = asString(d["call_id"]);
    l.mergeFilesChanged(turn.idx, d["files"]);
    const cur = turn.msgs[turn.idx];
    if (!cur) return;
    const runs = [...(cur.taskRuns || [])];
    const ri = call
      ? runs.findIndex((x) => x.callId === call)
      : cid
        ? runs.findIndex((x) => x.id === cid && x.state === "running")
        : -1;
    const source = runs[ri];
    if (ri < 0 || !source) return;
    const run: TaskRun = { ...source };
    if (!run.id && cid) {
      run.id = cid;
      deferredCancellation(run, cid);
    }
    if (typeof d["tokens"] === "number") run.tokens = d["tokens"];
    if (d["status"] === "tick") readUsage(run, d);
    // The clock starts when the agent gets its engine slot, not while it waits.
    if (d["status"] === "tick" && d["started"] === true && typeof run.startedAt !== "number")
      run.startedAt = streamInstant(f);
    const status = d["status"];
    if (status === "spawned") {
      if (typeof d["depth"] === "number") run.depth = d["depth"];
      if (d["background"] === true) run.background = true;
    } else if (status === "text" || status === "parent") {
      const tr = [...(run.transcript || [])];
      if (tr.length < 120 && d.text)
        tr.push(status === "text" ? { text: String(d.text) } : { parent: String(d.text) });
      run.transcript = tr;
    } else if (status === "final") subAgentEnd(run, d);
    else if (status !== "tick") subAgentStep(run, d);
    runs[ri] = run;
    l.patch(turn.idx, { taskRuns: runs });
  }

  async function onError(turn: Turn): Promise<void> {
    const d = turn.data;
    f.pendingAskUser = null;
    e.isThinking.value = false;
    turn.toast(d.text || t("chat:core.flow.error"), "error");
    const chat = d.chat_id || r.currentChatId.value || "local";
    await l.finalizeAllToolStreams(chat);
    // Text received but not yet poured stays in the bubble: reasoning and narration poured, body added.
    l.stopThinkFlush();
    l.stopPreContentFlush();
    l.stopStreamFlush();
    const rest = f.streamBuf;
    f.streamBuf = "";
    const cur = turn.msgs[turn.idx];
    if (cur && cur.webScreenshots && cur.webScreenshots.length)
      for (const s of cur.webScreenshots) s.pending = false;
    // An error is not followed by a `final`: the bubble leaves the stream here.
    l.patch(turn.idx, {
      ...(cur ? endTurn(cur, streamInstant(f)) : null),
      ...(cur && rest ? { content: (cur.content || "") + rest } : null),
      isError: true,
      errorMessage: d.text || t("chat:core.flow.error"),
      errorDetail: d["detail"] || "",
      errorKind: d["kind"] || "",
      isStreaming: false,
      ...STREAM_RENDER_CLEAR,
    });
  }

  function onNotice(turn: Turn): void {
    const d = turn.data;
    if (!d.text) return;
    const alert = d.type === "warning";
    const opts: ToastOptions = { duration: alert ? 12000 : 7000 };
    if (alert && r.currentChatId.value && d["compact"]) {
      opts.actionLabel = t("chat:page.context_alert.compact");
      opts.onAction = () => void l.manualCompress();
    }
    turn.toast(d.text, alert ? "warning" : "info", opts);
  }

  function onNoticeMessage(turn: Turn): void {
    const message = asString(turn.data["message"]);
    if (!message) return;
    const alert = turn.data["level"] === "warn";
    turn.toast(message, alert ? "warning" : "info", { duration: alert ? 12000 : 7000 });
  }

  /** The step `callId` waits for the user's answer, or no longer does. */
  function markPending(turn: Turn, callId: string, pending: boolean): void {
    const cur = turn.msgs[turn.idx];
    const steps = cur ? stepsOf(cur) : [];
    // A connection asked for by a command: `<call>#<n>`.
    const k = steps.findIndex((s) => s.callId === callId.split("#")[0]);
    const s = steps[k];
    if (!s || !!s.approvalPending === pending) return;
    steps[k] = { ...s, approvalPending: pending };
    l.patch(turn.idx, { toolSteps: steps });
  }

  /** Call waiting for the user: the card above the composer and the state of its step. */
  function onApprovalRequest(turn: Turn): void {
    const d = turn.data;
    const callId = asString(d.call_id);
    const chatId = d.chat_id || r.currentChatId.value || f.streamingForChatId;
    if (!chatId || !callId) return;
    markPending(turn, callId, true);
    const scopes = approvalScopeSchema.array().safeParse(d["scopes"]);
    e.pendingApproval.value = {
      chatId,
      callId,
      tool: asString(d["tool"]),
      reasons: asStringArray(d["reasons"]),
      ports: asArray(d["ports"]).filter((n) => typeof n === "number"),
      args: isObject(d.args) ? d.args : {},
      step: countOr(d["step"], 1),
      steps: countOr(d["steps"], 1),
      scopes: scopes.success && scopes.data.length > 0 ? scopes.data : ["once"],
      answer: null,
    };
  }

  function onApprovalResult(turn: Turn): void {
    const callId = asString(turn.data.call_id);
    markPending(turn, callId, false);
    concludeApproval(e, callId, f.replaying);
  }

  /** Applies a stream event to the streaming assistant message (legacy turn view). */
  async function handleStreamEvent(data: StreamData): Promise<void> {
    const toast: Toast = f.replaying ? nothing : ctx.showToast;
    const msgs = l.getStreamMsgs();
    const idx = l.streamIdx(msgs);
    if (idx < 0) return;
    // An event from a previous stream does not set the current chat id.
    if (data.chat_id && !r.currentChatId.value && f.streamingForChatId === data.chat_id)
      r.currentChatId.value = data.chat_id;
    const turn: Turn = { data, msgs, idx, toast };
    switch (data.type) {
      case "thinking_token":
        return onThinking(turn);
      case "content_replace":
        return onReplacement(turn);
      case "content_token":
        return onContent(turn);
      case "prompt_progress":
        return onPrefill(turn);
      case "decode_progress":
        return onRate(turn);
      case "queue_status":
        return onQueueWait(turn);
      case "queue_cleared":
        e.queueStatus.value = null;
        if (msgs[idx]?._modelLoad) l.patch(idx, { _modelLoad: null });
        // The model is loaded now, not at the end of the reply: its effort and its window can be read.
        void l.loadAvailableModels();
        if (e.selectedConnector.value) l.retryConnModels(e.selectedConnector.value);
        return;
      case "todo_updated":
        e.todoList.value = Array.isArray(data["todos"]) ? (data["todos"] as SessionTask[]) : [];
        f.todoTouchedThisTurn = true;
        return;
      case "iteration": {
        const cur = msgs[idx];
        const n = data["n"];
        const max = data["max"];
        if (cur && typeof n === "number" && typeof max === "number" && max > 0)
          msgs[idx] = { ...cur, iterBudget: { n, max } };
        return;
      }
      case "kv_cache":
        return onOccupancy(turn);
      case "compression_start":
        return onCompressionStart(turn);
      case "compression_done":
        return onCompressionEnd(turn);
      case "compression_capped":
        e.compressionCapped.value = { round: Number(data["round"]) || 0, max: Number(data["max"]) || 0 };
        return;
      case "image_progress":
        return onImageProgress(turn);
      case "image":
        return onImage(turn);
      case "image_error":
        return onImageError(turn);
      case "mode":
        return onMode(turn);
      case "thinking_content":
        return onThinkingContent(turn);
      case "final":
        return onFinal(turn);
      case "tool_call_delta":
        return data.reset ? onDeltaReset(turn) : onDelta(turn);
      case "tool_call":
        return onToolCall(turn);
      case "approval_request":
        return onApprovalRequest(turn);
      case "approval_result":
        return onApprovalResult(turn);
      case "tool_result":
        return onToolResult(turn);
      case "tool_done":
        return onToolDone(turn);
      case "tool_progress":
        return onToolProgress(turn);
      case "tool_log":
        return onToolLog(turn);
      case "shell_output":
        return onShellOutput(turn);
      case "task_step":
        return onSubAgentStep(turn);
      case "error":
        return onError(turn);
      case "warning":
      case "info":
        return onNotice(turn);
      case "journal_truncated":
        l.patch(idx, { _journalTruncated: true });
        return;
      case "title": {
        const id = String(data.chat_id || "");
        const title = data["title"];
        if (!id || typeof title !== "string" || !title) return;
        const entry = e.chats.value.find((x) => String(x.id) === id);
        if (entry && entry.title !== title) {
          entry.title = title;
          l.flashRenamedTitle(entry);
        }
        if (String(r.currentChatId.value || "") === id) e.currentChatTitle.value = title;
        return;
      }
      case "notice":
        return onNoticeMessage(turn);
      default:
        return;
    }
  }

  return { handleStreamEvent };
}
