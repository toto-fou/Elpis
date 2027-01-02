// SPDX-License-Identifier: MIT
/** apps/core/src/loop/dispatch-outils.ts — the loop's tool calls (native channel and text channel): preparation, single call, shared batch, post-processing, anti-loop. */
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";

import { config } from "@elpis/config";
import {
  bestEffort,
  bestEffortDetached,
  CancelledError,
  estDict,
  estErreurAnnulation,
  formatGabarit,
  parseJsonLongInts,
  parseStoredJson,
  safeSlice,
  stringifyExactInts,
  trimChars,
  within,
} from "@elpis/common";
import type { ToolFailureCause } from "@elpis/contracts";
import type { McpConfig } from "@elpis/mcp";
import { parseToolArguments } from "@elpis/mcp-tools";
import { REFUS_TACHE_SOUS_AGENT, restaurerArgsOutil, sousAgentEnDict } from "@elpis/security";
import type { SousAgent } from "@elpis/security";
import { z } from "zod";
import type { Dict } from "@elpis/common";

import { CTX } from "../context/config-contexte";
import {
  argumentsTooDeep,
  CALL_ARGUMENTS_MAX_DEPTH,
  callArguments,
  callFunction,
  callId as idOf,
  callName,
  roleOf,
  toolCallsOf,
  tooDeepArgument,
} from "../llm/history-message";
import {
  ephemeral,
  mergeUserSuffix,
  pruneOldVisionFrames,
  VISION_KEEP,
  visionLimit,
} from "../context/elagage";
import { prepareToolResultForModel } from "../context/tool-result-view";
import { currentEngine } from "../llm/moteurs";
import type { ReportedUsage } from "../llm/usage";
import { noterObservation, outilsEnTexteDeclares } from "../llm/sonde-moteur";
import { journal } from "../journal";
import { t } from "../language";
import { isJsonReadError } from "./json-errors";
import type { ContexteParent, OutilIntegre } from "../tools/catalogue";
import { categorize, isHidden } from "../tools/categories";
import { toolTimeoutS } from "../tools/delais";
import { err } from "../tools/erreur-outil";
import { planApprovals } from "./approvals";
import { openNetworkGate } from "./network-approvals";
import type { Told } from "./network-approvals";
import {
  runMcpTool,
  flattenExceptionMessage,
  TOOL_QUEUE_WAIT_S,
  toolTimeoutJson,
} from "../tools/mcp/clients";
import { bornesDuLot } from "../tools/builtin/task/tour";
import { fetchRelayedBytes } from "../relay/services";
import * as Analyse from "./analyse-appels";
import {
  looksLikePureToolCallText,
  stripToolCallMarkup,
  TOOL_MARKUP_TRACE_RE,
  withStepReasoning,
} from "./analyse-appels";
import type { AppelTexte } from "./analyse-appels";
import { resultIsToolFailure } from "./contrat-resultat";
import { emit } from "./evenements";
import { flagArg, textArg } from "./call-arguments";
import { executeToolBatch } from "./execution-outils";
import type { RappelsOutil } from "./execution-outils";
import {
  compteSuspenduLu,
  executionEnCours,
  metriqueOutil,
  portJobsBoucle,
  portVisionBureau,
  tokenHex,
} from "./ports";
import type { PortVisionBureau } from "./ports";
import type { LoopDeps, RunContext, RunRecord } from "./run";
import type { PreparedCall } from "./prepared-call";
import type { LiveText } from "./texte-direct";

const log = journal("boucle.dispatch-outils");

/** A tool result as JSON: text decoded by `parseStoredJson` (a bare NaN or Infinity reads as null), any other value as it is. */
function lireJson(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  return parseStoredJson(raw);
}

/** Desktop frame of a result: `screenshot_*` fields set on the event, owner recorded, `annotation_frame` event returned. */
async function populateDesktopFrame(
  evt: Dict,
  toolName: string,
  toolArgs: unknown,
  resultStr: string,
  username: string,
  modelHasVision: boolean,
  chatKey: string,
): Promise<Dict | null> {
  const port = portVisionBureau();
  if (port === null) return null;
  const df = bestEffort("[loop] desktop frame extraction", () =>
    port.extractDesktopFrame(toolName, toolArgs, resultStr),
  );
  if (!df) return null;
  evt["screenshot_url"] = df["url"];
  evt["screenshot_step"] = df["step"];
  evt["screenshot_session"] = df["session_id"];
  const token = df["token"];
  if (typeof token === "string")
    await bestEffort("[loop] desktop frame owner", () => port.registerDesktopFrameOwner(token, username));
  const ret: Dict = {
    type: "annotation_frame",
    image_url: df["url"],
    img_w: df["img_w"],
    img_h: df["img_h"],
    boxes: df["boxes"],
    target: df["session_id"],
    sig: df["sig"] || "",
    ts: Date.now(),
  };
  if (modelHasVision && typeof token === "string") {
    bestEffort("[loop] desktop frame vision track", () => {
      const chemin = port.desktopFramePath(token);
      if (existsSync(chemin)) ret["_vision_track"] = [chatKey, chemin];
    });
  }
  return ret;
}

const SHA_RE = /^[0-9a-f]{64}$/u;

function sha(v: unknown): string | null {
  return typeof v === "string" && SHA_RE.test(v) ? v : null;
}

/** Changed files described by a result (compact format of the `tool_result`), at most 50. */
export function changedFilesOf(res: unknown): Dict[] {
  if (!estDict(res) || res["ok"] === false || res["error"] || res["dry_run"]) return [];
  const un = (d: Dict, change: string | null = null): Dict | null => {
    const p = d["path"];
    if (typeof p !== "string" || !p) return null;
    const e: Dict = {
      path: safeSlice(p, 0, 1024),
      change: safeSlice(change || (typeof d["change"] === "string" && d["change"]) || "modified", 0, 16),
      before: sha(d["old_sha256"]),
      after: sha(d["new_sha256"]),
    };
    for (const [src, dst] of [
      ["lines_added", "added"],
      ["lines_removed", "removed"],
    ] as const)
      if (
        (typeof d[src] === "number" && Number.isInteger(d[src])) ||
        typeof d[src] === "boolean" ||
        typeof d[src] === "bigint"
      )
        e[dst] = d[src];
    if (typeof d["from"] === "string") e["from"] = safeSlice(d["from"], 0, 1024);
    return e;
  };
  const fc = res["files_changed"];
  if (Array.isArray(fc)) {
    const sortie: Dict[] = [];
    for (const d of fc.slice(0, 50) as unknown[]) {
      const e = estDict(d) ? un(d) : null;
      if (e) sortie.push(e);
    }
    return sortie;
  }
  if (res["unchanged"] || res["action"] === "noop") return [];
  if (sha(res["new_sha256"]) && typeof res["path"] === "string") {
    const e = un(res, res["old_sha256"] === "" ? "created" : "modified");
    return e ? [e] : [];
  }
  return [];
}

