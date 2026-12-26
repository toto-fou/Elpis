// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/stream-render.ts — stream render: patches of the message in progress, incremental Markdown render (body `_md`, live line `_pp`), reasoning, narration and body buffers, coalesced shell output, one beat (one frame, one update, one scroll write); growing text goes through the message carrier, replaced only on a structure change. */
import { log } from "../../../platform/log";
import { reducedMotion } from "../../../platform/motion";
import { getCurrentScope, markRaw, nextTick, onScopeDispose, toRaw } from "vue";

import { markHeartbeat } from "../../../utils/heartbeat";
import type { StreamBlock, BlockStreamState } from "../render/stream-blocks.ts";
import type { StreamResult } from "../render/markdown.ts";
import { CARET } from "../render/html-block.ts";
import { createHolder, syncHolder } from "../render/stream-holder.ts";
import { createBudget, noteCost, skipFrame } from "./beat-budget.ts";
import { streamInstant } from "./state.ts";
import type { ChatCore, DisplayedEntry } from "./links.ts";
import type { ChatStep, ChatMessageData, Dict } from "./types.ts";
import { createFlush, noteArrival, resetFlush, sliceChunk } from "./flush.ts";

type Prefix = "_md" | "_pp";

/** Parts of the stream an abandon empties (buffer, write state, arming). */
export interface StreamParts {
  body?: boolean;
  thinking?: boolean;
  narration?: boolean;
  shell?: boolean;
}

const IMAGE_MS = 1000 / 60;
const SHELL_FLUSH_MS = 100;
const SHELL_MAX = 98304;
const THINKING_TITLE_MS = 250;
const TAB_HIDDEN_MS = 250;
const BOTTOM_PX = 4;
const CARET_WAIT_MS = 400;
const STREAMED_TEXT = "elpis-texte-coule";
// Follow-scroll glide: time constant (95% of the way in 100 ms) and maximum lag (two text lines).
const DRAG_MS = 100 / 3;
const GAP_MAX_PX = 48;

/** Display fields of the incremental body render (blocks, active block, split state), purged at each stream reset; the carrier is released (the next beat sets a new one). */
export const STREAM_RENDER_CLEAR: Readonly<Dict> = Object.freeze({
  _mdBlocks: null,
  _mdActiveHtml: "",
  _mdActiveText: "",
  _mdStream: null,
  _modelLoad: null,
  _stream: null,
});

/** Same for the live line of the "Assistant work" container. */
export const PRE_RENDER_CLEAR: Readonly<Dict> = Object.freeze({
  _ppBlocks: null,
  _ppActiveHtml: "",
  _ppStream: null,
  _stream: null,
});

const TEXTS = new Set(["content", "thinking", "_pendingPreContent"]);
const LIGHT = new Set([
  ...TEXTS,
  "_mdBlocks",
  "_mdActiveHtml",
  "_mdActiveText",
  "_mdStream",
  "_ppBlocks",
  "_ppActiveHtml",
  "_ppStream",
  "isStreaming",
  "_statusLine",
]);

// 0 empty, 1 whitespace only, 2 text: the templates test the emptiness of these fields (the narration, after `trim()`).
function emptiness(v: unknown): number {
  if (typeof v !== "string" || !v) return 0;
  return v.trim() ? 2 : 1;
}

/** True if the patch only extends the display of a streaming message that has its carrier: no template of the message changes branch. */
function light(cur: ChatMessageData, p: Dict): boolean {
  if (!cur._stream || !cur.isStreaming || Object.isFrozen(toRaw(cur))) return false;
  for (const k in p) {
    if (!LIGHT.has(k)) return false;
    if (k === "isStreaming") {
      if (!p[k]) return false;
    } else if (k === "_statusLine") {
      if ((p[k] || "") !== (cur._statusLine || "")) return false;
    } else if (TEXTS.has(k) && emptiness(cur[k]) !== emptiness(p[k])) return false;
  }
  return true;
}

// Characters with no Markdown role mid-line; line start allowed (indent, quote, bullet, number); auto-link starts.
const SIMPLE = /^[\p{L}\p{M}\p{N} ,.;:!?'"’«»()%+=/-]*$/u;
const LINE_START = /^[ \t]*(?:>[ \t]?)*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)?/;
const LETTER = /\p{L}/u;
const LINK_PRIMER = /www|https?:|ftp:|:\/\//i;
const DEFINITION_LINK = /^ {0,3}\[[^\]]+\]:/m;

