// SPDX-License-Identifier: MIT
/** apps/core/src/llm/client-http.ts — HTTP clients of the engine on undici: timeouts, bounded pool, explicit TLS and named transport errors. */
import { randomBytes } from "node:crypto";
import { STATUS_CODES } from "node:http";
import * as tls from "node:tls";

import { Agent, request } from "undici";
import type { Dispatcher } from "undici";

import {
  CancelledError,
  estErreurAnnulation,
  bestEffort,
  parseStoredJson,
  stringifyExactInts,
  trimEndChars,
} from "@elpis/common";
import { config } from "@elpis/config";
import { autoritesTls } from "@elpis/http";

export { autoritesTls, CancelledError, corpsJsonSortant as corpsJson, estErreurAnnulation as estAnnulation };

/** HTTP error whose `name` carries the error class (taxonomy, circuit breaker, `error_type`). */
export class HTTPError extends Error {
  override name = "HTTPError";
}
export class RequestError extends HTTPError {
  override name = "RequestError";
}
export class TransportError extends RequestError {
  override name = "TransportError";
}
export class TimeoutException extends TransportError {
  override name = "TimeoutException";
}
export class ConnectTimeout extends TimeoutException {
  override name = "ConnectTimeout";
}
export class ReadTimeout extends TimeoutException {
  override name = "ReadTimeout";
}
export class PoolTimeout extends TimeoutException {
  override name = "PoolTimeout";
}
class NetworkError extends TransportError {
  override name = "NetworkError";
}
export class ConnectError extends NetworkError {
  override name = "ConnectError";
}
export class ReadError extends NetworkError {
  override name = "ReadError";
}
export class ProtocolError extends TransportError {
  override name = "ProtocolError";
}
export class RemoteProtocolError extends ProtocolError {
  override name = "RemoteProtocolError";
}

/** Request on a closed client: the `RuntimeError` it raises. */
class ClientFerme extends Error {
  override name = "RuntimeError";
  constructor(options?: ErrorOptions) {
    super("Cannot send a request, as the client has been closed.", options);
  }
}

/** Body read before it was requested (`ResponseNotRead`). */
export class ResponseNotRead extends Error {
  override name = "ResponseNotRead";
  constructor() {
    super("Attempted to access streaming response content, without having called `read()`.");
  }
}

/** Ce que le constructeur `Headers` accepte. */
export type EntetesInit = ConstructorParameters<typeof Headers>[0];

interface RequeteHttp {
  readonly method: string;
  readonly url: string;
}

/** Ce que la taxonomie lit d'une réponse : code, en-têtes, texte (qui peut lever s'il n'a pas été lu). */
interface ReponseLisible {
  readonly statusCode: number;
  readonly headers: Headers;
  readonly request: RequeteHttp;
  readonly reasonPhrase: string;
  readonly text: string;
}

/** Status texts that differ from those of Node. */
const LIBELLES: Readonly<Record<number, string>> = {
  413: "Request Entity Too Large",
  414: "Request-URI Too Long",
  416: "Requested Range Not Satisfiable",
  418: "I'm a teapot",
  509: "",
};

/** Standard reason phrase of an HTTP status code; empty for an unknown one. */
export function getReasonPhrase(code: number): string {
  return LIBELLES[code] ?? STATUS_CODES[code] ?? "";
}

const TYPES_ERREUR: Readonly<Record<number, string>> = {
  1: "Informational response",
  3: "Redirect response",
  4: "Client error",
  5: "Server error",
};

/** Status error: the response keeps code, headers and (if read) body. */
export class HTTPStatusError extends HTTPError {
  override name = "HTTPStatusError";
  readonly request: RequeteHttp;
  readonly response: ReponseLisible;

  constructor(message: string, options: { request: RequeteHttp; response: ReponseLisible }) {
    super(message);
    this.request = options.request;
    this.response = options.response;
  }
}

