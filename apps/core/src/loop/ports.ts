// SPDX-License-Identifier: MIT
/** apps/core/src/loop/ports.ts — dependencies of the loop set from outside (usage context and metrics, reasoning control) and random identifiers: interfaces and installers. */
import { randomBytes } from "node:crypto";

import { bestEffortDetached, dormirMs } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type {
  ApprovalChatMode,
  ApprovalCustomRule,
  ApprovalMode,
  ApprovalRule,
  NamedHost,
  ToolFailureCause,
} from "@elpis/contracts";

import { t } from "../language";
import { ErreurPortAbsent } from "../llm/ports";
import { LLMFailure } from "../llm/reprises";
import type { OutilIntegre } from "../tools/catalogue";

/** Account of the current caller, `null` if it is unknown. */
interface PortContexteUsage {
  utilisateurCourant(): number | null;
}

let portContexteUsage: PortContexteUsage | null = null;

export function installerContexteUsage(impl: PortContexteUsage | null): void {
  portContexteUsage = impl;
}

export function contexteUsage(): PortContexteUsage {
  if (portContexteUsage === null) throw new ErreurPortAbsent("usage context not installed");
  return portContexteUsage;
}

/** Running completion of a chat, for "Answer now" from any worker. */
export interface PortControleRaisonnement {
  noteCompletion(chatId: string, completionId: string, model: string, engineKey: string): void;
  clearCompletion(chatId: string): void;
}

let portControleRaisonnement: PortControleRaisonnement | null = null;

export function installerControleRaisonnement(impl: PortControleRaisonnement | null): void {
  portControleRaisonnement = impl;
}

export function controleRaisonnement(): PortControleRaisonnement {
  if (portControleRaisonnement === null) throw new ErreurPortAbsent("reasoning control not installed");
  return portControleRaisonnement;
}

/** Records a metric, best effort: absent = metric dropped; without `userId`, the account is taken from `tags.user`. */
type JournaliserMetrique = (
  type: string,
  valeur: number,
  tags: Record<string, unknown>,
  userId?: number | null,
) => unknown;

let metriques: JournaliserMetrique | null = null;

export function installerMetriquesBoucle(f: JournaliserMetrique | null): void {
  metriques = f;
}

/** Metric in the background (the database write never delays the loop); a failure is logged (throttled). */
export function logMetric(
  type: string,
  valeur: number,
  tags: Record<string, unknown>,
  userId: number | null = null,
): void {
  const ecrire = metriques;
  if (ecrire === null) return;
  bestEffortDetached("[loop] metric write", () => ecrire(type, valeur, tags, userId));
}

/** 2n random hexadecimal characters; can be replaced by a deterministic sequence (tests). */
let generateurHex: ((n: number) => string) | null = null;

export function installerTokenHex(f: ((n: number) => string) | null): void {
  generateurHex = f;
}

export function tokenHex(n = 32): string {
  return generateurHex ? generateurHex(n) : randomBytes(n).toString("hex");
}

/** Observability's `current_run()`: changed files and tool calls of the current run (best effort). */
export interface PortExecutionCourante {
  readonly id: string;
  ajouterFichiers(fichiers: readonly unknown[]): void;
  ajouterAppelOutil(categorie: string, statut: string): void;
}

let executionCourante: (() => PortExecutionCourante | null) | null = null;

/** Accessor of the current run, read again at each measurement. */
export function installerExecutionCourante(f: (() => PortExecutionCourante | null) | null): void {
  executionCourante = f;
}

/** Current run, `null` outside a tracked run or without the port. */
export function executionEnCours(): PortExecutionCourante | null {
  return executionCourante?.() ?? null;
}

/** The loop's sleep (retry pauses): can be replaced by an instant wait (tests). */
let attente: ((s: number, signal?: AbortSignal) => Promise<void>) | null = null;

export function installerDormir(f: ((s: number, signal?: AbortSignal) => Promise<void>) | null): void {
  attente = f;
}

export function dormir(s: number, signal?: AbortSignal): Promise<void> {
  return attente ? attente(s, signal) : dormirMs(s * 1000, signal);
}