/** Fields of a `tool_result` for the editor: changed files, mutated path (`repo/path` for `git_write`), dry run, final fingerprint. */
export function writeEventExtra(toolName: string, finalArgs: Dict, resultStr: unknown): Dict {
  const out: Dict = {};
  let res: unknown;
  try {
    res = lireJson(resultStr);
  } catch (e) {
    if (!isJsonReadError(e)) throw e;
    res = null;
  }
  bestEffort("[loop] changed files event", () => {
    const files = changedFilesOf(res);
    if (files.length) out["files"] = files;
  });
  bestEffort("[loop] write event extra", () => {
    const tn = (toolName || "").toLowerCase();
    if (!(tn.includes("write") || tn.includes("edit") || tn.includes("save"))) return;
    let wp = textArg(finalArgs, "path") || textArg(finalArgs, "filename");
    if (!wp) return;
    if (tn.endsWith("git_write")) {
      let repo = (textArg(finalArgs, "repo") ?? "").trim().replaceAll("\\", "/");
      for (const pref of ["/work/", "work/"])
        if (repo.startsWith(pref)) {
          repo = repo.slice(pref.length);
          break;
        }
      if (repo === "/work" || repo === "work") repo = "";
      const rel = wp.trim().replaceAll("\\", "/").replace(/^\/+/u, "");
      const base = trimChars(repo, "/");
      const joint = path.posix.join(base, rel);
      if (joint === "." || joint === "./" || joint.startsWith("..")) return;
      wp = joint;
    }
    out["path"] = wp;
    if (flagArg(finalArgs, "dry_run")) {
      out["dry_run"] = true;
      return;
    }
    if (estDict(res) && res["ok"] !== false && !res["error"]) {
      const s = res["next_expected_sha256"] || res["new_sha256"] || res["sha256"];
      if (typeof s === "string" && s.length === 64) out["sha256"] = s;
    }
  });
  return out;
}

/** Tool of a hidden category (model-side help): its events are marked `internal`. */
function toolIsInternal(toolName: string): boolean {
  if (!toolName) return false;
  return bestEffort("[loop] tool category", () => isHidden(categorize(toolName))) ?? false;
}

/** Best-effort `tool_call_metrics` row (current run, else the chat). */
export function recordToolCallMetricSafe(
  username: string,
  chatId: string | null,
  toolName: string,
  status: string,
  durationMs: number,
  m: {
    errorShort?: string | null;
    server?: string | null;
    callId?: unknown;
    startedAt?: number;
    exitCode?: number | null;
    cause?: ToolFailureCause | "";
    errorCode?: string;
    argsBytes?: number;
    resultBytes?: number;
  } = {},
): void {
  const f = metriqueOutil();
  if (f === null) return;
  bestEffortDetached("[loop] tool call metrics", () =>
    f({
      username,
      run_id: executionEnCours()?.id ?? (chatId || "chat"),
      tool_name: toolName,
      status,
      duration_ms: Math.trunc(durationMs),
      error_short: m.errorShort ?? null,
      category: categorize(toolName),
      server_name: m.server ?? null,
      call_id: m.callId,
      started_at: m.startedAt,
      exit_code: m.exitCode ?? null,
      cause: m.cause ?? "",
      error_code: m.errorCode ?? "",
      args_bytes: m.argsBytes,
      result_bytes: m.resultBytes,
    }),
  );
}

// ── Desktop anti-loop ────────────────────────────────────────────────────────

const CYCLE_ARG_KEYS = ["op", "id", "element_id", "query", "label", "text", "keys", "x", "y", "button"];
const CYCLE_HARDSTOP_MAX = 2;
const TRUNC_STREAK_MAX = 3;
const CTX_FULL_RATIO = 0.95;
const DESKTOP_OBSERVE_TOOLS = [
  "desktop_observe",
  "desktop_inspect",
  "desktop_read",
  "desktop_session",
  "desktop_screenshot",
];
const CYCLE_DECAY_ITERS = 15;

/** Signature of a desktop action: tool | stable arguments | fingerprint of the resulting screen. */
export function actionCycleSignature(toolName: string, args: Dict, frameSig: string): string {
  const parts = CYCLE_ARG_KEYS.filter(
    (k) => Object.hasOwn(args, k) && args[k] !== null && args[k] !== "",
  ).map((k) => `${k}=${textOrJson(args[k])}`);
  return `${toolName || ""}|${parts.join(",")}|${frameSig || ""}`;
}

/** Pushes the signature (window of 6); true if it appears there 3 times (window emptied). */
export function detectActionCycle(buffer: string[], signature: string, threshold = 3, window = 6): boolean {
  buffer.push(signature);
  if (buffer.length > window) buffer.splice(0, buffer.length - window);
  if (signature && buffer.filter((s) => s === signature).length >= threshold) {
    buffer.length = 0;
    return true;
  }
  return false;
}

/** Context window full (`true`), output cap (`false`) or undecidable (`null`) for a `length` cut. */
export function lengthCutIsCtxFull(usage: ReportedUsage, ctxSize: number | null | undefined): boolean | null {
  const window = typeof ctxSize === "number" && ctxSize > 0 ? Math.trunc(ctxSize) : 0;
  if (usage.unreadable || window <= 0 || usage.prompt <= 0) return null;
  return usage.prompt + usage.completion >= Math.trunc(window * CTX_FULL_RATIO);
}

export class CycleGuard {
  buffer: string[] = [];
  detections = 0;
  cleanStreak = 0;

  /** Desktop action run: its signature if it confirms a cycle, else `null` (observations never counted). */
  observe(toolName: string, finalArgs: Dict, frameSig: string): string | null {
    if (!(toolName || "").startsWith("desktop_") || DESKTOP_OBSERVE_TOOLS.includes(toolName)) return null;
    const sig = actionCycleSignature(toolName, finalArgs, frameSig);
    if (!detectActionCycle(this.buffer, sig)) return null;
    this.detections += 1;
    this.cleanStreak = 0;
    return sig;
  }

  get hardStopDue(): boolean {
    return this.detections >= CYCLE_HARDSTOP_MAX;
  }

  onProductive(): void {
    this.cleanStreak += 1;
    if (this.detections && this.cleanStreak >= CYCLE_DECAY_ITERS) {
      this.detections = 0;
      this.cleanStreak = 0;
    }
  }
}

// ── Single call ──────────────────────────────────────────────────────────────

/** Margin (s) left to the tool host to return its own timeout (command killed, output kept) before the core cuts the call at the deadline. */
export const GRACE_ECHEANCE_S = 3;