/** Throws on a non-success status: message with the code and phrase, redirects included. */
export function raiseForStatus<R extends ReponseLisible>(r: R): R {
  if (r.statusCode >= 200 && r.statusCode < 300) return r;
  const type = TYPES_ERREUR[Math.trunc(r.statusCode / 100)] ?? "Invalid status code";
  const location = r.headers.get("location");
  const redirection =
    [301, 302, 303, 307, 308].includes(r.statusCode) && location !== null
      ? `Redirect location: '${location}'\n`
      : "";
  const message =
    `${type} '${r.statusCode} ${r.reasonPhrase}' for url '${r.request.url}'\n${redirection}` +
    `For more information check: https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/${r.statusCode}`;
  throw new HTTPStatusError(message, { request: r.request, response: r });
}

/** Response text: charset of the response (UTF-8 otherwise), UTF-8 BOM kept as the `utf-8` codec does. */
function decoderTexte(contenu: Uint8Array, headers: Headers): string {
  const m = /charset=["']?([^"';\s]+)/i.exec(headers.get("content-type") ?? "");
  let encodage: string;
  try {
    encodage = new TextDecoder(m?.[1] ?? "utf-8").encoding;
  } catch {
    encodage = "utf-8";
  }
  return new TextDecoder(encodage, { ignoreBOM: encodage === "utf-8" }).decode(contenu);
}

/** Body of a stream: read on demand, its connection released once it is closed. */
interface FluxHttp {
  readonly corps: AsyncIterable<Uint8Array> & { destroy(e?: Error): unknown };
  readonly liberer: () => void;
  readonly traduire: (e: unknown) => unknown;
}

const FINS_DE_LIGNE = /\r\n|\r|\n/;

/** Response read in full, or a stream (`client.stream(...)`): body read on demand, closing it cuts the connection. */
export class ReponseHttp implements ReponseLisible {
  readonly statusCode: number;
  readonly headers: Headers;
  readonly request: RequeteHttp;
  readonly reasonPhrase: string;
  /** The open stream; `null` once closed, and for a response read in full. */
  private flux: FluxHttp | null;
  private contenu: Uint8Array | null;
  private texte: string | null;

  constructor(champs: {
    statusCode: number;
    request: RequeteHttp;
    content?: Uint8Array;
    text?: string;
    headers?: EntetesInit | null;
    reasonPhrase?: string;
    flux?: FluxHttp;
  }) {
    this.statusCode = champs.statusCode;
    this.request = champs.request;
    this.headers = new Headers(champs.headers ?? undefined);
    this.reasonPhrase = champs.reasonPhrase ?? getReasonPhrase(champs.statusCode);
    this.flux = champs.flux ?? null;
    this.contenu = champs.flux ? null : (champs.content ?? new TextEncoder().encode(champs.text ?? ""));
    this.texte = champs.text ?? null;
  }

  /** The body; a stream has one once read (`aread`). */
  get content(): Uint8Array {
    if (this.contenu === null) throw new ResponseNotRead();
    return this.contenu;
  }

  get text(): string {
    this.texte ??= decoderTexte(this.content, this.headers);
    return this.texte;
  }

  /** JSON of a UTF-8 body read by `read` (`JSON.parse` by default), a leading BOM skipped; text that is not JSON throws a SyntaxError. */
  json(read?: (text: string) => unknown): unknown {
    return parseStoredJson(new TextDecoder("utf-8").decode(this.content), read);
  }

  get isSuccess(): boolean {
    return this.statusCode >= 200 && this.statusCode < 300;
  }

  raiseForStatus(): this {
    return raiseForStatus(this);
  }

  /** Raw chunks; a transport error is translated to a named error, the end releases the connection. */
  async *aiterBytes(): AsyncGenerator<Uint8Array> {
    if (this.contenu !== null) {
      yield this.contenu;
      return;
    }
    const flux = this.flux;
    if (flux === null)
      throw new Error("Attempted to read or stream content, but the stream has been closed.");
    try {
      for await (const morceau of flux.corps) yield morceau;
    } catch (e) {
      if (this.flux === null) return;
      throw flux.traduire(e);
    } finally {
      await this.aclose();
    }
  }

  /** Stream lines per the SSE standard: only `\n`, `\r\n` and `\r` end one. */
  async *aiterLines(): AsyncGenerator<string> {
    const decodeur = new TextDecoder("utf-8");
    let reste = "";
    for await (const morceau of this.aiterBytes()) {
      reste += decodeur.decode(morceau, { stream: true });
      const crFinal = reste.endsWith("\r");
      const lignes = (crFinal ? reste.slice(0, -1) : reste).split(FINS_DE_LIGNE);
      reste = (lignes.pop() ?? "") + (crFinal ? "\r" : "");
      yield* lignes;
    }
    reste += decodeur.decode();
    if (reste.endsWith("\r")) yield reste.slice(0, -1);
    else if (reste !== "") yield reste;
  }

  /** `aread()` : lit tout le corps (une fois) ; le texte devient lisible. */
  async aread(): Promise<Uint8Array> {
    if (this.contenu !== null) return this.contenu;
    const morceaux: Uint8Array[] = [];
    for await (const m of this.aiterBytes()) morceaux.push(m);
    this.contenu = Buffer.concat(morceaux);
    return this.contenu;
  }

  /** `aclose()` : un corps non lu jusqu'au bout coupe la connexion (le serveur voit la déconnexion). */
  aclose(): Promise<void> {
    const flux = this.flux;
    this.flux = null;
    if (this.contenu === null) flux?.corps.destroy();
    flux?.liberer();
    return Promise.resolve();
  }
}

/** Timeouts in seconds; `null` = no limit. */
export interface Delais {
  readonly connect: number | null;
  readonly read: number | null;
  readonly pool: number | null;
}

/** Timeouts from one default `t` with `connect`/`read`/... overrides: absent fields equal `t`. */
export function delais(t: number | null, autres: Partial<Delais> = {}): Delais {
  return { connect: t, read: t, pool: t, ...autres };
}

function versDelais(t: number | Delais | null): Delais {
  return typeof t === "object" && t !== null ? t : delais(t);
}

/** Connection pool limits. */
export interface Limites {
  readonly maxConnections: number | null;
  readonly keepaliveExpiry: number | null;
}

export interface OptionsRequete {
  headers?: Readonly<Record<string, string>> | null;
  json?: unknown;
  params?: Readonly<Record<string, string | number>>;
  /** `undefined` = the client's timeouts; a number = that value for every phase. */
  timeout?: number | Delais | null;
  signal?: AbortSignal;
}

const contextesTls = new WeakMap<readonly string[], tls.SecureContext>();

/** TLS context of a CA list, built once (and not at each connection). */
export function contexteTls(autorites: readonly string[]): tls.SecureContext {
  let ctx = contextesTls.get(autorites);
  if (ctx === undefined) {
    ctx = tls.createSecureContext({ ca: [...autorites] });
    contextesTls.set(autorites, ctx);
  }
  return ctx;
}

/** The escape `JSON.stringify` writes for a lone surrogate (a well-formed pair is written as is), after an even run of backslashes. */
const LONE_SURROGATE_ESCAPE = /(?<!\\)(?:\\\\)*\\ud[89a-f][0-9a-f]{2}/u;

/** Request body: compact JSON in UTF-8 (a non-finite number is written `null`, a long integer with its digits); a lone surrogate is refused, as UTF-8 cannot carry it. */
export function corpsJsonSortant(valeur: unknown): Buffer {
  const texte = stringifyExactInts(valeur);
  if (LONE_SURROGATE_ESCAPE.test(texte)) throw new ErreurEncodage("lone surrogate, not encodable as UTF-8");
  return Buffer.from(texte, "utf-8");
}

class ErreurEncodage extends Error {
  override name = "UnicodeEncodeError";
}

type FichierMultipart = { nom: string; nomFichier: string; type: string; data: Uint8Array };
export type Multipart = {
  champs: readonly (readonly [string, string])[];
  fichiers: readonly FichierMultipart[];
};

const ECHAPPEMENTS_FORM: Readonly<Record<string, string>> = { '"': "%22", "\\": "\\\\" };

/** Form-data parameter: quote, backslash and control characters (except ESC) escaped. */
function parametreForm(nom: string, valeur: string): string {
  let v = "";
  for (const c of valeur) {
    const code = c.charCodeAt(0);
    const e = ECHAPPEMENTS_FORM[c];
    if (e !== undefined) v += e;
    else if (code <= 0x1f && code !== 0x1b) v += "%" + code.toString(16).toUpperCase().padStart(2, "0");
    else v += c;
  }
  return `${nom}="${v}"`;
}

/** `multipart/form-data` body: fields then files, 32-hex-character boundary. */
export function multipartHttpx(
  m: Multipart,
  frontiere = randomBytes(16).toString("hex"),
): { octets: Buffer; type: string } {
  const morceaux: Buffer[] = [];
  for (const [nom, valeur] of m.champs) {
    morceaux.push(
      Buffer.from(`--${frontiere}\r\nContent-Disposition: form-data; ${parametreForm("name", nom)}\r\n\r\n`),
    );
    morceaux.push(Buffer.from(valeur, "utf-8"), Buffer.from("\r\n"));
  }
  for (const f of m.fichiers) {
    const tete =
      `--${frontiere}\r\nContent-Disposition: form-data; ${parametreForm("name", f.nom)}; ` +
      `${parametreForm("filename", f.nomFichier)}\r\nContent-Type: ${f.type}\r\n\r\n`;
    morceaux.push(Buffer.from(tete), Buffer.from(f.data), Buffer.from("\r\n"));
  }
  morceaux.push(Buffer.from(`--${frontiere}--\r\n`));
  return { octets: Buffer.concat(morceaux), type: `multipart/form-data; boundary=${frontiere}` };
}

/** A query value as a form writes it: percent-encoded UTF-8, a space as `+`. */
function formValue(text: string): string {
  return encodeURIComponent(text).replaceAll("%20", "+");
}

/** Query parameters appended to the URL, each name and value encoded as a form. */
export function avecParametres(
  url: string,
  params: Readonly<Record<string, string | number>> | undefined,
): string {
  if (!params || Object.keys(params).length === 0) return url;
  const requete = Object.entries(params)
    .map(([k, v]) => `${formValue(k)}=${formValue(String(v))}`)
    .join("&");
  return url + (url.includes("?") ? "&" : "?") + requete;
}

/** Échecs de connexion TCP : anyio les résume tous en « All connection attempts failed ». */
const CODES_CONNEXION = new Set([
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EADDRNOTAVAIL",
  "EHOSTDOWN",
]);
/** Name-resolution failures (`getaddrinfo` errors). */
const CODES_DNS: Readonly<Record<string, string>> = {
  ENOTFOUND: "name or service not known",
  EAI_AGAIN: "temporary failure in name resolution",
};

/** Response headers of undici; a repeated one keeps each of its values. */
export function versHeaders(recus: Dispatcher.ResponseData["headers"]): Headers {
  const headers = new Headers();
  for (const [k, v] of Object.entries(recus)) {
    if (Array.isArray(v)) for (const x of v) headers.append(k, x);
    else if (v !== undefined) headers.set(k, v);
  }
  return headers;
}

function code(e: unknown): string {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === "string" ? c : "";
}

/** undici error to named family and message (`entetes`: the response had started). */
export function traduireErreur(e: unknown, entetes: boolean): unknown {
  if (e instanceof HTTPError || e instanceof CancelledError || e instanceof ClientFerme) return e;
  const c = code(e);
  const sousCode = code((e as { cause?: unknown } | null)?.cause);
  const opts = { cause: e };
  const dns = Object.hasOwn(CODES_DNS, c) ? c : Object.hasOwn(CODES_DNS, sousCode) ? sousCode : "";
  if (c === "UND_ERR_CONNECT_TIMEOUT") return new ConnectTimeout("", opts);
  if (c === "UND_ERR_HEADERS_TIMEOUT" || c === "UND_ERR_BODY_TIMEOUT") return new ReadTimeout("", opts);
  if (dns) return new ConnectError(CODES_DNS[dns] ?? "", opts);
  if (CODES_CONNEXION.has(c) || CODES_CONNEXION.has(sousCode))
    return new ConnectError("All connection attempts failed", opts);
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_|EPROTO/.test(c))
    return new ConnectError(
      `[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: ${e instanceof Error ? e.message : String(e)}`,
      opts,
    );
  if (c === "ECONNRESET" || sousCode === "ECONNRESET") return new ReadError("", opts);
  if (c === "ETIMEDOUT" || sousCode === "ETIMEDOUT")
    return entetes ? new ReadError("", opts) : new ConnectError("All connection attempts failed", opts);
  if (c === "UND_ERR_SOCKET" || c === "UND_ERR_RES_CONTENT_LENGTH_MISMATCH" || c === "ECONNABORTED")
    return new RemoteProtocolError(
      entetes
        ? "peer closed connection without sending complete message body (incomplete chunked read)"
        : "Server disconnected without sending a response.",
      opts,
    );
  if (c === "UND_ERR_DESTROYED" || c === "UND_ERR_CLOSED")
    return entetes ? new ReadError("", opts) : new ClientFerme(opts);
  return e instanceof Error && c.startsWith("UND_ERR") ? new TransportError(e.message, opts) : e;
}