/** Captures and frames of the desktop, browser and vision tools; absent, nothing is enriched. */
export interface PortVisionBureau {
  extractDesktopFrame(
    toolName: string,
    toolArgs: unknown,
    resultStr: unknown,
  ): Record<string, unknown> | null;
  desktopFramePath(token: string): string;
  registerDesktopFrameOwner(token: string, username: string): void | Promise<void>;
  extractPwScreenshotUrl(
    toolName: string,
    toolArgs: unknown,
    resultStr: unknown,
  ): { url: string; step: unknown; session_id: unknown } | null;
  /** Name of the vision capture returned by `pw_page inspect` (`vision_<sid>_<n>.jpg`), else `null`. */
  extractPwVisionCapture(toolName: string, toolArgs: unknown, resultStr: unknown): string | null;
  pwVerbOf(toolName: string, toolArgs: unknown): string;
  trackPwSessionOwnership(
    toolName: string,
    toolArgs: unknown,
    resultStr: unknown,
    username: string,
  ): Promise<void>;
  getLastScreenshotB64(chatKey: string): string | null;
  trackLastScreenshotForVision(chatKey: string, chemin: string): Promise<void>;
  clearLastScreenshotFor(chatKey: string): void;
  modelSupportsVision(model: string): Promise<boolean>;
}

let visionBureau: PortVisionBureau | null = null;

export function installerVisionBureau(impl: PortVisionBureau | null): void {
  visionBureau = impl;
}

export function portVisionBureau(): PortVisionBureau | null {
  return visionBureau;
}

/** Builds `view_image` for a run; absent, the run goes without it. */
type ImageViewer = (o: {
  userId: number;
  chatId: string | null;
  messages: readonly Dict[];
}) => Readonly<Record<string, OutilIntegre>>;

let viewer: ImageViewer | null = null;

export function installImageViewer(build: ImageViewer | null): void {
  viewer = build;
}

export function imageViewer(): ImageViewer | null {
  return viewer;
}

/** `tool_call_metrics` row (observability): the implementation resolves the account. */
export interface LigneMetriqueOutil {
  username: string;
  run_id: string;
  tool_name: string;
  status: string;
  duration_ms: number;
  error_short: string | null;
  category: string;
  /** Third-party server of the tool. */
  server_name?: string | null;
  call_id?: unknown;
  started_at?: number;
  exit_code?: number | null;
  /** Cause of a failure (`""`: succeeded, cancelled, or a command that exited non-zero) and the code the tool returned. */
  cause?: ToolFailureCause | "";
  error_code?: string;
  args_bytes?: number;
  result_bytes?: number;
}

let metriquesOutils: ((ligne: LigneMetriqueOutil) => unknown) | null = null;

export function installerMetriquesOutils(f: ((ligne: LigneMetriqueOutil) => unknown) | null): void {
  metriquesOutils = f;
}

export function metriqueOutil(): ((ligne: LigneMetriqueOutil) => unknown) | null {
  return metriquesOutils;
}

/** ONE usage ledger row per turn; best effort, absent = nothing recorded. */
export interface UsageTour {
  model: string;
  path: string;
  inputTokens: number;
  outputTokens: number;
  submittedTokens: number;
  thinkingTokens: number;
  usage: Record<string, unknown>;
  durationMs: number;
  iterations: number;
  status: string;
  errorKind?: string;
  /** Usage scope of the turn: `title`, `compression`, `image_prompt`… (absent = current scope). */
  scope?: string;
  /** Successful requests of the turn for which the engine reported the cache, and those it served in part (absent: single call). */
  cacheReportedCalls?: number;
  cacheHitCalls?: number;
}

let registreUsage: ((u: UsageTour) => unknown) | null = null;

export function installerRegistreUsage(f: ((u: UsageTour) => unknown) | null): void {
  registreUsage = f;
}

export function recordTurnUsage(u: UsageTour): void {
  const enregistrer = registreUsage;
  if (enregistrer === null) return;
  bestEffortDetached("[loop] turn usage record", () => enregistrer(u));
}

/** The chat's persisted todo list (the implementation resolves the account). */
export interface PortTodos {
  todosDuChat(username: string, chatId: string): Promise<readonly unknown[] | null>;
}

let todos: PortTodos | null = null;

export function installerTodos(impl: PortTodos | null): void {
  todos = impl;
}

export function portTodos(): PortTodos | null {
  return todos;
}

