// SPDX-License-Identifier: MIT
/** apps/core/src/llm/reprises.ts — pannes LLM : fatale ou transitoire, famille et message actionnable, `Retry-After`, attente du chargement, backoff à gigue complète. */
import { estDict, warnThrottled, safeSlice } from "@elpis/common";
import { config } from "@elpis/config";
import { z } from "zod";

import { journal } from "../journal";
import { currentTarget } from "./cible";
import type { EntetesInit } from "./client-http";
import {
  CancelledError,
  ConnectError,
  ConnectTimeout,
  getLlmClient,
  HTTPStatusError,
  PoolTimeout,
  ReadTimeout,
  ReponseHttp,
  WriteTimeout,
  ResponseNotRead,
} from "./client-http";
import { dormir, engineUrlHeaders, monotonic } from "./llama-http";
import { currentEngine } from "./moteurs";

const log = journal("llm_retry");

const SLEEP_SLICE_S = 0.2;
const SUCCESS_MEMORY_S = 3600.0;

const lastSuccessByEngine = new Map<string, number>();

function currentEngineKey(): string {
  try {
    return currentEngine().key;
  } catch (e) {
    warnThrottled("[llm] current engine key unreadable", e);
    return "builtin";
  }
}

/** Après chaque appel LLM abouti : arme l'attente de redémarrage sur les erreurs de connexion suivantes. */
export function noteLlmSuccess(): void {
  lastSuccessByEngine.set(currentEngineKey(), monotonic());
}

/** Oublie l'historique des succès (isolation des tests). */
export function forgetLlmSuccess(): void {
  lastSuccessByEngine.clear();
}

/** Un appel a-t-il abouti récemment, dans ce process, sur le serveur de la cible courante ? */
export function engineWasAlive(): boolean {
  const ts = lastSuccessByEngine.get(currentEngineKey());
  return ts !== undefined && monotonic() - ts < SUCCESS_MEMORY_S;
}

/** Réglage lu à l'usage (pas figé au chargement). */
function cfg(nom: string, defaut: number): number {
  const v = (config as unknown as Record<string, unknown>)[nom];
  return typeof v === "number" ? v : defaut;
}

function codeStatut(e: HTTPStatusError): number {
  return e.response.statusCode;
}

/** A reply the provider stopped on its own policy (Claude `stop_reason: "refusal"`, OpenAI `finish_reason: "content_filter"`), with the category and explanation it gives. */
export class ProviderRefusal extends Error {
  override name = "ProviderRefusal";

  constructor(category: string | null = null, explanation: string | null = null) {
    super([category && `category ${category}`, explanation].filter(Boolean).join(": "));
  }
}

/** Rejouer la MÊME requête reproduira l'erreur : refus du fournisseur, 4xx hors 408, 409 et 429. */
export function llmErrorIsFatal(e: unknown): boolean {
  if (e instanceof ProviderRefusal) return true;
  if (!(e instanceof HTTPStatusError)) return false;
  const code = codeStatut(e);
  return code >= 400 && code < 500 && ![408, 409, 429].includes(code);
}

/** 503 de llama-server pendant le chargement d'un modèle. */
export function llmErrorIsLoading(e: unknown): boolean {
  return e instanceof HTTPStatusError && e.response.statusCode === 503;
}

const CTX_OVERFLOW_MARKERS = [
  "exceeds the available context size",
  "exceed the available context",
  "context size exceeded",
  "context_length_exceeded",
  "maximum context length",
  "too large to process",
  "prompt is too long",
  "n_ctx",
];

const ACCESS_MARKERS = [
  "can only be used",
  "not allowed",
  "not permitted",
  "no access",
  "not authorized",
  "unauthorized",
  "forbidden",
  "permission",
  "is disabled",
  "model is disabled",
  "insufficient_quota",
  "exceeded your current quota",
  "subscription",
  "free tier",
  "requires a paid",
];