/** A sub-agent's call cut by its soft deadline: never run (`demarre` false) or interrupted, execution NOT confirmed. */
function coupureEcheanceJson(toolName: string, demarre: boolean, conclu = false): string {
  const fix =
    "Do not retry it and start nothing new: write your final report now and list under 'Left open' what this call was meant to do.";
  const cause = conclu ? "your parent asked you to wrap up" : "this sub-agent's time limit was reached";
  return JSON.stringify(
    demarre
      ? err(
          conclu ? "wrap_up" : "timeout",
          `${toolName} was cut off because ${cause}: execution NOT confirmed (it may have acted in part)`,
          { fix },
        )
      : err(conclu ? "wrap_up" : "time_limit", `${toolName} was NOT executed: ${cause}`, { fix }),
  );
}

/** One tool call: built-in (bounded and cancellable) or MCP server; always returned as JSON, only cancellation propagates. */
async function appelerOutil(
  toolName: string,
  finalArgs: Dict,
  toolCfgMap: ReadonlyMap<string, McpConfig>,
  builtinHandlers: ReadonlyMap<string, OutilIntegre["handler"]>,
  o: RappelsOutil,
): Promise<unknown> {
  const handler = builtinHandlers.get(toolName);
  if (handler) {
    const bto = toolTimeoutS(toolName);
    const abandon = new AbortController();
    try {
      o.signal?.throwIfAborted();
      const t0 = performance.now();
      const bh: unknown = handler(restaurerArgsOutil(toolName, finalArgs), {
        callId: o.callId ?? null,
        ...(o.parent ? { parent: o.parent } : {}),
        ...(o.rendreSiAnnule ? { rendreSiAnnule: o.rendreSiAnnule } : {}),
        ...(o.show ? { show: o.show } : {}),
        signal: abandon.signal,
      });
      if (bh instanceof Promise) {
        const reste = Math.max(0.5, bto - (performance.now() - t0) / 1000);
        const late = (): string => toolTimeoutJson(toolName, bto);
        return await within(bh, { ms: reste * 1000, late, signal: o.signal, abandon });
      }
      return bh;
    } catch (e) {
      if (estErreurAnnulation(e) || o.signal?.aborted) throw e;
      return JSON.stringify({ error: flattenExceptionMessage(e) });
    }
  }
  return runMcpTool(
    toolCfgMap,
    toolName,
    isLocalTool(toolCfgMap, toolName) ? finalArgs : restaurerArgsOutil(toolName, finalArgs),
    {
      meta: o.meta ?? null,
      onProgress: o.onProgress ?? null,
      onLog: o.onLog ?? null,
      timeoutS: toolTimeoutS(toolName),
      queueTimeoutS: TOOL_QUEUE_WAIT_S,
      signal: o.signal,
    },
  );
}

/** Calls a tool; a sub-agent's call does not run past its soft deadline (pool queue and the tool's own timeout included) nor past the wrap-up asked by its parent: cut, it follows the path of an unconfirmed execution, never replayed. */
export async function executeSingleToolCall(
  toolName: string,
  finalArgs: Dict,
  toolCfgMap: ReadonlyMap<string, McpConfig>,
  builtinHandlers: ReadonlyMap<string, OutilIntegre["handler"]>,
  o: RappelsOutil = {},
): Promise<unknown> {
  const echeance = o.sousAgent?.deadline_ms;
  if (echeance === undefined) return appelerOutil(toolName, finalArgs, toolCfgMap, builtinHandlers, o);
  const conclure = o.conclure ?? null;
  const reste = echeance - performance.now();
  if (conclure?.aborted || reste <= 0) return coupureEcheanceJson(toolName, false, conclure?.aborted);
  const coupe = new AbortController();
  const minuterie = setTimeout(() => coupe.abort(), reste + GRACE_ECHEANCE_S * 1000);
  const couper = (): void => coupe.abort();
  conclure?.addEventListener("abort", couper, { once: true });
  const signal = o.signal ? AbortSignal.any([o.signal, coupe.signal]) : coupe.signal;
  try {
    return await appelerOutil(toolName, finalArgs, toolCfgMap, builtinHandlers, { ...o, signal });
  } catch (e) {
    if (coupe.signal.aborted && !o.signal?.aborted)
      return coupureEcheanceJson(toolName, true, conclure?.aborted);
    throw e;
  } finally {
    clearTimeout(minuterie);
    conclure?.removeEventListener("abort", couper);
  }
}

/** Asset of a REMOTE tool host brought back through the relay to `chemin`; true if it is there. */
async function ensureLocalAsset(
  userId: number | null,
  chemin: string,
  cheminRelais: string,
): Promise<boolean> {
  if (chemin && existsSync(chemin)) return true;
  if (!userId || !cheminRelais) return false;
  const data =
    (await bestEffort("[loop] relayed asset fetch", () =>
      fetchRelayedBytes(Math.trunc(userId), cheminRelais),
    )) ?? null;
  if (!data || !data.length) return false;
  return (
    bestEffort("[loop] relayed asset write", () => {
      mkdirSync(path.dirname(chemin) || ".", { recursive: true });
      writeFileSync(chemin, data);
      return true;
    }) ?? false
  );
}

/** Vision capture returned by `pw_page inspect`, brought back through the relay and kept for the turn's image; without it, no image (never a stale one). */
async function suivreVisionPw(
  port: PortVisionBureau,
  userId: number | null,
  chatKey: string,
  args: Dict,
  resultat: string,
): Promise<void> {
  port.clearLastScreenshotFor(chatKey);
  const nom = port.extractPwVisionCapture("pw_page", args, resultat);
  if (nom === null) return;
  const chemin = path.join(process.env["PW_SCREENS_DIR"] || "/tmp/pw_screens", nom);
  if (await ensureLocalAsset(userId, chemin, `/api/playwright/screenshot/${nom}`))
    await port.trackLastScreenshotForVision(chatKey, chemin);
}

async function prefetchDesktopFrame(
  userId: number | null,
  toolName: string,
  resultStr: unknown,
): Promise<void> {
  const port = portVisionBureau();
  if (port === null || !userId || !(toolName || "").startsWith("desktop_")) return;
  const tok = bestEffort(
    "[loop] desktop frame token",
    () => port.extractDesktopFrame(toolName, null, resultStr)?.["token"],
  );
  if (typeof tok !== "string" || !tok) return;
  await ensureLocalAsset(userId, port.desktopFramePath(tok), `/api/desktop/frame/${tok}`);
}

/** `_meta` of a LOCAL tool call (identity outside the arguments, captures asked of the browser; `planApprovals` adds what the account closes to it); `null` for an external server. */
export function buildCallMeta(o: {
  isLocal: boolean;
  username: string;
  chatId: string | null;
  liveShell: boolean;
  callId: string;
  runLogTok: string;
  userId?: number | null;
  subagent?: SousAgent | null;
  webCaptures?: boolean;
  vision?: boolean;
}): Dict | null {
  if (!o.isLocal) return null;
  const meta: Dict = { username: o.username };
  if (o.userId) meta["user_id"] = String(Math.trunc(o.userId));
  if (o.chatId) meta["chat_id"] = o.chatId;
  if (o.liveShell) meta["live_shell"] = "1";
  if (o.webCaptures) meta["web_captures"] = "1";
  if (o.vision) meta["vision"] = "1";
  meta["call_id"] = o.callId;
  meta["log_token"] = `${o.runLogTok}:${o.callId}`;
  if (o.subagent) meta["subagent"] = sousAgentEnDict(o.subagent);
  return meta;
}

