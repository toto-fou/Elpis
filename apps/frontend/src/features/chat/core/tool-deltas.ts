// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/tool-deltas.ts — live writing into the editor of `write_file`/`edit_file` calls (ported from `app-chat.js`): JSON arguments decoded as fragments arrive, Monaco streams opened, closed and cancelled, status label of calls being generated. */
import {
  extractJsonScalar,
  makeToolStreamKey,
  pullJsonStringField,
  reEsc,
} from "../../../utils/helpers-json.ts";
import type { StringFieldState } from "../../../utils/helpers-json.ts";
import { fmtTokenCount } from "../../../utils/pure-utils.ts";
import type { ChatCore } from "./links.ts";
import type { StreamData } from "./types.ts";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";

interface WriteState {
  key: string;
  chatId: string;
  iter: number;
  index: number;
  nameBuf: string;
  argsBuf: string;
  toolName: string;
  toolKind: "write" | "edit" | null;
  path: string | null;
  relPath: string | null;
  mode: string | null;
  action: string | null;
  oldStrState: StringFieldState | null;
  oldStr: string | null;
  startLine: number | null;
  endLine: number | null;
  opened: boolean;
  failed: boolean;
  streamFieldState: StringFieldState | null;
  streamField: "content" | "new_str" | null;
  preSnapshot?: string | null;
  markerFor?: string;
  markerRe?: RegExp;
  markerScan?: number;
}

const free = (v: unknown): boolean => !v || v === "local" || String(v).startsWith("__");