/** User agent of the engine's requests (a firewall may refuse a request without one). */
export const AGENT_UTILISATEUR = "elpis-core";

function enMs(s: number | null): number {
  return s === null ? 0 : Math.max(1, Math.round(s * 1000));
}

/** Client with default and per-request timeouts, a bounded pool (wait up to `pool`), one undici agent per connect timeout. */
export class ClientHttp {
  readonly delais: Delais | null;
  readonly limites: Limites;
  private readonly autorites: readonly string[];
  private readonly agents = new Map<number, Agent>();
  private enCours = 0;
  private readonly attente: (() => void)[] = [];
  private ferme = false;

  constructor(
    options: { delais?: Delais | null; limites?: Partial<Limites>; autorites?: readonly string[] } = {},
  ) {
    this.delais = options.delais === undefined ? delais(5) : options.delais;
    this.limites = { maxConnections: 100, keepaliveExpiry: 5, ...options.limites };
    this.autorites = options.autorites ?? autoritesTls();
  }

  get isClosed(): boolean {
    return this.ferme;
  }

  private agent(connect: number | null): Agent {
    const ms = enMs(connect);
    let a = this.agents.get(ms);
    if (a === undefined) {
      const vie = enMs(this.limites.keepaliveExpiry);
      a = new Agent({
        connect: { timeout: ms === 0 ? 2 ** 31 - 1 : ms, secureContext: contexteTls(this.autorites) },
        connections: this.limites.maxConnections,
        keepAliveTimeout: vie,
        keepAliveMaxTimeout: vie,
        allowH2: false,
      });
      this.agents.set(ms, a);
    }
    return a;
  }

