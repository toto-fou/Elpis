// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/stream/compression.ts — estimated progress of a context compression: durations past per path (median) and progress of the message's "compression" step (ported from `chat/_compression_ui.js`). */
import type { Ref } from "vue";
import { log } from "../../../platform/log";

// Storage key and default-duration keys are data: kept as is.
const KEY_HISTORY = "elpis_compression_history_v1";
const HISTORY_MAX = 10;
const DEFAULT_DURATIONS: Readonly<Record<string, number>> = {
  endpoint: 4000,
  external_model: 8000,
  self: 10000,
};

interface CompressionStatus {
  started_at?: number;
  est_ms?: number;
  [key: string]: unknown;
}

interface ProgressStep {
  _kind?: string;
  status?: string;
  progress?: number;
  [key: string]: unknown;
}

interface CompressionCtx {
  _getStreamMsgs(): readonly { toolSteps?: readonly ProgressStep[] | null }[];
  _patch(idx: number, patch: Record<string, unknown>): void;
}

function readHistory(): Record<string, number[]> {
  try {
    const raw = localStorage.getItem(KEY_HISTORY);
    const obj: unknown = raw ? JSON.parse(raw) : {};
    return obj && typeof obj === "object" ? (obj as Record<string, number[]>) : {};
  } catch (err) {
    log.debug("[chat] compression history unreadable", err);
    return {};
  }
}

/** Displayed progress: 0 → 70 % up to the estimate, then a slow asymptote toward 88 %. */
function progressOf(elapsedMs: number, estimatedMs: number): number {
  const ratio = elapsedMs / estimatedMs;
  const value = ratio <= 1 ? 70 * (1 - Math.pow(1 - ratio, 2)) : 70 + 18 * (1 - Math.exp(-(ratio - 1) * 0.6));
  return Math.min(88, Math.round(value * 10) / 10);
}

export function setupChatCompressionUI(
  _vue: unknown,
  refs: { compressionStatus: Ref<CompressionStatus | null>; compressionProgress: Ref<number> },
  ctx: CompressionCtx,
) {
  const { compressionStatus, compressionProgress } = refs;
  let timer: ReturnType<typeof setInterval> | null = null;
  let carrier: number | null = null;

  function _recordCompressionDuration(path: string, ms: number): void {
    if (!path || !ms || ms < 100 || ms > 600000) return;
    try {
      const history = readHistory();
      history[path] = (history[path] || []).concat([Math.round(ms)]).slice(-HISTORY_MAX);
      localStorage.setItem(KEY_HISTORY, JSON.stringify(history));
    } catch (err) {
      log.debug("[chat] compression history not stored", err);
    }
  }

  function _estimateCompressionMs(path: string): number {
    const history = readHistory()[path] || [];
    if (history.length === 0) return DEFAULT_DURATIONS[path] || DEFAULT_DURATIONS["self"] || 10000;
    const sorted = [...history].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)] ?? 10000;
  }

  function advanceStep(msgIdx: number, value: number): void {
    const current = ctx._getStreamMsgs()[msgIdx];
    const steps = current?.toolSteps;
    if (!Array.isArray(steps) || !steps.length) return;
    for (let i = steps.length - 1; i >= 0; i--) {
      const st = steps[i];
      if (st && st._kind === "compression" && st.status === "running") {
        if ((st.progress || 0) === value) return;
        const next = steps.slice();
        next[i] = { ...st, progress: value };
        ctx._patch(msgIdx, { toolSteps: next });
        return;
      }
    }
  }

  function _stopCompressionTick(): void {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    carrier = null;
  }

  function _startCompressionTick(msgIdx?: number): void {
    _stopCompressionTick();
    compressionProgress.value = 0;
    carrier = typeof msgIdx === "number" ? msgIdx : -1;
    timer = setInterval(() => {
      const status = compressionStatus.value;
      if (!status) {
        _stopCompressionTick();
        return;
      }
      const value = progressOf(Date.now() - (status.started_at || Date.now()), status.est_ms || 10000);
      compressionProgress.value = value;
      if (typeof carrier === "number" && carrier >= 0) {
        try {
          advanceStep(carrier, value);
        } catch (err) {
          log.debug("[chat] compression step advance skipped", err);
        }
      }
    }, 250);
  }

  return {
    _readCompressionHistory: readHistory,
    _recordCompressionDuration,
    _estimateCompressionMs,
    _startCompressionTick,
    _stopCompressionTick,
  };
}