/** Current paragraph: the text after the last blank line. */
function paragraph(t: string): string {
  for (let i = t.lastIndexOf("\n"); i > 0; i = t.lastIndexOf("\n", i - 1)) {
    const start = t.lastIndexOf("\n", i - 1) + 1;
    if (!t.slice(start, i).trim()) return t.slice(i + 1);
  }
  return t;
}

/** HTML of the active block when `texte` extends `base` (the text `html` renders) with plain characters on an already visible line: the addition is inserted before the cursor, without parsing or sanitising; `null` if a render is needed. */
export function extendActive(html: string, base: string, text: string): string | null {
  if (!base || text.length <= base.length || !text.startsWith(base)) return null;
  const appended = text.slice(base.length);
  if (!SIMPLE.test(appended)) return null;
  const line = base.slice(base.lastIndexOf("\n") + 1);
  const body = line.slice(LINE_START.exec(line)?.[0].length ?? 0);
  if (!LETTER.test(body) || !SIMPLE.test(body) || LINK_PRIMER.test(line + appended)) return null;
  // A link definition in the paragraph may take the current line for its title.
  const para = base.indexOf("]:") === -1 ? "" : paragraph(base);
  if (para && DEFINITION_LINK.test(para)) return null;
  const k = html.indexOf(CARET);
  if (k <= 0 || k !== html.lastIndexOf(CARET) || html.charCodeAt(k - 1) === 62 || html.includes("<pre"))
    return null;
  return html.slice(0, k) + appended + html.slice(k);
}

/** The carrier follows the replaced message: copied while the message streams, released when it leaves the stream. */
function followHolder(m: ChatMessageData, create: boolean): ChatMessageData {
  if (!m.isStreaming) {
    if (m._stream) m._stream = null;
    return m;
  }
  if (!m._stream && create) m._stream = createHolder();
  if (m._stream) syncHolder(m._stream, m);
  return m;
}