  /** Une connexion du pool (`max_connections`), attendue au plus `pool` secondes ; rendue, elle passe au premier en attente. */
  private async prendre(pool: number | null, signal: AbortSignal | undefined): Promise<() => void> {
    const max = this.limites.maxConnections;
    if (max === null || this.enCours < max) this.enCours++;
    else {
      await new Promise<void>((ok, ko) => {
        let minuterie: NodeJS.Timeout | undefined;
        const reveil = (): void => {
          clearTimeout(minuterie);
          signal?.removeEventListener("abort", abandon);
          ok();
        };
        const retirer = (): void => {
          const i = this.attente.indexOf(reveil);
          if (i >= 0) this.attente.splice(i, 1);
        };
        const abandon = (): void => {
          clearTimeout(minuterie);
          retirer();
          ko(
            new CancelledError("request canceled while waiting for a connection", { cause: signal?.reason }),
          );
        };
        if (pool !== null)
          minuterie = setTimeout(() => {
            signal?.removeEventListener("abort", abandon);
            retirer();
            ko(new PoolTimeout(""));
          }, enMs(pool));
        signal?.addEventListener("abort", abandon, { once: true });
        this.attente.push(reveil);
      });
    }
    let rendu = false;
    return () => {
      if (rendu) return;
      rendu = true;
      const suivant = this.attente.shift();
      if (suivant) suivant();
      else this.enCours--;
    };
  }