/** Result as a sub-agent sees it: without `disk_warning` (the parent already gets it). */
export function sansAlerteDisque(resultat: string): string {
  if (!resultat.includes('"disk_warning"')) return resultat;
  return editResult(resultat, (d) => {
    const { disk_warning: warning, ...rest } = d;
    return warning === undefined ? d : rest;
  });
}

/** Result of a command given with what it has to know of its connections, the program only saw them cut; first, as a long result loses its end. */
const withNetwork = (resultat: string, told: Told): string =>
  told.network === undefined ? resultat : editResult(resultat, (d) => ({ ...told, ...d }));

/** Result of a call that met something closed to it (`meta.closed`): the system only said that permission is denied, a search that it passed over what it could not read. */
function withClosed(resultat: string, closed: unknown): string {
  if (
    !Array.isArray(closed) ||
    closed.length === 0 ||
    !/permission.denied|skipped_unreadable/iu.test(resultat)
  )
    return resultat;
  const note = `The user's rules close ${closed.join(", ")} to you, and sudo with it. If that is what was denied or skipped, do not try to open it: go on without it or ask the user.`;
  return editResult(resultat, (d) => ({ closed_by_user: note, ...d }));
}

const SHOWN_MAX = 2000;
/** What the page gets of a result: its start; or the start of each of its texts when it holds an instruction of the user, which the step shows whole. */
function shownResult(resultat: string): string {
  const d = resultat.length > SHOWN_MAX && resultat.includes('"instruction":') ? readResult(resultat) : null;
  if (d?.["error"] !== "denied_by_user" && !Array.isArray(d?.["network"]))
    return safeSlice(resultat, 0, SHOWN_MAX);
  const cut = ([k, v]: [string, unknown]): [string, unknown] =>
    typeof v === "string" && k !== "instruction" ? [k, safeSlice(v, 0, SHOWN_MAX)] : [k, v];
  return stringifyExactInts(Object.fromEntries(Object.entries(d ?? {}).map(cut)));
}

/** `resultat` read when it is a JSON object, else null. */
function readResult(resultat: string): Dict | null {
  try {
    const d: unknown = parseStoredJson(resultat, parseJsonLongInts);
    return estDict(d) ? d : null;
  } catch (e) {
    if (!(isJsonReadError(e) || e instanceof RangeError)) throw e;
    return null;
  }
}

/** `resultat` changed by `edit` when it is a JSON object, else as it is. */
function editResult(resultat: string, edit: (d: Dict) => Dict): string {
  const d = readResult(resultat);
  const edited = d === null ? null : edit(d);
  return edited === d ? resultat : stringifyExactInts(edited);
}

/** Tool of the LOCAL server, recognised by its configuration (never by its name). */
export function isLocalTool(toolCfgMap: ReadonlyMap<string, McpConfig>, toolName: string): boolean {
  const c = toolCfgMap.get(toolName) ?? {};
  return c["command"] === "DEFAULT_LOCAL_PYTHON" || c["identity"] === "meta";
}

const CITATION_COUPEE =
  " This may be a false alarm: if you were only quoting or showing that text and did not decide to call a tool " +
  "yourself, do NOT call anything; continue your answer as plain text without repeating the markup.";

/** Call cut by `finish=length`: neither run nor persisted; the text is kept and a compact retry asked. */
async function handleTruncatedToolCall(
  ctx: RunContext,
  workingMessages: Dict[],
  iterClean: string,
  iteration: number,
  o: { channel: string; runHistory: Dict[] | null; ctxFull: boolean | null; citationPossible: boolean },
): Promise<void> {
  log.warn(
    `[run_chat_multi_mcp] tool_call ${o.channel} truncated (finish=length, iter ${iteration}) — ` +
      "call(s) NOT run, compact retry requested",
  );
  const reason = t(
    o.ctxFull === true
      ? "server:turn.cut_reason.context"
      : o.ctxFull === false
        ? "server:turn.cut_reason.cap"
        : "server:turn.cut_reason.length",
  );
  await emit(ctx.c.onEvent, { type: "info", text: t("server:turn.call_cut", { reason }) });
  if (iterClean) {
    const garde = { role: "assistant", content: iterClean };
    workingMessages.push(garde);
    o.runHistory?.push(garde);
  }
  const defaut =
    "[SYSTEM] Your previous tool call was cut off mid-emission when the generation hit its length limit: it is " +
    "incomplete and was NOT executed. Re-issue it MUCH more compactly — for example, to write a large file, split " +
    "it into several smaller successive writes (append mode) instead of one giant one.";
  const consigne =
    bestEffort("[loop] compact retry override", () => CTX.override("context.compact_retry", defaut)) ??
    defaut;
  workingMessages.push(ephemeral("user", o.citationPossible ? consigne + CITATION_COUPEE : consigne));
}

export class TruncationGuard {
  streak = 0;
  ctxFull = false;

  reset(): void {
    this.streak = 0;
    this.ctxFull = false;
  }

  /** A call cut off, handled without running it; the third in a row gives the cause that stops the run. */
  async cut(
    channel: string,
    ctx: RunContext,
    rec: RunRecord,
    workingMessages: Dict[],
    o: { usage: ReportedUsage; iterClean: string; iteration: number; citationPossible?: boolean },
  ): Promise<"ctx_saturated" | "gen_cap" | null> {
    const plein = lengthCutIsCtxFull(o.usage, rec.ctxSize);
    await handleTruncatedToolCall(ctx, workingMessages, o.iterClean, o.iteration, {
      channel,
      runHistory: rec.runToolHistory,
      ctxFull: plein,
      citationPossible: o.citationPossible ?? false,
    });
    this.streak += 1;
    if (plein === true) this.ctxFull = true;
    if (this.streak < TRUNC_STREAK_MAX) return null;
    await emit(ctx.c.onEvent, {
      type: "notice",
      level: "warn",
      message: t(this.ctxFull ? "server:turn.context_full" : "server:turn.generation_cap"),
    });
    log.warn(
      `[run_chat_multi_mcp] ${this.streak} tool calls cut off in a row (finish=length, ${channel}) ` +
        `${this.ctxFull ? "→ context full" : "by the generation cap — window NOT full"}, exit through the tool-limit path`,
    );
    return this.ctxFull ? "ctx_saturated" : "gen_cap";
  }
}

// ── Channels and batch preparation ───────────────────────────────────────────

export interface ChannelSpec {
  name: string;
  vision: boolean;
  fallbackWrapper: boolean;
  cycleNudge: string;
}

