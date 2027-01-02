// SPDX-License-Identifier: MIT
/** apps/core/src/loop/ports.ts — dépendances de la boucle pas encore portées (contexte d'usage et métriques B1-32, contrôle du raisonnement) et identifiants aléatoires : interfaces et pose. */
import { randomBytes } from "node:crypto";

import { bestEffortDetached, dormirMs } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type {
  ApprovalChatMode,
  ApprovalCustomRule,
  ApprovalMode,
  ApprovalRule,
  NamedHost,
} from "@elpis/contracts";

import { t } from "../language";
import { ErreurPortAbsent } from "../llm/ports";
import { LLMFailure } from "../llm/reprises";
import type { OutilIntegre } from "../tools/catalogue";

/** `shared_infra.observability.usage_ctx` : compte de l'appelant courant (`current_usage_ctx().user_id`), `null` s'il est inconnu. */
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

/** `shared_infra.llm.reasoning_control` : complétion en cours d'un chat, pour « Répondre maintenant » depuis n'importe quel worker. */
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

/** `shared_infra.db.log_metric(event_type, value, tags, user_id)` : best-effort, absent = métrique omise ; sans `userId`, le compte se déduit de `tags.user`. */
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

/** Métrique en arrière-plan (l'écriture en base ne retarde jamais la boucle) ; un échec est tracé (limité). */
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

/** `secrets.token_hex(n)` : 2n caractères hexadécimaux ; remplaçable par une suite déterministe (tests, goldens). */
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

/** Accesseur de l'exécution courante (`current_run`), relu à chaque mesure. */
export function installerExecutionCourante(f: (() => PortExecutionCourante | null) | null): void {
  executionCourante = f;
}

/** Exécution courante, `null` hors exécution suivie ou port absent. */
export function executionEnCours(): PortExecutionCourante | null {
  return executionCourante?.() ?? null;
}

/** `asyncio.sleep` de la boucle (pauses de relance) : remplaçable par une attente instantanée (goldens). */
let attente: ((s: number, signal?: AbortSignal) => Promise<void>) | null = null;

export function installerDormir(f: ((s: number, signal?: AbortSignal) => Promise<void>) | null): void {
  attente = f;
}

export function dormir(s: number, signal?: AbortSignal): Promise<void> {
  return attente ? attente(s, signal) : dormirMs(s * 1000, signal);
}

/** Captures et trames (`_desktop_session`, `_pw_session`, `_vision`, `tools/image_tool`) : branchées avec B1-19c ; absentes, rien n'est enrichi. */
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
  /** Nom de la capture de la vision rendue par `pw_page inspect` (`vision_<sid>_<n>.jpg`), sinon `null`. */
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

/** Ligne `tool_call_metrics` (observabilité, B1-32) : le compte est résolu par l'implémentation. */
export interface LigneMetriqueOutil {
  username: string;
  run_id: string;
  tool_name: string;
  status: string;
  duration_ms: number;
  error_short: string | null;
  category: string;
  call_id?: unknown;
  started_at?: number;
  exit_code?: number | null;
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

/** `usage_ctx.record_turn_usage` : UNE ligne de registre par tour (B1-32) ; best-effort, absent = rien d'enregistré. */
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
  /** `usage_scope` du tour : `title`, `compression`, `image_prompt`… (absent = scope courant). */
  scope?: string;
  /** Requêtes abouties du tour dont le moteur a rapporté le cache, et celles servies en partie par lui (absentes : appel unique). */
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

/** Liste de tâches persistée du chat (`chat.store.get_chat_todos`, compte résolu par l'implémentation). */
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

/** Événements de jobs d'une conversation joints au prochain résultat d'outil d'un tour actif (JB-07). */
interface PortJobsBoucle {
  /** Drapeau mémoire : vrai s'il y a peut-être des événements non livrés (aucune requête sinon). */
  enAttente(uid: number, chatId: string): boolean;
  /** Prise atomique, texte `<job_event>` à suffixer au résultat ; `null` sans événement. */
  prendrePourResultat(uid: number, chatId: string): Promise<string | null>;
}

let jobsBoucle: PortJobsBoucle | null = null;

export function installerJobsBoucle(impl: PortJobsBoucle | null): void {
  jobsBoucle = impl;
}

export function portJobsBoucle(): PortJobsBoucle | null {
  return jobsBoucle;
}

/** `run_scope` + `usage_scope` de l'observabilité (B1-32) : exécution et registre d'usage rattachés à un sous-agent. */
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

/** Exécute `fn` dans la portée ; sans port, `fn` seule. */
export function dansPorteeExecution<T>(p: PorteeExecution, fn: () => Promise<T>): Promise<T> {
  return porteeExecution ? porteeExecution(p, fn) : fn();
}

/** Le compte est-il suspendu ? Relu par la boucle à chaque étape ; absent, aucun contrôle. */
let compteSuspenduPort: ((uid: number) => Promise<boolean>) | null = null;

export function installerCompteSuspendu(f: ((uid: number) => Promise<boolean>) | null): void {
  compteSuspenduPort = f;
}

/** L'état du compte est illisible : le tour s'arrête sur une erreur générique (fail closed), jamais sur un Stop silencieux. */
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

/** Vrai si le compte est suspendu ; faux sans port ni compte ; lève `EtatCompteIllisible` (erreur journalisée) si la lecture échoue. */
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