  /** `client.stream(méthode, url, …)` : la réponse arrive avant le corps ; l'appelant DOIT la fermer (`aclose`), un corps coupé sans lecteur ne lève jamais hors de lui. */
  async stream(methode: string, url: string, options: OptionsRequete = {}): Promise<ReponseHttp> {
    if (this.ferme) throw new ClientFerme();
    const d = options.timeout === undefined ? (this.delais ?? delais(null)) : versDelais(options.timeout);
    const cible = avecParametres(url, options.params);
    const signal = options.signal;
    if (signal?.aborted) throw new CancelledError("request canceled", { cause: signal.reason });
    const liberer = await this.prendre(d.pool, signal);
    const entetes: Record<string, string> = { accept: "*/*", "user-agent": AGENT_UTILISATEUR };
    let corps: Buffer | undefined;
    if (options.json !== undefined && options.json !== null) {
      try {
        corps = corpsJsonSortant(options.json);
      } catch (e) {
        liberer();
        throw e;
      }
      entetes["content-type"] = "application/json";
    }
    for (const [k, v] of Object.entries(options.headers ?? {})) entetes[k.toLowerCase()] = v;
    let reponse: Dispatcher.ResponseData;
    try {
      reponse = await request(cible, {
        method: methode as Dispatcher.HttpMethod,
        headers: entetes,
        body: corps,
        dispatcher: this.agent(d.connect),
        headersTimeout: enMs(d.read),
        bodyTimeout: enMs(d.read),
        signal,
      });
    } catch (e) {
      liberer();
      if (signal?.aborted) throw new CancelledError("request canceled", { cause: signal.reason });
      throw traduireErreur(e, false);
    }
    reponse.body.on("error", () => undefined);
    return new ReponseHttp({
      statusCode: reponse.statusCode,
      headers: versHeaders(reponse.headers),
      request: { method: methode, url: cible },
      reasonPhrase: reponse.statusText,
      flux: {
        corps: reponse.body,
        liberer,
        traduire: (e) =>
          signal?.aborted
            ? new CancelledError("request canceled", { cause: signal.reason })
            : traduireErreur(e, true),
      },
    });
  }