export function createToolDeltas(c: ChatCore) {
  const { r, ctx, l } = c;
  const states = new Map<string, WriteState>();
  // Queue per key: a fragment runs only after the previous one (Monaco cursor order).
  const files = new Map<string, Promise<void>>();
  const deltaNames = new Map<string, string>();
  const deltaSizes = new Map<string, number>();
  let deltaLabel = "";

  function finalizeWithoutSuccess(st: WriteState): void {
    if (st.opened && !st.failed && st.path)
      try {
        void ctx.streamFinalize?.(st.path, { success: false });
      } catch (err) {
        log.debug("[chat] editor stream finalize unavailable", err);
      }
  }

  // Closes the streams of a conversation (`local` and provisional ids: without a conversation, closed with any caller).
  function closeToolStreamsFor(chatId: string | null): void {
    const cid = chatId == null ? "" : String(chatId);
    for (const [k, v] of Array.from(states.entries())) {
      if (cid && !free(cid) && !free(v.chatId) && String(v.chatId) !== cid) continue;
      finalizeWithoutSuccess(v);
      states.delete(k);
      files.delete(k);
    }
  }

  function clearToolStreams(): void {
    states.clear();
    files.clear();
  }

  function handleToolCallDelta(data: StreamData, chatId: string, withoutOpening: boolean): Promise<void> {
    const key = makeToolStreamKey(chatId, data.iter, data.index);
    const before = files.get(key) || Promise.resolve();
    const suite = before.then(
      () => handleDelta(data, chatId, withoutOpening),
      () => handleDelta(data, chatId, withoutOpening),
    );
    files.set(key, suite);
    void suite
      .finally(() => {
        if (files.get(key) === suite) files.delete(key);
      })
      .catch((err: unknown) =>
        log.debug("[chat] tool stream delta failed (reported by its own caller)", err),
      );
    return suite;
  }

  async function preloadIfClosed(path: string): Promise<{ open: boolean; content: string | null }> {
    const models = ctx.models;
    const m = models ? models[path] : undefined;
    if (m && !m.isDisposed()) return { open: true, content: null };
    return { open: false, content: await l.prefetchSandboxFile(path) };
  }

  // Scalars come before the streamed field: extracted only before opening (otherwise O(n²)).
  function extractScalars(st: WriteState): void {
    if (!st.path) {
      const p = extractJsonScalar(st.argsBuf, "path");
      if (p && p.type === "string") {
        st.path = p.value;
        st.relPath = l.relPath(p.value);
      }
    }
    if (st.toolKind === "write" && !st.mode) {
      const mo = extractJsonScalar(st.argsBuf, "mode");
      if (mo && mo.type === "string") st.mode = mo.value.toLowerCase();
    }
    if (st.toolKind !== "edit") return;
    if (!st.action) {
      const ac = extractJsonScalar(st.argsBuf, "action");
      if (ac && ac.type === "string") st.action = ac.value.toLowerCase();
    }
    if (st.startLine === null) {
      const sl = extractJsonScalar(st.argsBuf, "start_line");
      if (sl && sl.type === "number") st.startLine = sl.value;
    }
    if (st.endLine === null) {
      const el = extractJsonScalar(st.argsBuf, "end_line");
      if (el && el.type === "number") st.endLine = el.value;
    }
    if (st.oldStr === null && st.action === "str_replace") {
      st.oldStrState ??= {};
      const res = pullJsonStringField(st.argsBuf, "old_str", st.oldStrState);
      if (res.found && res.complete) {
        const os = extractJsonScalar(st.argsBuf, "old_str");
        if (os && os.type === "string") st.oldStr = os.value;
      }
    }
  }

  // Opening: returns `null` while it must wait, `false` to give up, `true` if the stream is open.
  async function open(st: WriteState, path: string): Promise<boolean | null> {
    if (st.toolKind === "write") {
      const mode = st.mode || "write";
      if (mode === "b64" || mode === "mkdir") return false;
      let pre: string | null = null;
      if (mode === "append") pre = (await preloadIfClosed(path)).content;
      st.streamField = "content";
      return (
        (await ctx.streamOpenForWrite?.(path, { append: mode === "append", preloadContent: pre })) ?? false
      );
    }
    if (!st.action) return null;
    if (st.action === "delete") return false;
    const pre = await preloadIfClosed(path);
    if (!pre.open && pre.content === null) return false;
    const preloadContent = pre.content;
    const locate = (o: Record<string, unknown>): Promise<boolean> =>
      ctx.streamLocateEdit ? ctx.streamLocateEdit(path, { ...o, preloadContent }) : Promise.resolve(false);
    if (st.action === "str_replace") {
      if (st.oldStr === null) return null;
      st.streamField = "new_str";
      return locate({ action: "str_replace", old_str: st.oldStr });
    }
    if (st.action === "replace") {
      if (st.startLine === null || st.endLine === null) return null;
      st.streamField = "content";
      return locate({ action: "replace", start_line: st.startLine, end_line: st.endLine });
    }
    if (st.action === "insert") {
      if (st.startLine === null) return null;
      st.streamField = "content";
      return locate({ action: "insert", start_line: st.startLine });
    }
    return false;
  }

  async function handleDelta(data: StreamData, chatId: string, withoutOpening: boolean): Promise<void> {
    if (!r.settings.value.enable_editor) return;
    const key = makeToolStreamKey(chatId, data.iter, data.index);
    let st = states.get(key);
    // Log replay: writes already done, only an already open stream continues.
    if (withoutOpening && !st?.opened) return;
    if (!st) {
      st = {
        key,
        chatId,
        iter: Number(data.iter) || 0,
        index: Number(data.index) || 0,
        nameBuf: "",
        argsBuf: "",
        toolName: "",
        toolKind: null,
        path: null,
        relPath: null,
        mode: null,
        action: null,
        oldStrState: null,
        oldStr: null,
        startLine: null,
        endLine: null,
        opened: false,
        failed: false,
        streamFieldState: null,
        streamField: null,
      };
      states.set(key, st);
    }
    if (st.failed) return;
    if (data.name_delta) st.nameBuf += data.name_delta;
    if (data.args_delta) st.argsBuf += data.args_delta;
    if (!st.toolKind && st.nameBuf) {
      const n = st.nameBuf;
      if (/(^|_)write_file$/.test(n)) {
        st.toolKind = "write";
        st.toolName = "write_file";
      } else if (/(^|_)edit_file$/.test(n)) {
        st.toolKind = "edit";
        st.toolName = "edit_file";
      } else if (st.argsBuf.length > 0 || n.length > 40) {
        st.failed = true;
        return;
      }
    }
    if (!st.toolKind) return;
    if (!st.opened) extractScalars(st);
    if (!st.opened && !st.failed && st.path) {
      if (st.toolKind === "edit" && !st.action) return;
      const field = st.toolKind === "edit" && st.action === "str_replace" ? "new_str" : "content";
      // Marker of the streamed field searched only in the buffer tail (64 characters of overlap).
      if (st.markerFor !== field || !st.markerRe) {
        st.markerFor = field;
        st.markerRe = new RegExp('"' + reEsc(field) + '"\\s*:\\s*"');
        st.markerScan = 0;
      }
      const vu = st.markerRe.test(st.argsBuf.slice(Math.max(0, (st.markerScan || 0) - 64)));
      st.markerScan = st.argsBuf.length;
      if (!vu) return;
      const opened = await open(st, st.path);
      if (opened === null) return;
      // State purged during the waits: a stream opened on a detached state would be orphaned.
      if (states.get(key) !== st) {
        if (opened) finalizeWithoutSuccess({ ...st, opened: true, failed: false });
        return;
      }
      if (!opened) {
        st.failed = true;
        return;
      }
      st.opened = true;
      st.streamFieldState = {};
      ctx.showToast(t("chat:core.tools.editing", { path: st.relPath || st.path }));
    }
    if (st.opened && st.streamField && st.streamFieldState && st.path) {
      const res = pullJsonStringField(st.argsBuf, st.streamField, st.streamFieldState);
      if (res.chunk) ctx.streamWriteChunk?.(st.path, res.chunk);
      if (res.complete && st.toolKind === "edit" && st.action === "insert" && Number(st.startLine) === 0)
        if (res.chunk && !res.chunk.endsWith("\n")) ctx.streamWriteChunk?.(st.path, "\n");
    }
  }

  /** Closes the stream of the oldest open call of this chat whose name matches the result. */
  async function finalizeToolStream(
    data: StreamData,
    chatId: string,
    o: { resultStr?: unknown; finalContent: string | null; disk: unknown },
  ): Promise<{ handled: boolean; ok?: boolean; path?: string; preSnapshot?: string | null }> {
    const inFlight: Promise<void>[] = [];
    for (const [k, p] of files.entries()) if (k.startsWith((chatId || "local") + ":")) inFlight.push(p);
    if (inFlight.length)
      await Promise.all(
        inFlight.map((p) => p.catch((err: unknown) => log.debug("[chat] tool stream delta failed", err))),
      );
    const resultName = String(data.name || "").toLowerCase();
    const inputs = [...states.entries()]
      .filter(([, v]) => v.chatId === chatId && v.opened && !v.failed)
      .sort(([, a], [, b]) => a.iter - b.iter || a.index - b.index);
    let chosen = inputs.find(([, v]) => {
      const n = (v.toolName || "").toLowerCase();
      return !n || resultName.endsWith(n) || n.endsWith(resultName);
    });
    chosen ??= inputs[0];
    if (!chosen) return { handled: false };
    const [key, best] = chosen;
    let ok = true;
    try {
      const p: unknown = JSON.parse(typeof o.resultStr === "string" && o.resultStr ? o.resultStr : "{}");
      if (p && typeof p === "object" && (p as { ok?: unknown }).ok === false) ok = false;
    } catch (err) {
      log.debug("[chat] tool result is not JSON", err instanceof Error ? err.name : "unknown");
    }
    const preSnapshot = best.preSnapshot || null;
    const path = best.path || "";
    states.delete(key);
    await ctx.streamFinalize?.(path, { success: ok, finalContent: o.finalContent, disk: o.disk || null });
    return { handled: true, ok, path, preSnapshot };
  }

  // A stream still open here never received its result: the editor recovers its previous state.
  function purgeToolStreams(chatId: string): void {
    for (const [k, v] of Array.from(states.entries())) {
      if (v.chatId !== chatId) continue;
      finalizeWithoutSuccess(v);
      states.delete(k);
    }
  }

  /** Turn error: still-open streams of this chat cancelled (expected), then purged. */
  async function finalizeAllToolStreams(chatId?: string): Promise<void> {
    for (const v of Array.from(states.values())) {
      if (chatId !== undefined && v.chatId !== chatId) continue;
      if (v.opened && !v.failed && v.path)
        try {
          await ctx.streamFinalize?.(v.path, { success: false });
        } catch (err) {
          log.debug("[chat] editor stream finalize unavailable", err);
        }
    }
    if (chatId !== undefined) purgeToolStreams(chatId);
  }

  /** Stop: all open streams are cancelled, the state emptied. */
  function cancelAllToolStreams(): void {
    for (const v of states.values()) finalizeWithoutSuccess(v);
    states.clear();
  }

  // Iteration replayed or abandoned: its accumulators are dropped, the editor returns to its previous state.
  async function resetToolStreamsForIter(chatId: string, iter: unknown): Promise<void> {
    const pref = chatId + ":" + String(iter) + ":";
    const inFlight: Promise<void>[] = [];
    for (const [k, p] of files.entries())
      if (k.startsWith(pref))
        inFlight.push(p.catch((err: unknown) => log.debug("[chat] tool stream delta failed", err)));
    if (inFlight.length) await Promise.all(inFlight);
    for (const [k, v] of Array.from(states.entries())) {
      if (v.chatId !== chatId || v.iter !== iter) continue;
      finalizeWithoutSuccess(v);
      states.delete(k);
    }
  }

  // Arguments of a call being generated (name, size received from 1000 characters): label set only when it changes.
  function noteDeltaStatus(data: StreamData, idx: number): void {
    const k = String(data.iter) + ":" + String(data.index);
    const name = (deltaNames.get(k) || "") + (data.name_delta || "");
    if (data.name_delta) deltaNames.set(k, name);
    const argsLength = (deltaSizes.get(k) || 0) + (data.args_delta || "").length;
    deltaSizes.set(k, argsLength);
    const size = fmtTokenCount(argsLength);
    const label =
      argsLength >= 1000
        ? name
          ? t("chat:core.status.tool_call_named_volume", { name, size })
          : t("chat:core.status.tool_call_volume", { size })
        : name
          ? t("chat:core.status.tool_call_named", { name })
          : t("chat:core.status.tool_call");
    if (label === deltaLabel) return;
    const cur = l.getStreamMsgs()[idx];
    if (!cur) return;
    if (cur._statusLine && cur._statusKind !== "delta") return;
    deltaLabel = label;
    l.patch(idx, { _statusLine: label, _statusKind: "delta" });
  }

  function forgetDeltaNames(iter: unknown): void {
    for (const card of [deltaNames, deltaSizes])
      for (const k of Array.from(card.keys())) if (k.startsWith(String(iter) + ":")) card.delete(k);
    deltaLabel = "";
  }

  function resetDeltaStatus(): void {
    deltaNames.clear();
    deltaSizes.clear();
    deltaLabel = "";
  }

  function forgetDeltaLabel(): void {
    deltaLabel = "";
  }

  return {
    closeToolStreamsFor,
    clearToolStreams,
    handleToolCallDelta,
    finalizeToolStream,
    purgeToolStreams,
    finalizeAllToolStreams,
    cancelAllToolStreams,
    resetToolStreamsForIter,
    noteDeltaStatus,
    forgetDeltaNames,
    resetDeltaStatus,
    forgetDeltaLabel,
  };
}