export const NATIF: ChannelSpec = Object.freeze({
  name: "natif",
  vision: true,
  fallbackWrapper: false,
  cycleNudge:
    "WARNING: you just repeated the same action several times with no change on screen. Stop replaying it: call " +
    "desktop_observe to re-read the real state, check you are targeting the right element (id/auto_id/label), then " +
    "try a DIFFERENT approach (another target, a keyboard shortcut, or report the blocker).",
});

export const TEXTE: ChannelSpec = Object.freeze({
  name: "texte",
  vision: false,
  fallbackWrapper: true,
  cycleNudge:
    "WARNING: you just repeated the same action several times with no change on screen. Stop replaying it: call " +
    "desktop_observe to re-read the real state, check you are targeting the right element, then try a DIFFERENT " +
    "approach.",
});

/** A value as text: text as written, nothing for `undefined`, any other JSON value as compact JSON text (a long integer as its digits). */
export function textOrJson(v: unknown): string {
  if (typeof v === "string") return v;
  if (v === undefined) return "";
  return stringifyExactInts(v);
}

/** Arguments without `_username` and `_chat_id` (the identity travels in `_meta`). */
function sansIdentite(args: Dict): Dict {
  return Object.fromEntries(Object.entries(args).filter(([k]) => k !== "_username" && k !== "_chat_id"));
}

/** The native channel's arguments decoded as JSON, an integer beyond 2^53 as a `bigint` (no text means none); text that is not JSON throws a SyntaxError, an integer that cannot be read exactly a RangeError. */
function argumentsNatifs(brut: string | null): unknown {
  return parseJsonLongInts(brut === null || brut === "" ? "{}" : brut);
}

/** The refusal of arguments that cannot be read exactly, naming the argument (top-level key) at fault when it is known, else the tool's arguments. */
function unreadableArguments(toolName: string, key: string | null, reason: Analyse.UnreadableReason): string {
  const one = key !== null;
  const subject = one ? `argument '${key}' of '${toolName}'` : `the arguments of '${toolName}'`;
  const fault =
    reason === "digits"
      ? `${one ? "holds" : "hold"} an integer of more than 4,300 digits, which cannot be read exactly`
      : `${one ? "is" : "are"} nested more than ${CALL_ARGUMENTS_MAX_DEPTH.toLocaleString("en-US")} levels deep`;
  const fix = reason === "digits" ? "shorter numbers" : "less nesting";
  return `${subject} ${fault} — tool NOT executed; resend ${one ? "it" : "them"} with ${fix}`;
}

/** The refusal of arguments text the exact reader cannot read; nested too deep for it, the argument a plain reading finds is named. */
function unreadableText(toolName: string, text: string, e: RangeError): string {
  const reason = Analyse.unreadableReason(e);
  return unreadableArguments(
    toolName,
    reason === "depth" ? tooDeepArgument(parseStoredJson(text)) : null,
    reason,
  );
}

/** The refusal of decoded arguments nested deeper than the loop runs, naming the top-level key that is; `null` when they are not that deep. */
function depthRefusal(toolName: string, args: unknown): string | null {
  return argumentsTooDeep(args) ? unreadableArguments(toolName, tooDeepArgument(args), "depth") : null;
}

/** A call refused for arguments the loop cannot read exactly (too many digits, too deep), kept in the history with none: its refusal names them, no later request carries them. */
function withoutArguments(tc: Dict): Dict {
  return { ...tc, function: { ...callFunction(tc), arguments: "{}" } };
}

const ANY_OBJECT = z.looseObject({});

/** The failure text of unparsable arguments the model reads: fixed wording plus the character position when the parser gives one, never the parser's own message (it varies with the Node version and quotes the input). */
function jsonFailure(error: SyntaxError): string {
  const position = /\bposition (\d+)/u.exec(error.message)?.[1];
  return position === undefined ? "not valid JSON" : `not valid JSON at position ${position}`;
}

/** The correction for arguments whose text decodes to JSON that is no object (an array, a number, text or a boolean); `null` means no argument. */
function notAnObject(toolName: string, decoded: unknown): Dict | null {
  if (decoded === null) return null;
  const r = parseToolArguments(toolName, ANY_OBJECT, decoded);
  return r.ok ? null : r.refusal;
}

/** Native channel: the turn's assistant message (the rest of the direct text emitted first; reasoning kept on the message, stored and sent back to the engine with each following request) and the prepared batch. */
export async function openNativeRound(
  ctx: RunContext,
  rec: RunRecord,
  workingMessages: Dict[],
  o: {
    live: LiveText;
    msg: Dict;
    toolCalls: unknown[];
    iterClean: string;
    iteration: number;
    iterThinking?: string;
  },
): Promise<PreparedCall[]> {
  rec.deltaPendingIter = null;
  const avant = stripToolCallMarkup(o.live.parts.join(""));
  if (avant) await o.live.emitRest(avant, { replaceOnDivergence: false });
  const prepared: PreparedCall[] = [];
  const unreadable = new Set<unknown>();
  o.toolCalls.forEach((tc, idx) => {
    if (!estDict(tc)) {
      log.warn(
        `[run_chat_multi_mcp] non-dict tool_call ignored (iter ${o.iteration}, idx ${idx}): ${JSON.stringify(tc)}`,
      );
      return;
    }
    const callId = idOf(tc) ?? `call_${o.iteration}_${idx}`;
    const toolName = callName(tc) ?? "";
    let argsError: string | Dict | null = null;
    const brut = callArguments(tc);
    const rawArguments = callFunction(tc)?.["arguments"];
    let args: unknown;
    try {
      args = estDict(brut) ? brut : argumentsNatifs(brut);
    } catch (e) {
      if (!(e instanceof SyntaxError || e instanceof RangeError)) throw e;
      args = {};
      if (e instanceof RangeError) unreadable.add(tc);
      argsError =
        e instanceof RangeError
          ? unreadableText(toolName, typeof brut === "string" ? brut : "{}", e)
          : `invalid JSON arguments for '${toolName}': ${jsonFailure(e)} — tool NOT executed; resend a valid JSON object ` +
            "(double quotes, no trailing comma)";
    }
    const deep = argsError === null ? depthRefusal(toolName, args) : null;
    if (deep !== null) {
      argsError = deep;
      args = {};
      unreadable.add(tc);
    }
    if (!estDict(args)) {
      argsError = notAnObject(toolName, args);
      args = {};
    }
    if (rawArguments !== undefined && rawArguments !== null && brut === null) {
      argsError = notAnObject(toolName, rawArguments);
    }
    prepared.push({
      call_id: callId,
      tool_name: toolName,
      final_args: sansIdentite(args as Dict),
      meta: buildCallMeta({
        ...ctx.c,
        isLocal: isLocalTool(ctx.c.toolCfgMap, toolName),
        callId,
        vision: NATIF.vision && ctx.c.modelHasVision,
      }),
      args_error: argsError,
    });
  });
  const calls = unreadable.size
    ? o.toolCalls.map((tc) => (unreadable.has(tc) && estDict(tc) ? withoutArguments(tc) : tc))
    : o.toolCalls;
  const round = withStepReasoning(
    { role: "assistant", content: o.iterClean || null, tool_calls: calls },
    o.iterThinking,
  );
  if (o.msg["_anthropic_thinking"]) round["_anthropic_thinking"] = o.msg["_anthropic_thinking"];
  workingMessages.push(round);
  rec.runToolHistory.push(round);
  return prepared;
}