  /** `client.request(...)` : corps lu en entier, connexion rendue. */
  async request(methode: string, url: string, options: OptionsRequete = {}): Promise<ReponseHttp> {
    const reponse = await this.stream(methode, url, options);
    await reponse.aread();
    return reponse;
  }

  get(url: string, options: OptionsRequete = {}): Promise<ReponseHttp> {
    return this.request("GET", url, options);
  }

  post(url: string, options: OptionsRequete = {}): Promise<ReponseHttp> {
    return this.request("POST", url, options);
  }

  delete(url: string, options: OptionsRequete = {}): Promise<ReponseHttp> {
    return this.request("DELETE", url, options);
  }

  /** `aclose()` comme le pool de httpcore : plus aucune requête, TOUTES les connexions fermées (flux en cours compris). */
  async aclose(): Promise<void> {
    if (this.ferme) return;
    this.ferme = true;
    const agents = [...this.agents.values()];
    this.agents.clear();
    await Promise.allSettled(agents.map((a) => a.destroy()));
  }
}

/** `async with client.stream(...) as resp` : la réponse est fermée quoi qu'il arrive. */
export async function avecFlux<T>(
  client: ClientHttp,
  methode: string,
  url: string,
  options: OptionsRequete,
  fn: (reponse: ReponseHttp) => Promise<T>,
): Promise<T> {
  const reponse = await client.stream(methode, url, options);
  try {
    return await fn(reponse);
  } finally {
    await reponse.aclose();
  }
}