export const KIND_CONTEXT_OVERFLOW = "context_overflow";
export const KIND_INVALID_REQUEST = "invalid_request";
export const KIND_FORBIDDEN = "forbidden";
export const KIND_RATE_LIMITED = "rate_limited";
export const KIND_REFUSED = "refused";
const KIND_LOADING = "loading";
const KIND_UNREACHABLE = "unreachable";
const KIND_TIMEOUT = "timeout";
export const KIND_UNKNOWN = "unknown";

/** Corps de la réponse d'erreur (`""` s'il n'est pas lisible, p. ex. flux jamais lu). */
export function errorBodyText(e: unknown, limit = 2000): string {
  const reponse = (e as { response?: { text?: unknown } } | null)?.response;
  if (reponse === null || reponse === undefined) return "";
  try {
    const t = reponse.text;
    return safeSlice(typeof t === "string" ? t : "", 0, limit);
  } catch (e2) {
    if (e2 instanceof ResponseNotRead) return "";
    throw e2;
  }
}

/** Text of a message field: text as is, `null` as absent, any other value (a list, an object) as compact JSON. */
const messageText = z
  .unknown()
  .optional()
  .transform((v): string | undefined => {
    if (v === null || v === undefined) return undefined;
    return typeof v === "string" ? v : JSON.stringify(v);
  });

/** Message fields of a provider error body: `error` as text or as an object, then the top level; any other form of `error` carries no message. */
const providerBodySchema = z.object({
  error: z
    .union([
      z.string(),
      z.object({ message: messageText, detail: messageText }),
      z.unknown().transform((): undefined => undefined),
    ])
    .optional(),
  message: messageText,
  detail: messageText,
});

