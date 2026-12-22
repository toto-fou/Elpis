// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/message/effects.ts — message effects (memory writes): lines drawn from tool steps, detail read from the operations log, undo. */
import type * as Vue from "vue";
import type { Ref } from "vue";
import { z } from "zod";

import type { HttpClient } from "../../../platform/http/client";
import { failureMessage } from "../../../platform/http/result";
import type { ApiResult } from "../../../platform/http/result";

import type { EffectDetail, EffectLine } from "./types.ts";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";
import { log } from "../../../platform/log";

interface EffectStep {
  _kind?: string;
  name?: string;
  status?: string;
  _is_error?: boolean;
  args?: Record<string, unknown> | null;
  result?: unknown;
}

interface MemoryLine extends EffectLine {
  action: string;
  store: string;
  title: string;
  storeLabel: string;
  running: boolean;
  error: boolean;
  full: boolean;
  unchanged: boolean;
  op: string;
  content: string;
  target: string;
  message: string;
  fix: string;
}

const LABEL_RUNNING = {
  add: "chat:message.memory.running.add",
  replace: "chat:message.memory.running.replace",
  remove: "chat:message.memory.running.remove",
  rewrite: "chat:message.memory.running.rewrite",
} as const satisfies Record<string, TextKey>;
const LABEL_DONE = {
  add: "chat:message.memory.done.add",
  replace: "chat:message.memory.done.replace",
  remove: "chat:message.memory.done.remove",
  rewrite: "chat:message.memory.done.rewrite",
} as const satisfies Record<string, TextKey>;
const LABEL_STORED = {
  user: "chat:message.memory.store.user",
  memory: "chat:message.memory.store.notes",
} as const satisfies Record<string, TextKey>;

/** The key of `action` in a table of literal keys, or `fallback`. */
function keyOf(table: Readonly<Record<string, TextKey>>, action: string, fallback: TextKey): TextKey {
  return Object.hasOwn(table, action) ? table[action]! : fallback;
}
// DOM cap; the visual cut on one line is done by `truncate`.
const MAX_TITLE = 140;

function firstLine(s: unknown, n: number): string {
  if (s == null) return "";
  let t = String(s).replace(/\r\n?/g, "\n");
  const nl = t.indexOf("\n");
  if (nl >= 0) t = t.slice(0, nl);
  t = t.trim();
  if (t.length > n)
    t =
      t
        .slice(0, n)
        .replace(/\s+\S*$/, "")
        .trim() + "…";
  return t;
}

export function isMemoryWrite(step: EffectStep | null | undefined): boolean {
  if (!step) return false;
  if (step._kind === "memory") return true;
  if (step.name !== "memory") return false;
  const a = String(step.args?.action || "").toLowerCase();
  return a === "add" || a === "replace" || a === "remove" || a === "rewrite";
}

export function isTasks(step: EffectStep | null | undefined): boolean {
  return !!step && (step._kind === "todo" || step.name === "todowrite");
}

export function outcome(step: EffectStep): Record<string, unknown> | null {
  const r = step.result;
  if (r && typeof r === "object") return r as Record<string, unknown>;
  if (typeof r !== "string" || !r) return null;
  try {
    const o: unknown = JSON.parse(r);
    return o && typeof o === "object" ? (o as Record<string, unknown>) : null;
  } catch (err) {
    log.debug("[chat] memory result is not JSON", err);
    return null;
  }
}

/** Line of a memory write; the key follows the log operation, else the position in the chat. */
function memoryLine(step: EffectStep, idx: number, scope: string): MemoryLine {
  const args = step.args || {};
  const action = String(args.action || "").toLowerCase();
  const store = String(args.store || "memory").toLowerCase();
  const result = outcome(step);
  const running = step.status === "running";
  const code = result && result.ok === false ? String(result.error || "") : "";
  const full = !running && code === "over_limit";
  const error = !running && !full && (!!step._is_error || !!(result && result.ok === false));
  const op = result && typeof result.op === "string" ? result.op : "";
  const unchanged =
    !running && !error && !full && action === "add" && !!result && result.ok === true && result.op === "";
  const target = args.target || args.old_text || "";
  const source = action === "remove" ? target || args.content || "" : args.content || target;
  const shown = typeof args.title === "string" && args.title.trim() ? args.title : source;
  let label: string;
  const runningLabel = t(keyOf(LABEL_RUNNING, action, "chat:message.memory.running.add"));
  if (running) label = runningLabel;
  else if (full) label = t("chat:message.memory.full");
  else if (error) label = t("chat:message.memory.failed", { label: runningLabel });
  else if (unchanged) label = t("chat:message.memory.already");
  else label = t(keyOf(LABEL_DONE, action, "chat:message.memory.done.add"));
  return {
    kind: "memory",
    key: op ? "mem:" + op : "mem:" + scope + ":" + idx,
    action,
    store,
    title: firstLine(shown, MAX_TITLE),
    label,
    storeLabel: Object.hasOwn(LABEL_STORED, store) ? t(LABEL_STORED[store as keyof typeof LABEL_STORED]) : "",
    running,
    error,
    full,
    unchanged,
    op,
    content: typeof args.content === "string" ? args.content : "",
    target: typeof target === "string" ? target : "",
    message: result && result.ok === false ? String(result.message || result.error || "") : "",
    fix: result && result.ok === false ? String(result.fix || "") : "",
  };
}

interface EffectsRefs {
  currentChatId?: Ref<string | null>;
}

interface EffectsCtx {
  readonly http: HttpClient;
  onMemoryChanged?: () => void;
  openSettingsTab?: (tab: string) => unknown;
}