/** A reply without native `tool_calls` read as text: prose (purged if it was only an unknown call) and calls to known tools. */
type TextReply = Awaited<ReturnType<typeof classifyTextReply>>;

/** Only a reply made of calls counts as one; markup at the end of a prose counts if the engine declares it has no tool parser. */
export async function classifyTextReply(
  ctx: RunContext,
  live: LiveText,
  iterClean: string,
  iteration: number,
) {
  let rawText = iterClean;
  let legacy = rawText ? Analyse.extractToolCalls(rawText) : null;
  if (!legacy) {
    const enQueue = Analyse.extractTrailingToolCalls(rawText);
    if (enQueue && (await outilsEnTexteDeclares(currentEngine()))) legacy = enQueue;
  }
  let unknownText = "";
  let unknownNames: string[] = [];
  const connus = new Set([...ctx.c.toolCfgMap.keys(), ...ctx.c.builtinHandlers.keys()]);
  if (legacy) {
    const retenus = legacy.filter(([n]) => typeof n === "string" && connus.has(n));
    if (!retenus.length) {
      if (looksLikePureToolCallText(rawText)) {
        log.warn(
          "[run_chat_multi_mcp] Tool call with unknown name(s) " +
            `${stringifyExactInts(legacy.map(([n]) => n))} — JSON removed from the final stream (iteration ` +
            `${iteration})`,
        );
        unknownText = rawText;
        unknownNames = [
          ...new Set(legacy.map(([n]) => (typeof n === "string" ? n : String(stringifyExactInts(n))))),
        ];
        rawText = "";
        iterClean = "";
        live.purger();
      }
      legacy = null;
    } else legacy = retenus;
  }
  if (legacy) noterObservation(currentEngine(), "outils_en_texte");
  const ouvert = legacy || Analyse.LAST_PARSE_DIAGNOSTIC ? null : Analyse.openCallAtEnd(rawText);
  /** The text stops inside a call to a known tool without being one: to be retried if it was cut by length, never run. */
  const appelOuvert = ouvert === "" || (ouvert !== null && connus.has(ouvert));
  return { rawText, iterClean, calls: legacy, appelOuvert, unknownText, unknownNames };
}

const MALFORMED_RETRY_MAX = 2;
const LOST_TOOL_CALL_NUDGE =
  "[SYSTEM] Your last message contained tool-call markup but NO tool call reached the tool channel — nothing was " +
  "executed. Re-emit the call now using the NATIVE tool-call mechanism of this API (do NOT write XML tags like " +
  "<tool_call> or <function=...> in your text). If you did not intend to call a tool, simply give your final answer " +
  "as plain text.";
const UNKNOWN_TOOL_ATTEMPT_MAX = 500;