/** The provider's own explanation in the body of a failed call (`{"error": {"message": …}}`, or a short one-line text), or `""`. */
export function providerMessage(e: unknown, limit = 220): string {
  const body = errorBodyText(e, 4000).trim();
  if (!body || body.slice(0, 1) === "<") return "";
  let message = "";
  let decoded: unknown = null;
  try {
    decoded = JSON.parse(body);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  if (estDict(decoded)) {
    const fields = providerBodySchema.parse(decoded);
    const err = fields.error;
    message = typeof err === "string" ? err : err?.message || err?.detail || "";
    if (!message) message = fields.message || fields.detail || "";
  } else if (decoded === null && [...body].length <= limit && !body.includes("\n")) message = body;
  const clean = message
    .split(/\s+/)
    .filter((word) => word !== "")
    .join(" ");
  return clean ? safeSlice(clean, 0, limit) : "";
}

/** Famille de panne, pour choisir le message montré à l'utilisateur. */
export function llmErrorKind(e: unknown): string {
  if (e instanceof ProviderRefusal) return KIND_REFUSED;
  if (e instanceof HTTPStatusError) {
    const code = codeStatut(e);
    const corps = errorBodyText(e).toLowerCase();
    if (CTX_OVERFLOW_MARKERS.some((m) => corps.includes(m))) return KIND_CONTEXT_OVERFLOW;
    if (code === 503) return KIND_LOADING;
    if (code === 429 || code === 529 || (code >= 500 && corps.includes("overloaded")))
      return KIND_RATE_LIMITED;
    if (code === 408) return KIND_TIMEOUT;
    if (code === 401 || code === 403) return KIND_FORBIDDEN;
    if (code >= 400 && code < 500 && ACCESS_MARKERS.some((m) => corps.includes(m))) return KIND_FORBIDDEN;
    if (code >= 400 && code < 500) return KIND_INVALID_REQUEST;
    return KIND_UNKNOWN;
  }
  if (e instanceof ConnectError || e instanceof ConnectTimeout) return KIND_UNREACHABLE;
  if (e instanceof ReadTimeout || e instanceof PoolTimeout || e instanceof WriteTimeout) return KIND_TIMEOUT;
  return KIND_UNKNOWN;
}

export const KIND_MESSAGES: Readonly<Record<string, string>> = {
  [KIND_CONTEXT_OVERFLOW]:
    "La conversation dépasse la fenêtre de contexte du modèle. Compactez la conversation, ouvrez un nouveau chat, " +
    "ou retirez les pièces jointes volumineuses du dernier message.",
  [KIND_INVALID_REQUEST]:
    "Le modèle a refusé la requête telle qu'elle a été construite. Réessayer à l'identique donnera le même " +
    "résultat : changez de modèle, ou désactivez les outils du chat pour isoler la cause.",
  [KIND_FORBIDDEN]:
    "La clé de ce connecteur n'ouvre pas ce modèle. Mettez une clé qui y donne droit, ou choisissez un modèle que " +
    "la vôtre couvre — relancer à l'identique donnera le même refus.",
  [KIND_REFUSED]:
    "Le fournisseur du modèle a refusé de poursuivre cette demande (filtre de son service). Relancer à l'identique " +
    "donnera le même refus : reformulez la demande ou choisissez un autre modèle.",
  [KIND_RATE_LIMITED]:
    "Le service du modèle limite le débit des requêtes. Patientez quelques instants avant de relancer.",
  [KIND_LOADING]:
    "Le modèle est encore en cours de chargement. Relancez la génération dans quelques instants.",
  [KIND_UNREACHABLE]:
    "Le serveur du modèle est injoignable. Vérifiez qu'il est démarré, puis relancez la génération.",
  [KIND_TIMEOUT]:
    "Le modèle n'a pas répondu dans le temps imparti. Relancez la génération, ou choisissez un modèle plus léger.",
  [KIND_UNKNOWN]:
    "La génération a échoué pour une raison inattendue. Relancez-la ; si le problème persiste, consultez les journaux.",
};

/** Notre conseil, suivi de l'explication du fournisseur quand il en donne une. */
export function llmErrorUserMessage(e: unknown): string {
  const base = KIND_MESSAGES[llmErrorKind(e)] ?? KIND_MESSAGES[KIND_UNKNOWN] ?? "";
  const message = e instanceof ProviderRefusal ? e.message : providerMessage(e);
  if (!message) return base;
  return `${base} Le fournisseur répond : « ${message.replace(/\.+$/u, "")} ».`;
}

function nomType(e: unknown): string {
  if (e instanceof Error) return e.name;
  if (e === null || e === undefined) return "null";
  return typeof e;
}

function texteErreur(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Motif TECHNIQUE (journaux, repli « Détails »), jamais la seule chose montrée. */
export function llmErrorDetail(e: unknown, attempts: number | null = null): string {
  if (e === null || e === undefined) return "";
  const parties = [`${nomType(e)}: ${safeSlice(texteErreur(e), 0, 300)}`];
  const corps = errorBodyText(e, 400).trim();
  if (corps) parties.push(`réponse serveur : ${corps}`);
  if (attempts) parties.push(`${attempts} tentative(s)`);
  return parties.join(" — ");
}

/** Refus du fournisseur remis en forme HTTP : toute la taxonomie s'applique. */
export class ProviderError extends HTTPStatusError {
  override name = "ProviderError";
}

/** A provider stream event without its documented shape: the turn fails as for an unexpected error (`KIND_UNKNOWN`). */
export class ProviderEventError extends Error {
  override name = "ProviderEventError";
}

/** A provider error that arrived outside the HTTP status line (stream event, Anthropic adapter), in the shape the failure taxonomy reads. */
export function providerHttpError(
  status: number,
  body: string,
  options: { url?: string; message?: string; headers?: EntetesInit | null } = {},
): ProviderError {
  const requete = { method: "POST", url: options.url || "http://llm.invalid/" };
  const entetes = new Headers(options.headers ?? undefined);
  if (!entetes.has("content-type")) entetes.set("content-type", "text/plain; charset=utf-8");
  const reponse = new ReponseHttp({ statusCode: status, request: requete, text: body, headers: entetes });
  return new ProviderError(options.message || `${status}: ${safeSlice(body, 0, 300)}`, {
    request: requete,
    response: reponse,
  });
}

/** Échec d'appel LLM déjà traduit : `message` actionnable, `detail` technique, `kind` la famille. */
export class LLMFailure extends Error {
  override name = "LLMFailure";
  readonly kind: string;
  readonly detail: string;

  constructor(cause: unknown, options: { attempts?: number | null } = {}) {
    super(llmErrorUserMessage(cause), { cause });
    this.kind = llmErrorKind(cause);
    this.detail = llmErrorDetail(cause, options.attempts ?? null);
  }
}

/** Gigue complète : uniforme dans [0, min(cap, base·2^attempt)]. */
export function backoffDelay(attempt: number, options: { base?: number; cap?: number } = {}): number {
  const b = options.base ?? cfg("LLAMA_RETRY_BACKOFF_SEC", 0.6);
  const c = options.cap ?? cfg("LLAMA_RETRY_BACKOFF_CAP_S", 15.0);
  return Math.random() * Math.max(0.0, Math.min(c, b * 2 ** Math.max(0, Math.trunc(attempt))));
}

const RETRY_AFTER_CAP_S = 60.0;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MON = `(?<mon>${MONTHS.join("|")})`;
const CLOCK = String.raw`(?<h>\d{2}):(?<mi>\d{2}):(?<s>\d{2})`;
const SHORT_DAY = "(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)";
const LONG_DAY = "(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)";
/** The three RFC 9110 HTTP-date forms: IMF-fixdate, RFC 850 (two-digit year) and asctime, all GMT. */
const HTTP_DATES = [
  new RegExp(String.raw`^${SHORT_DAY}, (?<day>\d{2}) ${MON} (?<year>\d{4}) ${CLOCK} GMT$`),
  new RegExp(String.raw`^${LONG_DAY}, (?<day>\d{2})-${MON}-(?<year>\d{2}) ${CLOCK} GMT$`),
  new RegExp(String.raw`^${SHORT_DAY} ${MON} (?<day>[ \d]\d) ${CLOCK} (?<year>\d{4})$`),
];

/** Epoch seconds of an RFC 9110 HTTP-date; `null` for any other text or an impossible date (no rollover). */
export function parseHttpDate(raw: string, nowS: number): number | null {
  const g = HTTP_DATES.map((re) => re.exec(raw)?.groups).find((x) => x !== undefined);
  if (!g) return null;
  let year = Number(g["year"]);
  if (g["year"]?.length === 2) {
    year += 2000;
    if (year > new Date(nowS * 1000).getUTCFullYear() + 50) year -= 100;
  }
  const month = MONTHS.indexOf(g["mon"] ?? "");
  const [day, h, mi, s] = [Number(g["day"]), Number(g["h"]), Number(g["mi"]), Number(g["s"])];
  const monthDays = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  if (day < 1 || day > monthDays || h > 23 || mi > 59 || s > 59) return null;
  return Date.UTC(year, month, day, h, mi, s) / 1000;
}

const DECIMAL_SECONDS = /^\+?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/** A header value read as a delay: finite, non-negative decimal text; anything else is no usable header. */
function headerNumber(text: string): number | null {
  const trimmed = text.trim();
  if (!DECIMAL_SECONDS.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

/** Delay of a `retry-after-ms` or `Retry-After` header (seconds or HTTP date), capped at `RETRY_AFTER_CAP_S`; the first usable header wins, `null` when none is. */
export function retryAfterSeconds(
  e: unknown,
  maintenant: () => number = () => Date.now() / 1000,
): number | null {
  if (!(e instanceof HTTPStatusError)) return null;
  const capped = (seconds: number): number => Math.max(0.0, Math.min(RETRY_AFTER_CAP_S, seconds));
  const ms = headerNumber(e.response.headers.get("retry-after-ms") ?? "");
  if (ms !== null) return capped(ms / 1000.0);
  const brut = (e.response.headers.get("retry-after") ?? "").trim();
  const delay = headerNumber(brut);
  if (delay !== null) return capped(delay);
  if (!brut) return null;
  const now = maintenant();
  const quand = parseHttpDate(brut, now);
  return quand === null ? null : capped(quand - now);
}

type EstAnnule = (() => boolean) | null | undefined;

/** Sommeil découpé qui lève `CancelledError` dès que le drapeau d'annulation passe (jamais de tentative après un stop). */
export async function cancelAwareSleep(
  secondes: number,
  isCancelled: EstAnnule,
  signal?: AbortSignal,
): Promise<void> {
  const echeance = monotonic() + Math.max(0.0, secondes);
  for (;;) {
    if ((isCancelled && isCancelled()) || signal?.aborted)
      throw new CancelledError("llm_retry: cancelled during backoff");
    const reste = echeance - monotonic();
    if (reste <= 0) return;
    await dormir(Math.min(SLEEP_SLICE_S, reste), signal);
  }
}

/** `GET /health` du serveur de la cible (statut, `null` si injoignable). */
async function sondeSante(): Promise<number | null> {
  try {
    const eng = currentEngine();
    const [url, entetes] = engineUrlHeaders(eng.profil.chemins.sante ?? eng.profil.chemins.modeles, eng);
    const client = eng.isBuiltin ? getLlmClient() : getLlmClient(eng.baseRoot);
    const r = await client.get(url, { timeout: 3.0, headers: entetes });
    return r.statusCode;
  } catch (e) {
    warnThrottled("[llm] engine health probe failed", e);
    return null;
  }
}

/** Sonde `/health` jusqu'à 200 ou l'échéance (`LLAMA_LOADING_WAIT_S`) ; lève `CancelledError` sur annulation. */
export async function waitLlamaReady(
  maxWaitS: number | null = null,
  options: {
    isCancelled?: EstAnnule;
    probe?: () => Promise<number | null>;
    pollS?: number;
    signal?: AbortSignal;
  } = {},
): Promise<boolean> {
  const limite = maxWaitS ?? cfg("LLAMA_LOADING_WAIT_S", 90.0);
  const sonde = options.probe ?? sondeSante;
  const echeance = monotonic() + Math.max(0.0, limite);
  for (;;) {
    if ((options.isCancelled && options.isCancelled()) || options.signal?.aborted)
      throw new CancelledError("llm_retry: cancelled while waiting for /health");
    let statut: number | null;
    try {
      statut = await sonde();
    } catch {
      statut = null;
    }
    if (statut === 200) return true;
    if (monotonic() >= echeance) return false;
    await cancelAwareSleep(options.pollS ?? 2.0, options.isCancelled, options.signal);
  }
}

/** Pause avant la tentative suivante : 503 ou redémarrage d'un llama.cpp → attendre `/health`, sinon `Retry-After` ou backoff. */
export async function retryPause(
  e: unknown,
  attempt: number,
  options: {
    isCancelled?: EstAnnule;
    label?: string;
    signal?: AbortSignal;
    attendrePret?: typeof waitLlamaReady;
  } = {},
): Promise<void> {
  const tag = options.label ? `[${options.label}] ` : "";
  let local: boolean;
  try {
    local = currentTarget().profil.capacites.attenteSante;
  } catch {
    local = true;
  }
  const redemarrage = llmErrorKind(e) === KIND_UNREACHABLE && engineWasAlive();
  if (local && (llmErrorIsLoading(e) || redemarrage)) {
    const pourquoi = !redemarrage
      ? "503 chargement de modèle"
      : "moteur injoignable après un appel abouti — redémarrage ?";
    const t0 = monotonic();
    const attendre = options.attendrePret ?? waitLlamaReady;
    if (await attendre(null, { isCancelled: options.isCancelled, signal: options.signal })) {
      const attendu = monotonic() - t0;
      log.info(
        `${tag}llama-server prêt après ${attendu.toFixed(1)}s d'attente (${pourquoi}) — nouvelle tentative`,
      );
      if (attendu >= 1.0) return;
    } else
      log.warn(
        `${tag}llama-server toujours pas prêt après ${(monotonic() - t0).toFixed(0)}s d'attente (${pourquoi}) — backoff standard`,
      );
    await cancelAwareSleep(backoffDelay(attempt), options.isCancelled, options.signal);
    return;
  }
  const ra = retryAfterSeconds(e);
  if (ra !== null) {
    log.info(`${tag}Retry-After : ${ra.toFixed(1)}s`);
    await cancelAwareSleep(ra, options.isCancelled, options.signal);
    return;
  }
  await cancelAwareSleep(backoffDelay(attempt), options.isCancelled, options.signal);
}