interface MemoryCards {
  effectLinesFor(
    msg: { toolSteps?: readonly EffectStep[] | null } | null,
    msgIdx?: number | null,
  ): MemoryLine[];
  toolStepsForDisplay<T extends EffectStep>(steps: readonly T[] | null | undefined): T[];
  effectIsOpen(line: EffectLine | null | undefined): boolean;
  effectDetail(line: EffectLine | null | undefined): EffectDetail | null;
  toggleEffect(line: MemoryLine | null | undefined): void;
  undoMemoryEffect(line: EffectLine | null | undefined): Promise<void>;
  manageMemory(): void;
}

const record = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object";

const schemaBody = z.unknown();

/** The server's `detail` in the body of a refusal, or nothing. */
function refusalDetail(r: ApiResult<unknown>): string | null {
  if (!("error" in r)) return null;
  const j = r.error.raw;
  return record(j) && j.detail ? String(j.detail) : null;
}

/** Same contract as the former `setupChatMemoryCard(vue, refs, ctx)` in chat/_memory_card.js. */
export function createMemoryCards(
  vue: Pick<typeof Vue, "reactive"> | null,
  refs: EffectsRefs | null,
  ctx: EffectsCtx,
): MemoryCards {
  const reactive = vue?.reactive ?? (<T extends object>(o: T) => o);
  const openList = reactive<Record<string, boolean>>({});
  const details = reactive<Record<string, EffectDetail>>({});

  function lines(
    msg: { toolSteps?: readonly EffectStep[] | null } | null,
    msgIdx?: number | null,
  ): MemoryLine[] {
    if (!msg || !Array.isArray(msg.toolSteps)) return [];
    const chat = refs?.currentChatId?.value || "";
    const scope = String(chat) + ":" + (msgIdx == null ? "" : msgIdx);
    const out: MemoryLine[] = [];
    msg.toolSteps.forEach((step: EffectStep, i: number) => {
      if (isMemoryWrite(step)) out.push(memoryLine(step, i, scope));
    });
    return out;
  }

  // Steps shown in the work: without memory writes, task list or sub-agents (rendered separately).
  function toolStepsForDisplay<T extends EffectStep>(steps: readonly T[] | null | undefined): T[] {
    if (!Array.isArray(steps)) return [];
    return steps.filter(
      (s) => !isMemoryWrite(s) && !isTasks(s) && !(s && (s._kind === "task" || s.name === "task")),
    );
  }

  function effectIsOpen(line: EffectLine | null | undefined): boolean {
    return !!(line && openList[line.key]);
  }

  function effectDetail(line: EffectLine | null | undefined): EffectDetail | null {
    return (line && line.op && details[line.op]) || null;
  }

  async function loadDetail(op: string): Promise<void> {
    details[op] = { state: "loading", data: null, error: "" };
    const r = await ctx.http.request("/api/memory/ops/" + encodeURIComponent(op), {}, { schema: schemaBody });
    if (r.type === "ok") details[op] = { state: "ok", data: r.value as EffectDetail["data"], error: "" };
    else {
      const error = failureMessage(r, t("chat:message.memory.detail_unavailable"), {
        detail: true,
        network: t("chat:message.memory.detail_unavailable_network"),
      });
      details[op] = { state: "error", data: null, error: error ?? "" };
    }
  }

  function toggleEffect(line: MemoryLine | null | undefined): void {
    if (!line || line.kind !== "memory" || line.running) return;
    openList[line.key] = !openList[line.key];
    const d = line.op ? details[line.op] : null;
    if (openList[line.key] && line.op && (!d || d.state === "error")) void loadDetail(line.op);
  }

  async function undoMemoryEffect(line: EffectLine | null | undefined): Promise<void> {
    const op = line?.op;
    if (!op) return;
    const cur: EffectDetail = details[op] || { state: "ok", data: null, error: "" };
    if (cur.undoing) return;
    details[op] = { ...cur, undoing: true, error: "" };
    const r = await ctx.http.request(
      "/api/memory/ops/" + encodeURIComponent(op) + "/undo",
      { method: "POST" },
      { schema: schemaBody },
    );
    const j = r.type === "ok" ? r.value : null;
    if (r.type === "ok" && record(j) && j.op) {
      details[op] = { state: "ok", data: j.op as EffectDetail["data"], error: "" };
      try {
        ctx.onMemoryChanged?.();
      } catch (err) {
        log.debug("[chat] memory change callback failed", err);
      }
    } else if (r.type === "network") {
      details[op] = { ...cur, undoing: false, error: t("chat:message.memory.undo_network") };
    } else {
      const msg =
        r.type === "ok" || r.type === "server" || r.type === "invalid"
          ? t("chat:message.memory.undo_unconfirmed")
          : (refusalDetail(r) ?? t("chat:message.memory.undo_failed"));
      const r2 = await ctx.http.request(
        "/api/memory/ops/" + encodeURIComponent(op),
        {},
        { schema: schemaBody },
      );
      details[op] = {
        state: "ok",
        data: r2.type === "ok" ? (r2.value as EffectDetail["data"]) : cur.data,
        undoing: false,
        error: msg.charAt(0).toUpperCase() + msg.slice(1),
      };
    }
  }

  function manageMemory(): void {
    ctx.openSettingsTab?.("memory");
  }

  return {
    effectLinesFor: lines,
    toolStepsForDisplay,
    effectIsOpen,
    effectDetail,
    toggleEffect,
    undoMemoryEffect,
    manageMemory,
  };
}
