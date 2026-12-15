// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/details-run.ts — "Details" of a reply: execution timeline, totals and export, on the account or console side (ported from `chat/_run_details.js`). */
import { ref } from "vue";
import { z } from "zod";

import { fmtTokenCount, tokenBreakdown } from "../../utils/pure-utils.ts";
import type { TokenDetail } from "../../utils/pure-utils.ts";
import { downloadBlob } from "./export.ts";
import type { HttpClient } from "../../platform/http/client";
import { formatNumber, formatTime } from "../../platform/format";
import { failureMessage } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

interface RunDetailsState {
  runId: string;
  ids: string[];
  admin: boolean;
  loading: boolean;
  error: string;
  data: RunTimeline | null;
  open: Record<number, boolean>;
  exportError?: string;
}

interface TokenRow {
  input_tokens?: unknown;
  output_tokens?: unknown;
  cache_read_tokens?: unknown;
  thinking_tokens?: unknown;
  tool_tokens?: unknown;
  cache_creation_tokens?: unknown;
}

interface RunEvent extends TokenRow {
  type?: string;
  model?: string;
  tool_name?: string;
  kind?: string;
  status?: string;
  exit_code?: number | null;
  argument?: string;
  at?: number;
  duration_ms?: number;
  error_short?: string;
  result?: string;
  category?: string;
  args_bytes?: number | null;
  result_bytes?: number | null;
  source?: string;
  error_kind?: string;
  iterations?: number;
  run_id?: string;
}

interface ExecutionRun extends TokenRow {
  status?: string;
  started_at: number;
  ended_at?: number | null;
  tool_calls?: number;
  tool_errors?: number;
  prefill_ms?: number;
  decode_ms?: number;
  files_changed?: number;
  engine?: string;
  model?: string;
  sandbox_cpu_peak?: number | null;
  sandbox_mem_peak_mb?: number | null;
}

interface RunTimeline {
  run: ExecutionRun;
  events: RunEvent[];
}

/** Timeline received from `/timeline`: run and event list, or null if the shape is wrong. */
export function readTimeline(d: unknown): RunTimeline | null {
  if (!d || typeof d !== "object") return null;
  const o = d as { run?: unknown; events?: unknown };
  if (!o.run || typeof o.run !== "object") return null;
  const run = o.run as ExecutionRun;
  const events = Array.isArray(o.events)
    ? (o.events as unknown[]).filter((e): e is RunEvent => !!e && typeof e === "object")
    : [];
  return { run: { ...run, started_at: Number(run.started_at) || 0 }, events };
}

const KIND_LABELS: Readonly<Record<string, TextKey>> = {
  chat: "chat:modals.run_events.chat",
  routine: "chat:modals.run_events.routine",
  subagent: "chat:modals.run_events.subagent",
  compaction: "chat:modals.run_events.compaction",
  image: "chat:modals.run_events.image",
};

/** Header the console sets on its traced reads. */
const CONSOLE_HEADER = "X-Elpis-Console";
const basePath = (admin: boolean): string => (admin ? "/api/admin/runs/" : "/api/runs/");