function nudgeOutilInconnu(noms: readonly string[], tentative: string): string {
  return (
    `[SYSTEM] Your last message only tried to call ${noms.map((n) => `\`${n}\``).join(", ")}, which is not an ` +
    `available tool — nothing was executed. Your message was:\n${safeSlice(tentative, 0, UNKNOWN_TOOL_ATTEMPT_MAX)}\n` +
    "Call one of the tools you were given, or give your final answer as plain text."
  );
}

/** Bounded retries of an attempted call that ran nothing (unreadable, unknown tool, lost in the reasoning). */
export async function relaunchUnparsedCall(
  rec: RunRecord,
  workingMessages: Dict[],
  reply: TextReply,
  o: { live: LiveText; iterThinking: string; iteration: number; malformedRetry: number },
): Promise<[boolean, number]> {
  let essais = o.malformedRetry;
  if (!reply.calls && reply.rawText && Analyse.LAST_PARSE_DIAGNOSTIC) {
    if (essais < MALFORMED_RETRY_MAX) {
      essais += 1;
      log.warn(
        `[run_chat_multi_mcp] unparsable tool call (iter ${o.iteration}) — correction feedback sent to ` +
          `the model (${essais}/${MALFORMED_RETRY_MAX})`,
      );
      await o.live.flush();
      if (reply.iterClean) {
        const garde = withStepReasoning({ role: "assistant", content: reply.iterClean }, o.iterThinking);
        workingMessages.push(garde);
        rec.runToolHistory.push(garde);
      }
      workingMessages.push(ephemeral("user", Analyse.LAST_PARSE_DIAGNOSTIC));
      return [true, essais];
    }
    log.warn(
      `[run_chat_multi_mcp] unparsable tool call (iter ${o.iteration}) — retry cap reached (${MALFORMED_RETRY_MAX}), ` +
        "falling back to the final answer",
    );
  }
  if (!reply.calls && reply.unknownNames.length) {
    if (essais < MALFORMED_RETRY_MAX) {
      essais += 1;
      log.warn(
        `[run_chat_multi_mcp] call to an unknown tool ${JSON.stringify(reply.unknownNames)} (iter ` +
          `${o.iteration}) — retry requested from the model (${essais}/${MALFORMED_RETRY_MAX})`,
      );
      workingMessages.push(ephemeral("user", nudgeOutilInconnu(reply.unknownNames, reply.unknownText)));
      return [true, essais];
    }
    log.warn(
      `[run_chat_multi_mcp] call to an unknown tool (iter ${o.iteration}) — retry cap reached (${MALFORMED_RETRY_MAX}), ` +
        "final answer",
    );
  }
  if (!reply.calls && !(reply.rawText || "").trim() && TOOL_MARKUP_TRACE_RE.test(o.iterThinking || "")) {
    if (essais < MALFORMED_RETRY_MAX) {
      essais += 1;
      log.warn(
        `[run_chat_multi_mcp] call attempt lost in the reasoning (iter ${o.iteration}, no tool call ` +
          `received) — native retry requested from the model (${essais}/${MALFORMED_RETRY_MAX})`,
      );
      workingMessages.push(ephemeral("user", LOST_TOOL_CALL_NUDGE));
      return [true, essais];
    }
    log.warn(
      `[run_chat_multi_mcp] call attempt lost in the reasoning (iter ${o.iteration}) — retry cap ` +
        `reached (${MALFORMED_RETRY_MAX}), final answer`,
    );
  }
  return [false, essais];
}

/** Text channel: prepared batch and assistant message carrying SYNTHETIC `tool_calls` (unique `legacy_*` ids). */
export function openTextRound(
  ctx: RunContext,
  rec: RunRecord,
  workingMessages: Dict[],
  o: { rawText: string; calls: AppelTexte[]; finish: string; iteration: number; iterThinking?: string },
): PreparedCall[] {
  log.warn(
    `[run_chat_multi_mcp] Legacy tool-call fallback on iteration ${o.iteration} (finish_reason='${o.finish}')`,
  );
  const prepared: PreparedCall[] = [];
  const vus = new Set<string>();
  for (const m of workingMessages) {
    const calls = roleOf(m) === "assistant" ? toolCallsOf(m) : null;
    for (const tc of Array.isArray(calls) ? calls : []) {
      const id = idOf(tc);
      if (id !== null) vus.add(id);
    }
  }
  o.calls.forEach(([nom, brut], idx) => {
    const toolName = textOrJson(nom);
    let callId = `legacy_${o.iteration}_${idx}`;
    if (vus.has(callId)) callId = `${callId}_${tokenHex(3)}`;
    vus.add(callId);
    let args: unknown = brut;
    let refusal =
      brut instanceof Analyse.UnreadableArguments
        ? unreadableArguments(toolName, brut.key, brut.reason)
        : null;
    if (typeof args === "string") {
      const text = args;
      try {
        args = Analyse.parseCallJson(text);
      } catch (e) {
        if (e instanceof RangeError) refusal = unreadableText(toolName, text, e);
        else if (isJsonReadError(e)) args = { value: brut };
        else throw e;
      }
    }
    refusal ??= depthRefusal(toolName, args);
    const callArgs = refusal === null && estDict(args) ? args : null;
    const argsError =
      refusal ?? (callArgs !== null || args === undefined ? null : notAnObject(toolName, args));
    prepared.push({
      call_id: callId,
      tool_name: toolName,
      final_args: sansIdentite(callArgs ?? {}),
      meta: buildCallMeta({
        ...ctx.c,
        isLocal: isLocalTool(ctx.c.toolCfgMap, toolName),
        callId,
        vision: TEXTE.vision && ctx.c.modelHasVision,
      }),
      ...(argsError !== null ? { args_error: argsError } : {}),
    });
  });
  const round = withStepReasoning(
    {
      role: "assistant",
      content: stripToolCallMarkup(o.rawText) || null,
      tool_calls: prepared.map((p) => ({
        id: p.call_id,
        type: "function",
        function: { name: p.tool_name, arguments: stringifyExactInts(p.final_args) },
      })),
    },
    o.iterThinking,
  );
  workingMessages.push(round);
  rec.runToolHistory.push(round);
  return prepared;
}

/** Undelivered job events appended to the result the model sees, persisted as it is; in-memory flag first, no query otherwise. */
async function avecEvenementsJobs(
  uid: number | null,
  chatId: string | null,
  contenu: unknown,
): Promise<unknown> {
  const port = portJobsBoucle();
  if (port === null || !uid || !chatId || typeof contenu !== "string" || !port.enAttente(uid, chatId))
    return contenu;
  const texte = await bestEffort("[loop] job events joined to tool result", () =>
    port.prendrePourResultat(uid, chatId),
  );
  return texte ? `${contenu}\n\n${texte}` : contenu;
}

/** Appends `ligne` (after an empty line) to the text of the last tool result of the batch that ends `messages`, and notes it on the stored message (`harness_status`) for the replay; false, nothing changed, without such a result or when its content is not text. */
export function jalonDansDernierResultat(messages: Dict[], ligne: string): boolean {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m["role"] === "assistant") return false;
    if (m["role"] !== "tool") continue;
    const contenu = m["content"];
    if (typeof contenu !== "string") return false;
    messages[i] = { ...m, content: mergeUserSuffix(contenu, ligne) };
    m["harness_status"] = ligne;
    return true;
  }
  return false;
}

interface BatchOutcome {
  hadSuccess: boolean;
  cycleHardStopped: boolean;
}

/** What the run exposes to `task` for the time of the call (see `ContexteParent`). */
function contexteParent(rec: RunRecord): ContexteParent {
  return { demande: rec.demande, envoye: rec.envoye, outilsDuTour: [...rec.runToolHistory] };
}

/** Reads the account's state again before a tool: suspended = stop like a cancellation; a failed read is logged and stops the run with an error. */
async function arretSiCompteSuspendu(userId: number | null | undefined): Promise<void> {
  if (await compteSuspenduLu(userId, (m) => log.error(m))) throw new CancelledError("account suspended");
}

/** An image as the loop shows it to the model: a message of the run, never stored. */
function visionFrame(caption: string, url: string): Dict {
  return {
    role: "user",
    content: [
      { type: "text", text: caption },
      { type: "image_url", image_url: { url } },
    ],
    _ephemeral: true,
  };
}

/** Core shared by both channels: cancellation, `tool_call`, execution (serial or parallel), post-processing in the model's order, anti-loop. */
export async function runToolBatch(
  channel: ChannelSpec,
  ctx: RunContext,
  rec: RunRecord,
  deps: LoopDeps,
  workingMessages: Dict[],
  prepared: PreparedCall[],
  o: { iteration: number; cycle: CycleGuard },
): Promise<BatchOutcome> {
  const { onEvent, username, signal } = ctx.c;
  const instantane = (): Promise<void> => rec.emitPartialSnapshot(onEvent);
  const garde = <T>(p: Promise<T>): Promise<T> => rec.guardCancel(onEvent, p, signal);
  await Promise.resolve();
  if (ctx.cancelled()) {
    log.info("[run_chat_multi_mcp] Cancellation before tool_call");
    await instantane();
    throw new CancelledError("User canceled");
  }
  for (const p of prepared) {
    const evt: Dict = {
      type: "tool_call",
      name: p.tool_name,
      args: p.final_args,
      call_id: p.call_id,
    };
    if (toolIsInternal(p.tool_name)) evt["internal"] = true;
    await emit(onEvent, evt);
  }
  const resultsOut = rec.ouvrirLot(prepared);
  const cleared = new Set<string>();
  const approvals = {
    userId: ctx.c.userId,
    chatId: ctx.c.chatId,
    askApprovals: ctx.c.askApprovals === true,
    cleared,
    onEvent,
    signal,
  };
  const [bornes, refuseBefore] = await Promise.all([
    bornesDuLot(prepared, username),
    planApprovals(prepared, {
      ...approvals,
      offered: (tool) => ctx.c.builtinHandlers.has(tool) || ctx.c.toolCfgMap.has(tool),
      confirmations: ctx.c.confirmations,
      readOnlyTools: ctx.c.readOnlyTools,
    }),
  ]);
  const network = openNetworkGate(prepared, { ...approvals, allowedOnce: rec.allowedOnce });
  const lecteurParent = (): ContexteParent => contexteParent(rec);
  const seesImages = channel.vision && ctx.c.modelHasVision;
  const shown = new Map<string, Dict>();
  const resultats = await executeToolBatch(prepared, {
    ...ctx.c,
    resultsOut,
    executeSingle: (nom, args, r) => {
      if (ctx.c.subagent && nom === "task")
        return Promise.resolve(
          JSON.stringify(
            err(REFUS_TACHE_SOUS_AGENT.code, REFUS_TACHE_SOUS_AGENT.message, {
              fix: REFUS_TACHE_SOUS_AGENT.fix,
            }),
          ),
        );
      const execute = (): ReturnType<typeof executeSingleToolCall> =>
        executeSingleToolCall(nom, args, ctx.c.toolCfgMap, ctx.c.builtinHandlers, {
          ...r,
          sousAgent: ctx.c.subagent ?? null,
          conclure: ctx.c.conclure ?? null,
          ...(nom === "task" ? { parent: lecteurParent } : {}),
          ...(seesImages
            ? {
                show: (caption: string, jpeg: Uint8Array) =>
                  void shown.set(
                    r.callId ?? "",
                    visionFrame(caption, `data:image/jpeg;base64,${Buffer.from(jpeg).toString("base64")}`),
                  ),
              }
            : {}),
        });
      return network === null ? execute() : network.run(r.callId ?? "", execute);
    },
    recordMetric: deps.recordMetric,
    isToolFailure: resultIsToolFailure,
    onCancelSnapshot: instantane,
    iteration: o.iteration,
    bornes,
    avantOutil: () => arretSiCompteSuspendu(ctx.c.userId),
    ...(refuseBefore ? { refuseBefore } : {}),
  })
    .then(async (r) => {
      await network?.settle();
      return r;
    })
    .finally(() => network?.close());

  const port = portVisionBureau();
  let hadSuccess = false;
  let nudgeCycle = false;
  const visionsDifferees: Dict[] = [];
  const chatKey = `${username}:${ctx.c.chatKeySuffix}`;
  for (const [idx, p] of prepared.entries()) {
    const toolName = p.tool_name;
    const finalArgs = p.final_args;
    const callId = p.call_id;
    const result = resultats.get(idx) ?? JSON.stringify({ error: "no_result" });
    const brut = withClosed(withNetwork(result, network?.told(callId, result) ?? {}), p.meta?.["closed"]);
    const resultat = ctx.c.subagent ? sansAlerteDisque(brut) : brut;
    if (!resultIsToolFailure(resultat)) hadSuccess = true;
    const evt: Dict = {
      type: "tool_result",
      name: toolName,
      call_id: callId,
      result: shownResult(resultat),
      duration_ms: p.duration_ms ?? null,
    };
    Object.assign(evt, writeEventExtra(toolName, finalArgs, resultat));
    const fichiers = evt["files"];
    if (Array.isArray(fichiers) && fichiers.length)
      bestEffort("[loop] changed files count", () => executionEnCours()?.ajouterFichiers(fichiers));
    if (toolIsInternal(toolName)) evt["internal"] = true;
    const ss = port?.extractPwScreenshotUrl(toolName, finalArgs, resultat) ?? null;
    if (ss) {
      evt["screenshot_url"] = ss.url;
      evt["screenshot_step"] = ss.step;
      evt["screenshot_session"] = ss.session_id;
    }
    await garde(prefetchDesktopFrame(ctx.c.userId, toolName, resultat));
    const af = await populateDesktopFrame(
      evt,
      toolName,
      finalArgs,
      resultat,
      username,
      ctx.c.modelHasVision,
      chatKey,
    );
    if (af) {
      const suivi = af["_vision_track"] as [string, string] | undefined;
      delete af["_vision_track"];
      if (suivi && port) await garde(port.trackLastScreenshotForVision(suivi[0], suivi[1]));
      await garde(emit(onEvent, af));
      const sig = o.cycle.observe(toolName, finalArgs, typeof af["sig"] === "string" ? af["sig"] : "");
      if (sig !== null) {
        nudgeCycle = true;
        await garde(
          emit(onEvent, {
            type: "notice",
            level: "warn",
            message: t("server:turn.action_loop"),
          }),
        );
        log.warn(`[run_chat_multi_mcp] desktop action cycle detected (${sig}) — channel ${channel.name}`);
      }
    }
    if (port) await garde(port.trackPwSessionOwnership(toolName, finalArgs, resultat, username));
    await garde(emit(onEvent, evt));
    rec.recordFileMutation(evt, resultat);

    let contenu = prepareToolResultForModel(
      toolName,
      resultat,
      rec.ctxSize,
      ctx.c.model || config.LLAMA_MODEL || null,
    );
    if (channel.fallbackWrapper) {
      bestEffort("[loop] fallback wrapper", () => {
        const gabarit = CTX.override("result_formatting.fallback_wrapper", "");
        if (gabarit)
          contenu = formatGabarit(gabarit, {
            tool: toolName,
            result: textOrJson(contenu),
          });
      });
    }
    contenu = await avecEvenementsJobs(ctx.c.userId, ctx.c.chatId, contenu);
    const toolMsg: Dict = { role: "tool", tool_call_id: callId, content: contenu };
    workingMessages.push(toolMsg);
    rec.runToolHistory.push(toolMsg);

    if (!seesImages) continue;
    const frame = shown.get(callId);
    if (frame !== undefined) visionsDifferees.push(frame);
    const inspect =
      (toolName === "pw_page" && port?.pwVerbOf("pw_page", finalArgs) === "inspect") ||
      toolName === "desktop_observe";
    if (inspect && port) {
      if (toolName === "pw_page")
        await garde(suivreVisionPw(port, ctx.c.userId, chatKey, finalArgs, resultat));
      const img = port.getLastScreenshotB64(chatKey);
      if (img) {
        const defaut =
          "Here is the current screenshot of the page (compressed to 1024px wide). Use it alongside the 'inspect' " +
          "text to precisely locate visual elements.";
        const legende =
          bestEffort("[loop] vision caption override", () => CTX.override("vision.image_caption", defaut)) ??
          defaut;
        visionsDifferees.push(visionFrame(legende, img));
        log.info(
          `[vision] Screenshot injected after pw_page('inspect') (~${Math.floor(img.length / 1024)} KB)`,
        );
      }
    }
  }
  if (visionsDifferees.length) {
    workingMessages.push(...visionsDifferees);
    const elague = pruneOldVisionFrames(workingMessages, VISION_KEEP, visionLimit()) as Dict[];
    workingMessages.splice(0, workingMessages.length, ...elague);
  }
  let cycleHardStopped = false;
  if (nudgeCycle) {
    if (o.cycle.hardStopDue) {
      cycleHardStopped = true;
      await emit(onEvent, {
        type: "notice",
        level: "warn",
        message: t("server:turn.action_loop_stop"),
      });
      log.warn(
        `[run_chat_multi_mcp] desktop loop-guard hard stop (${channel.name}) after ${o.cycle.detections} cycles`,
      );
    } else workingMessages.push(ephemeral("user", channel.cycleNudge));
  }
  return { hadSuccess, cycleHardStopped };
}