export function createStreamRender(c: ChatCore) {
  const { r, ctx, e, f, md, l } = c;

  function getStreamMsgs(): ChatMessageData[] {
    return r.messages.value;
  }

  // Patch target: the last streaming assistant (a notice pushed during the turn does not steal it).
  function streamIdx(msgs: readonly ChatMessageData[]): number {
    for (let i = msgs.length - 1, n = 0; i >= 0 && n < 4; i--, n++) {
      const m = msgs[i];
      if (m && m.role === "assistant" && m.isStreaming) return i;
    }
    return msgs.length - 1;
  }

  function patch(idx: number, p: Dict): void {
    const msgs = getStreamMsgs();
    const cur = msgs[idx];
    if (idx >= 0 && cur) msgs[idx] = followHolder(Object.assign({}, cur, p), false);
  }

  // Growing text: written on the raw object (readers up to date, no template notified) and passed to the carrier; otherwise the message is replaced.
  function apply(msgs: ChatMessageData[], idx: number, cur: ChatMessageData, p: Dict): void {
    if (light(cur, p)) {
      const raw = toRaw(cur);
      Object.assign(raw, p);
      if (raw._stream) syncHolder(raw._stream, raw);
      return;
    }
    msgs[idx] = followHolder(Object.assign({}, cur, p), true);
  }

  // Loaded messages are frozen: the object is replaced at its index (relocated by identity).
  function setMsgUi(entry: DisplayedEntry | null | undefined, p: Dict): void {
    const arr = r.messages.value;
    if (!entry || !Array.isArray(arr)) return;
    let i = typeof entry.idx === "number" ? entry.idx : -1;
    if (!(i >= 0 && i < arr.length && arr[i] === entry.msg)) i = arr.indexOf(entry.msg);
    const cur = arr[i];
    if (i >= 0 && cur) arr[i] = followHolder(Object.assign({}, cur, p), false);
  }

  // A follow-scroll glide still running (turn end, Stop) finishes alone at the bottom: no jump, unless explicitly asked.
  function scrollToBottom(force?: boolean): void {
    if (!e.chatContainer.value || (!force && r.isUserScrolling.value)) return;
    if (force) r.isUserScrolling.value = false;
    l.vsEnsureTail();
    void nextTick(() => {
      const el = e.chatContainer.value;
      if (!el || (drag && !force)) return;
      ctx._lockAutoScroll?.();
      el.scrollTop = el.scrollHeight;
    });
  }

  // After a load, re-pins the bottom in several passes while the user has not taken over.
  function settleScrollBottom(): void {
    const chatAtStart = r.currentChatId.value;
    for (const delay of [80, 250, 600, 1200])
      setTimeout(() => {
        if (r.currentChatId.value !== chatAtStart) return;
        const el = e.chatContainer.value;
        if (!el || r.isUserScrolling.value) return;
        if (el.scrollHeight - el.scrollTop - el.clientHeight > BOTTOM_PX) {
          ctx._lockAutoScroll?.();
          el.scrollTop = el.scrollHeight;
        }
      }, delay);
  }

  // Display fields of a split result: lists and state outside reactivity (replaced, never modified).
  function renderFields(r: StreamResult, P: Prefix, caret: boolean): Dict {
    const blocks = r.state.blocks.length ? markRaw(r.state.blocks as StreamBlock[]) : null;
    return {
      [P + "Blocks"]: blocks,
      [P + "Stream"]: markRaw(r.state),
      [P + "ActiveHtml"]: caret ? md.injectCaret(r.activeHtml) : r.activeHtml,
    };
  }

  // Blocks frozen once by the lexer, active block re-rendered at each beat where its text changed.
  function applyIncrementalRender(cur: ChatMessageData, text: string, P: Prefix, caret = true): Dict {
    const state = (cur[P + "Stream"] as BlockStreamState | null | undefined) ?? null;
    return renderFields(md.advanceStream(text, state), P, caret);
  }

  // The text whose exact render the active block is: a text render ending in a blank does not show it, the fast path waits for the next one.
  function applyStreamRender(cur: ChatMessageData, content: string): Dict {
    return Object.assign(
      { content, isStreaming: true, _mdActiveText: /\s$/.test(content) ? "" : content },
      applyIncrementalRender(cur, content, "_md"),
    );
  }

  function applyPreRender(cur: ChatMessageData, text: string): Dict {
    return Object.assign({ _pendingPreContent: text }, applyIncrementalRender(cur, text, "_pp", false));
  }

  // End of the body (final, Stop): the active block is frozen with the others, the message keeps its blocks and releases its carrier.
  function freezeBody(cur: ChatMessageData, content: string): Dict {
    const r = md.finishStream(content, (cur._mdStream as BlockStreamState | null | undefined) ?? null);
    return r
      ? Object.assign(renderFields(r, "_md", false), { _mdActiveText: "", _modelLoad: null, _stream: null })
      : { ...STREAM_RENDER_CLEAR };
  }

  // ── Beat: one frame loop for the three buffers and the shell output ──
  let image: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let active = false;
  let inProgress = false;
  let armedBody = false;
  let lastImage = 0;
  let lastShell = -Infinity;
  let lastTitle = -Infinity;
  let threadStreamed: HTMLElement | null = null;
  let lastText = 0;
  let caretTimer: ReturnType<typeof setTimeout> | null = null;
  let drag = false;
  let lastStep = 0;
  const budget = createBudget();
  const bodyFlush = createFlush();
  const vThinking = createFlush();
  const vNarration = createFlush();

  const now = (): number => performance.now();
  if (getCurrentScope())
    onScopeDispose(() => {
      turnOff();
      caretEnd();
    });
  const tabHidden = (): boolean => document.visibilityState === "hidden";

  function needed(): boolean {
    return !!f.thinkBuf || !!f.preContentBuf || (armedBody && !!f.streamBuf) || f.shellPend.size > 0 || drag;
  }

  // Only scroll write during a reply: glide toward the new bottom (the thread's size observer lets it), never more than two lines of lag, stopped as soon as a write stops advancing (real bottom above the estimate: zoom, physical pixels); immediate with reduced motion and hidden tab.
  function followBottom(t: number, immediate: boolean): void {
    const dt = drag ? Math.min(100, Math.max(4, t - lastStep)) : IMAGE_MS;
    lastStep = t;
    drag = false;
    const el = e.chatContainer.value;
    if (el && !r.isUserScrolling.value) {
      ctx._lockAutoScroll?.();
      const top = el.scrollTop;
      const gap = el.scrollHeight - el.clientHeight - top;
      if (immediate || gap <= 1 || reducedMotion()) el.scrollTop = el.scrollHeight;
      else {
        const step = Math.max(1, gap * (1 - Math.exp(-dt / DRAG_MS)), gap - GAP_MAX_PX);
        el.scrollTop = top + step;
        drag = step < gap && el.scrollTop > top;
      }
    }
    markHeartbeat(drag);
  }

  // Full caret while the body is being written: the thread carries the class up to 400 ms after the last poured character; CSS then pulses the caret.
  function pouredText(el: HTMLElement | null, t: number): void {
    lastText = t;
    if (el !== threadStreamed) {
      threadStreamed?.classList.remove(STREAMED_TEXT);
      el?.classList.add(STREAMED_TEXT);
      threadStreamed = el;
    }
    if (threadStreamed && caretTimer === null) caretTimer = setTimeout(caretWait, CARET_WAIT_MS);
  }

  function caretWait(): void {
    const rest = lastText + CARET_WAIT_MS - now();
    caretTimer = null;
    if (rest > 0) caretTimer = setTimeout(caretWait, rest);
    else caretEnd();
  }

  function caretEnd(): void {
    if (caretTimer !== null) clearTimeout(caretTimer);
    caretTimer = null;
    threadStreamed?.classList.remove(STREAMED_TEXT);
    threadStreamed = null;
  }

  function cancelScheduling(): void {
    if (image !== null) cancelAnimationFrame(image);
    if (timer !== null) clearTimeout(timer);
    image = null;
    timer = null;
  }

  // Hidden tab: no frames; a timer pours everything at once (voice keeps reading).
  function schedule(): void {
    if (image !== null || timer !== null) return;
    if (tabHidden())
      timer = setTimeout(() => {
        timer = null;
        void beat(true);
      }, TAB_HIDDEN_MS);
    else
      image = requestAnimationFrame(() => {
        image = null;
        void beat(false);
      });
  }

  function onVisibility(): void {
    if (image === null && timer === null) return;
    cancelScheduling();
    schedule();
  }

  function arm(): void {
    if (!active) {
      active = true;
      lastImage = 0;
      document.addEventListener("visibilitychange", onVisibility);
    }
    schedule();
  }

  function turnOff(): void {
    cancelScheduling();
    if (active) document.removeEventListener("visibilitychange", onVisibility);
    active = false;
    lastImage = 0;
    drag = false;
    markHeartbeat(false);
  }

  function turnOffIfUnneeded(): void {
    if (active && !inProgress && !needed()) turnOff();
  }

  // Loaded messages are frozen: the patch replaces the object; shell output coalesces per step.
  function buildShell(msgs: readonly ChatMessageData[]): Map<number, ChatStep[]> {
    const out = new Map<number, ChatStep[]>();
    for (const [k, pend] of f.shellPend) {
      const sep = k.lastIndexOf(":");
      const idx = Number(k.slice(0, sep));
      const si = Number(k.slice(sep + 1));
      const base = out.get(idx) ?? msgs[idx]?.toolSteps;
      const st = base?.[si];
      if (!base || !st) continue;
      const steps = [...base];
      steps[si] = {
        ...st,
        shellOut: shellFoldPend(st, pend),
        shellSeq: Math.max(st.shellSeq || 0, pend.seq || 0),
      };
      out.set(idx, steps);
    }
    f.shellPend.clear();
    return out;
  }

  // Reasoning: `force` (stop, end of phase) pours the whole buffer; the status title is recomputed at most every 250 ms.
  function flushThinking(cur: ChatMessageData, force: boolean, t: number, dt: number): Dict | null {
    if (!f.thinkBuf) return null;
    const take = force ? f.thinkBuf.length : sliceChunk(vThinking, f.thinkBuf, t, dt);
    if (take <= 0) return null;
    // Reasoning of a previous call already set on its step: this one does not add to it.
    const fresh = !!cur._thinkingSet;
    const merge = (fresh ? "" : cur.thinking || "") + f.thinkBuf.slice(0, take);
    f.thinkBuf = f.thinkBuf.slice(take);
    if (force || t - lastTitle >= THINKING_TITLE_MS) {
      e.statusText.value = l.thinkingTitle(merge);
      lastTitle = t;
    }
    return Object.assign(
      { thinking: merge },
      cur._thinkingStartedAt && !fresh
        ? {}
        : {
            _thinkingStartedAt: f.thinkingReceivedAt ?? Date.now(),
            _thinkingEndedAt: undefined,
            _thinkingMs: undefined,
            _thinkingSet: false,
          },
    );
  }

  // Tool narration: same write as the body; `force` (end of phase, Stop) drains everything.
  function flushNarration(cur: ChatMessageData, force: boolean, t: number, dt: number): Dict | null {
    if (!f.preContentBuf) return null;
    const take = force ? f.preContentBuf.length : sliceChunk(vNarration, f.preContentBuf, t, dt);
    if (take <= 0) return null;
    const full = (cur._pendingPreContent || "") + f.preContentBuf.slice(0, take);
    f.preContentBuf = f.preContentBuf.slice(take);
    try {
      l.voice().onAssistantToolStream(full);
    } catch (err) {
      log.error("[voix]", err);
    }
    return Object.assign(applyPreRender(cur, full), { _statusLine: cur._statusLine || "" });
  }

  function flushBody(cur: ChatMessageData, force: boolean, t: number, dt: number): Dict | null {
    if (!f.streamBuf) return null;
    const take = force ? f.streamBuf.length : sliceChunk(bodyFlush, f.streamBuf, t, dt);
    if (take <= 0) return null;
    const content = (cur.content || "") + f.streamBuf.slice(0, take);
    f.streamBuf = f.streamBuf.slice(take);
    try {
      l.voice().onAssistantStream(content);
    } catch (err) {
      log.error("[voix]", err);
    }
    const html = extendActive(cur._mdActiveHtml ?? "", cur._mdActiveText ?? "", content);
    return html === null
      ? applyStreamRender(cur, content)
      : { content, isStreaming: true, _mdActiveHtml: html, _mdActiveText: content };
  }

  // The <pre> of the reasoning in progress: the last one in the thread.
  function preThinking(): HTMLElement | null {
    const pres = e.chatContainer.value?.querySelectorAll<HTMLElement>(
      "[data-think] pre, [data-reflexion] pre",
    );
    return pres && pres.length ? (pres[pres.length - 1] ?? null) : null;
  }

  // One beat: reasoning, narration, body, shell output, ONE message update (carrier or replacement), then the scroll write.
  async function run(force: boolean): Promise<void> {
    const t0 = now();
    const dt = lastImage ? t0 - lastImage : IMAGE_MS;
    lastImage = t0;
    const msgs = getStreamMsgs();
    const idx = streamIdx(msgs);
    const cur = msgs[idx];
    if (idx < 0 || !cur) {
      f.thinkBuf = "";
      f.preContentBuf = "";
      f.streamBuf = "";
      f.shellPend.clear();
      drag = false;
      return;
    }
    const p: Dict = {};
    const thinking = flushThinking(cur, force, t0, dt);
    const narration = flushNarration(cur, force, t0, dt);
    const body = armedBody ? flushBody(cur, force, t0, dt) : null;
    if (thinking) Object.assign(p, thinking);
    if (narration) Object.assign(p, narration);
    if (body) Object.assign(p, body);
    let shell: Map<number, ChatStep[]> | null = null;
    if (f.shellPend.size && (force || t0 - lastShell >= SHELL_FLUSH_MS)) {
      shell = buildShell(msgs);
      lastShell = t0;
    }
    const steps = shell?.get(idx);
    if (steps) p["toolSteps"] = steps;
    if (!thinking && !narration && !body && !shell?.size) {
      if (drag) followBottom(t0, force);
      return;
    }
    const pre = thinking ? preThinking() : null;
    const paste = !pre || pre.scrollHeight - pre.scrollTop - pre.clientHeight <= BOTTOM_PX;
    if (shell)
      for (const [i, st] of shell) {
        const other = msgs[i];
        if (i !== idx && other) msgs[i] = Object.assign({}, other, { toolSteps: st });
      }
    apply(msgs, idx, cur, p);
    if (body) pouredText(e.chatContainer.value, t0);
    const suit = !r.isUserScrolling.value && !!e.chatContainer.value;
    if ((narration || body) && suit) l.vsEnsureTail();
    await nextTick();
    if (thinking) {
      const after = preThinking();
      if (after && (paste || after !== pre)) after.scrollTop = after.scrollHeight;
    }
    followBottom(t0, force);
    noteCost(budget, now() - t0);
  }

  async function beat(tab: boolean): Promise<void> {
    if (inProgress) return;
    inProgress = true;
    let failure = false;
    try {
      if (!needed()) return;
      // Frame skipped by the budget: nothing is rendered, the glide in progress still advances.
      const t = now();
      if (!tab && skipFrame(budget, t)) {
        if (drag) followBottom(t, false);
        return;
      }
      await run(tab);
    } catch (err) {
      failure = true;
      log.error("[stream] heartbeat", err);
    } finally {
      inProgress = false;
      if (!failure && needed()) schedule();
      else turnOff();
    }
  }

  function flushThinkBuf(): void {
    if (!f.thinkBuf) return;
    const msgs = getStreamMsgs();
    const idx = streamIdx(msgs);
    const cur = msgs[idx];
    const p = idx >= 0 && cur ? flushThinking(cur, true, now(), IMAGE_MS) : null;
    if (idx < 0 || !cur) f.thinkBuf = "";
    else if (p) apply(msgs, idx, cur, p);
  }

  function stopThinkFlush(): void {
    const empty = !f.thinkBuf;
    flushThinkBuf();
    resetFlush(vThinking);
    if (!empty) turnOffIfUnneeded();
  }

  function flushPreContentBuf(force?: boolean): void {
    const msgs = getStreamMsgs();
    const idx = streamIdx(msgs);
    const cur = msgs[idx];
    if (idx < 0 || !cur) {
      f.preContentBuf = "";
      return;
    }
    const p = flushNarration(cur, !!force, now(), IMAGE_MS);
    if (!p) return;
    apply(msgs, idx, cur, p);
    if (!r.isUserScrolling.value && e.chatContainer.value) l.vsEnsureTail();
  }

  function stopPreContentFlush(): void {
    const empty = !f.preContentBuf;
    flushPreContentBuf(true);
    resetFlush(vNarration);
    if (!empty) turnOffIfUnneeded();
  }

  // The body is poured by the beat while armed; stopping does not empty the buffer (the caller reads it).
  function armStreamFlush(): void {
    armedBody = true;
    arm();
  }

  function stopStreamFlush(): void {
    const armed = armedBody;
    armedBody = false;
    resetFlush(bodyFlush);
    if (armed) turnOffIfUnneeded();
  }

  function receiveBody(text: string): void {
    f.streamBuf += text;
    noteArrival(bodyFlush, now(), text.length);
    armStreamFlush();
  }

  function receiveThinking(text: string): void {
    if (!text) return;
    if (!f.thinkBuf) f.thinkingReceivedAt = streamInstant(f);
    f.thinkBuf += text;
    noteArrival(vThinking, now(), text.length);
    arm();
  }

  function receiveNarration(text: string): void {
    if (!text) return;
    f.preContentBuf += text;
    noteArrival(vNarration, now(), text.length);
    arm();
  }

  // Abandon (new turn, replacement, detach): the requested parts lose their buffer and arming.
  function abandonStream(parts: StreamParts): void {
    if (parts.body) {
      armedBody = false;
      f.streamBuf = "";
      resetFlush(bodyFlush);
    }
    if (parts.thinking) {
      f.thinkBuf = "";
      resetFlush(vThinking);
    }
    if (parts.narration) {
      f.preContentBuf = "";
      resetFlush(vNarration);
    }
    if (parts.shell) f.shellPend.clear();
    turnOffIfUnneeded();
  }

  function shellFoldPend(st: { shellOut?: string | null }, pend: { chunk: string }): string {
    const acc = (st.shellOut || "") + pend.chunk;
    return acc.length > SHELL_MAX ? acc.slice(-SHELL_MAX) : acc;
  }

  // Coalesced shell output: one patch per step and per cadence, never one per chunk.
  function flushShellPend(): void {
    const msgs = getStreamMsgs();
    for (const [idx, steps] of buildShell(msgs)) patch(idx, { toolSteps: steps });
    lastShell = now();
    turnOffIfUnneeded();
  }

  function armShell(): void {
    arm();
  }

  return {
    getStreamMsgs,
    streamIdx,
    patch,
    setMsgUi,
    scrollToBottom,
    settleScrollBottom,
    applyStreamRender,
    applyPreRender,
    freezeBody,
    flushThinkBuf,
    stopThinkFlush,
    flushPreContentBuf,
    stopPreContentFlush,
    armStreamFlush,
    stopStreamFlush,
    receiveBody,
    receiveThinking,
    receiveNarration,
    abandonStream,
    shellFoldPend,
    flushShellPend,
    armShell,
  };
}