/** Approvals: the account's rules and default mode (as stored), the mode of a chat, what the cards allowed for it or for the account. */
export interface ApprovalPort {
  /** The account's settings (`uid` null: the defaults), whether the beta feature is on for it, and the chat's state (`chatId` null: none). */
  state(uid: number | null, chatId: string | null): Promise<ApprovalState>;
  /** Keeps what a card allowed for the rest of the chat, or (`chatId` null) for every chat of the account. */
  keep(uid: number, chatId: string | null, keys: readonly string[]): Promise<unknown>;
  /** Forgets one of them; false when the chat is not this account's. */
  revoke(uid: number, chatId: string | null, key: string): Promise<boolean>;
  /** The rule each host falls under for the sandbox of the account, or its `browser`; null where its network refuses the host by itself. */
  networkRules(
    uid: number,
    hosts: readonly NamedHost[],
    browser: boolean,
  ): Promise<readonly (NetworkRule | null)[]>;
}

export type NetworkRule = "network_lan" | "network_internet";

/** What the approvals of a batch read in one call; `grants` holds what the chat and the account keep allowed. */
export interface ApprovalState {
  readonly enabled: boolean;
  readonly rules: Readonly<Record<ApprovalRule, ApprovalMode>>;
  readonly mode: ApprovalChatMode;
  readonly custom: readonly ApprovalCustomRule[];
  readonly sensitive: readonly string[];
  readonly sensitiveMode: ApprovalMode;
  readonly grants: readonly string[];
}

let approvals: ApprovalPort | null = null;

export function installApprovals(impl: ApprovalPort | null): void {
  approvals = impl;
}

export function approvalPort(): ApprovalPort | null {
  return approvals;
}

/** Job events of a chat, appended to the next tool result of an active turn. */
interface PortJobsBoucle {
  /** In-memory flag: true if there may be undelivered events (no query otherwise). */
  enAttente(uid: number, chatId: string): boolean;
  /** Atomic take: the `<job_event>` text to append to the result; `null` without an event. */
  prendrePourResultat(uid: number, chatId: string): Promise<string | null>;
}

let jobsBoucle: PortJobsBoucle | null = null;

export function installerJobsBoucle(impl: PortJobsBoucle | null): void {
  jobsBoucle = impl;
}

export function portJobsBoucle(): PortJobsBoucle | null {
  return jobsBoucle;
}

/** Run and usage scope of observability: the run and the usage ledger are attached to a sub-agent. */
export interface PorteeExecution {
  genre: string;
  userId: number | null;
  chatId: string;
  model: string;
  engine: string;
  parentId?: string;
}

let porteeExecution: (<T>(p: PorteeExecution, fn: () => Promise<T>) => Promise<T>) | null = null;

export function installerPorteeExecution(
  f: (<T>(p: PorteeExecution, fn: () => Promise<T>) => Promise<T>) | null,
): void {
  porteeExecution = f;
}

/** Runs `fn` in the scope; without a port, `fn` alone. */
export function dansPorteeExecution<T>(p: PorteeExecution, fn: () => Promise<T>): Promise<T> {
  return porteeExecution ? porteeExecution(p, fn) : fn();
}

/** Is the account suspended? Read again by the loop at each step; absent, no check. */
let compteSuspenduPort: ((uid: number) => Promise<boolean>) | null = null;

export function installerCompteSuspendu(f: ((uid: number) => Promise<boolean>) | null): void {
  compteSuspenduPort = f;
}

/** The account's state is unreadable: the turn stops on a generic error (fail closed), never on a silent Stop. */
export class EtatCompteIllisible extends LLMFailure {
  override name = "EtatCompteIllisible";

  constructor(cause: unknown) {
    super(cause);
    Object.assign(this, {
      message: t("server:turn.error.account"),
      kind: "account_state",
      detail: t("server:turn.error.in_log"),
    });
  }
}

/** True if the account is suspended; false without a port or an account; throws `EtatCompteIllisible` (error logged) if the read fails. */
export async function compteSuspenduLu(
  userId: number | null | undefined,
  avertir: (message: string) => void,
): Promise<boolean> {
  if (!userId || compteSuspenduPort === null) return false;
  try {
    return await compteSuspenduPort(userId);
  } catch (e) {
    const code = e instanceof Error && "code" in e && typeof e.code === "string" ? ` ${e.code}` : "";
    avertir(
      `[run_chat_multi_mcp] account state unreadable (user=${userId}, ` +
        `${e instanceof Error ? e.name : "non-error"}${code}): turn refused`,
    );
    throw new EtatCompteIllisible(e);
  }
}