// ── Shared LLM clients ──────────────────────────────────────────────────────

const LLAMA_TIMEOUT_SEC = config.LLAMA_TIMEOUT_SEC;

/** Pool vers un moteur sans plafond : la file d'Elpis borne llama.cpp à ses slots, vLLM et SGLang règlent eux-mêmes leur parallélisme. */
const LIMITES_LLM: Limites = {
  maxConnections: null,
  keepaliveExpiry: 300,
};
const DELAIS_LLM = delais(LLAMA_TIMEOUT_SEC, { connect: 15.0 });

const PREFILL_TPS_FLOOR = 100.0;
const STREAM_READ_MAX_S = 3600.0;
const MAX_DEDICATED_CLIENTS = 16;

/** Délais d'UN appel en flux : lecture élargie au pire pré-remplissage plausible de la fenêtre (plafond 1 h). */
export function streamTimeoutForCtx(ctxSize: number | null | undefined): Delais {
  let readS = LLAMA_TIMEOUT_SEC;
  if (ctxSize && ctxSize > 0)
    readS = Math.max(readS, Math.min(STREAM_READ_MAX_S, ctxSize / PREFILL_TPS_FLOOR));
  return delais(LLAMA_TIMEOUT_SEC, { connect: 15.0, read: readS });
}

let clientLlm: ClientHttp | null = null;
const clientsParBase = new Map<string, ClientHttp>();
const fermeturesEnVol = new Set<Promise<void>>();

function nouveauClient(): ClientHttp {
  return new ClientHttp({ delais: DELAIS_LLM, limites: LIMITES_LLM });
}

/** Client partagé du llama-server local, ou client dédié (LRU de 16) d'un fournisseur distant. */
export function getLlmClient(baseUrl?: string | null): ClientHttp {
  if (!baseUrl) {
    if (clientLlm === null || clientLlm.isClosed) clientLlm = nouveauClient();
    return clientLlm;
  }
  const cle = trimEndChars(baseUrl.trim(), "/");
  let c = clientsParBase.get(cle);
  if (c === undefined || c.isClosed) {
    c = nouveauClient();
    clientsParBase.set(cle, c);
    evictDedicatedClients();
  }
  clientsParBase.delete(cle);
  clientsParBase.set(cle, c);
  return c;
}

/** Ferme (pas seulement oublie) les clients dédiés au-delà de `MAX_DEDICATED_CLIENTS`. */
function evictDedicatedClients(): void {
  while (clientsParBase.size > MAX_DEDICATED_CLIENTS) {
    const [cle, ancien] = clientsParBase.entries().next().value as [string, ClientHttp];
    clientsParBase.delete(cle);
    if (ancien.isClosed) continue;
    const f = bestEffort("[llm] evicted client close failed", () => ancien.aclose());
    fermeturesEnVol.add(f);
    void f.finally(() => fermeturesEnVol.delete(f));
  }
}

export function dedicatedClientKeys(): string[] {
  return [...clientsParBase.keys()];
}

/** Closes the shared client and the dedicated ones; only the tests need it. */
export async function closeLlmClient(): Promise<void> {
  if (clientLlm !== null && !clientLlm.isClosed) await clientLlm.aclose();
  clientLlm = null;
  const dedies = [...clientsParBase.values()];
  clientsParBase.clear();
  await Promise.allSettled([...dedies.map((c) => c.aclose()), ...fermeturesEnVol]);
}