export function runDuration(ms: unknown): string {
  const n = Math.round(Number(ms) || 0);
  if (n < 1000) return n + " ms";
  if (n < 60000) return formatNumber(n / 1000, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " s";
  return Math.floor(n / 60000) + " min " + Math.round((n % 60000) / 1000) + " s";
}

export function runEventLabel(ev: RunEvent | null | undefined): string {
  if (!ev) return "";
  if (ev.type === "llm") return t("chat:modals.run_events.model") + (ev.model ? " · " + ev.model : "");
  if (ev.type === "tool") return ev.tool_name || t("chat:modals.run_events.tool");
  if (ev.type === "child") return t(KIND_LABELS[ev.kind || ""] ?? "chat:modals.run_events.run");
  return "";
}

function breakdownOf(r: TokenRow | null | undefined): TokenDetail {
  return tokenBreakdown(
    r?.input_tokens,
    r?.output_tokens,
    r?.cache_read_tokens,
    r?.thinking_tokens,
    r?.tool_tokens,
  );
}

export function runInput(r: TokenRow | null | undefined): string {
  const b = breakdownOf(r);
  return b.cache
    ? t("chat:modals.run_events.input_cache", { tokens: fmtTokenCount(b.input), pct: b.cache_pct })
    : fmtTokenCount(b.input);
}

export function runOutput(r: TokenRow | null | undefined): string {
  const b = breakdownOf(r);
  return b.thinking
    ? t("chat:modals.run_events.output_thinking", {
        tokens: fmtTokenCount(b.output),
        thinking: fmtTokenCount(b.thinking),
      })
    : fmtTokenCount(b.output);
}

/** Exact counts, for the tile tooltip. */
export function runTokensTitle(r: TokenRow | null | undefined): string {
  const b = breakdownOf(r);
  const n = (x: number): string => formatNumber(x);
  const entry = { input: n(b.input), cache: n(b.cache), fresh: n(b.input_new) };
  const lines = [
    b.tools
      ? t("chat:modals.run_events.tokens_input_tools", { ...entry, tools: n(b.tools) })
      : t("chat:modals.run_events.tokens_input", entry),
    t("chat:modals.run_events.tokens_output", {
      output: n(b.output),
      thinking: n(b.thinking),
      response: n(b.response),
    }),
  ];
  const created = Number(r?.cache_creation_tokens) || 0;
  if (created) lines.push(t("chat:modals.run_events.tokens_cached", { n: n(created) }));
  return lines.join("\n");
}

export function runEventMeta(ev: RunEvent | null | undefined): string {
  if (!ev) return "";
  if (ev.type === "llm") return runInput(ev) + " → " + runOutput(ev);
  if (ev.type === "tool") {
    const parts: string[] = [];
    if (ev.exit_code !== null && ev.exit_code !== undefined)
      parts.push(t("chat:page.dock.exit_code", { code: ev.exit_code }));
    if (ev.argument) parts.push(ev.argument);
    return parts.join(" · ");
  }
  if (ev.type === "child") return ev.status || "";
  return "";
}

export function runEventState(ev: RunEvent | null | undefined): string {
  const s = String(ev?.status || "ok");
  if (s === "ok" || s === "success") return "ok";
  if (s === "cancelled" || s === "aborted") return "stop";
  return "error";
}

export function runClock(ts: unknown): string {
  return formatTime(Number(ts) * 1000);
}

export function setupRunDetails(_vue: unknown, ctx: { readonly http: HttpClient }) {
  const runDetails = ref<RunDetailsState | null>(null);
  const { http } = ctx;
  // A reply arriving after close or tab change writes nothing.
  const current = (id: string): RunDetailsState | null =>
    runDetails.value && runDetails.value.runId === id ? runDetails.value : null;

  async function showRunDetails(
    runId: string,
    ids?: readonly string[] | null,
    opts?: { admin?: boolean },
  ): Promise<void> {
    const list = Array.isArray(ids) && ids.length ? [...ids] : [runId];
    const admin = opts && typeof opts.admin === "boolean" ? opts.admin : !!runDetails.value?.admin;
    runDetails.value = { runId, ids: list, admin, loading: true, error: "", data: null, open: {} };
    const r = await http.request(
      basePath(admin) + encodeURIComponent(runId) + "/timeline",
      {},
      { schema: z.unknown() },
    );
    const d = current(runId);
    if (!d) return;
    if (r.type !== "ok") {
      const message =
        r.type === "rejected" && r.status === 404
          ? t("chat:modals.run_events.details_gone")
          : failureMessage(r, t("chat:modals.run_events.details_failed"), {
              network: t("chat:modals.run_events.details_network"),
            });
      runDetails.value = {
        ...d,
        loading: false,
        error: message ?? t("chat:modals.run_events.details_short"),
      };
      return;
    }
    const data = readTimeline(r.value);
    runDetails.value = {
      ...d,
      loading: false,
      data,
      error: data ? "" : t("chat:modals.run_events.details_short"),
    };
  }

  function openRunDetails(msg: { run_ids?: readonly unknown[] | null } | null | undefined): void {
    const ids = Array.isArray(msg?.run_ids)
      ? msg.run_ids.filter((x): x is string => typeof x === "string" && !!x)
      : [];
    const last = ids[ids.length - 1];
    if (last) void showRunDetails(last, ids, { admin: false });
  }

  function closeRunDetails(): void {
    runDetails.value = null;
  }

  function toggleRunEvent(i: number): void {
    const d = runDetails.value;
    if (d) runDetails.value = { ...d, open: { ...d.open, [i]: !d.open[i] } };
  }

  function runExportHref(id: string): string {
    return basePath(!!runDetails.value?.admin) + encodeURIComponent(id) + "/export";
  }

  /** Console-side export: fetch with the console header (a navigation link cannot carry it), then save; a refusal shows in the window. */
  async function exportRun(id: string): Promise<void> {
    const fail = (exportError: string): void => {
      const d = current(id);
      if (d) runDetails.value = { ...d, exportError };
    };
    fail("");
    const r = await http.bytes(runExportHref(id), { headers: { [CONSOLE_HEADER]: "1" } });
    if (r.type === "ok") {
      downloadBlob(r.value, `execution-${id}.json`);
      return;
    }
    const message = failureMessage(r, t("chat:modals.run_events.export_failed"), {
      detail: true,
      network: t("chat:modals.run_events.export_network"),
    });
    if (message !== null) fail(message);
  }

  return {
    runDetails,
    openRunDetails,
    closeRunDetails,
    showRunDetails,
    toggleRunEvent,
    runDuration,
    runEventLabel,
    runEventMeta,
    runEventState,
    runClock,
    runExportHref,
    exportRun,
    runInput,
    runOutput,
    runTokensTitle,
  };
}
