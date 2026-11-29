// SPDX-License-Identifier: MIT
/** apps/core/src/images/http.ts — transport des moteurs d'images : TLS du système (+ CA collée), réponses lues en flux et plafonnées, codes HTTP traduits. */
import { randomBytes } from "node:crypto";
import { createSecureContext, getCACertificates, rootCertificates } from "node:tls";
import type { SecureContext } from "node:tls";

import { Agent, request } from "undici";
import { z } from "zod";
import type { Dispatcher } from "undici";

import { bestEffort, journalDe, parseStoredJson, safeSlice, integerFromText } from "@elpis/common";
import { certificatsPem } from "@elpis/http";

import {
  AGENT_UTILISATEUR,
  CancelledError,
  corpsJson,
  HTTPError,
  TimeoutException,
  traduireErreur,
} from "../llm/client-http";
import { HINT_ADMIN, ImageError } from "./base";

/** Réponses de contrôle (capacités, état d'un job, liste de modèles). */
export const SMALL_BYTES = 2 * 1024 * 1024;
/** Réponses qui portent les images (base64 d'un lot). */
export const LARGE_BYTES = 160 * 1024 * 1024;
const CONNEXION_S = 10.0;

export type ContexteTls = { readonly autorites: readonly string[]; readonly contexte: SecureContext };

const contextes = new Map<string, ContexteTls>();

function magasinSysteme(): readonly string[] {
  try {
    return getCACertificates("system");
  } catch (e) {
    journalDe("images").error(
      `[images] system CA store unavailable, bundled roots used (${e instanceof Error ? e.name : "non-error"})`,
    );
    return rootCertificates;
  }
}

/** Contexte TLS : magasin du système (PKI interne) plus la CA de la console ; `false` si la vérification est décochée. */
export function tls(verify: boolean, caPem = ""): ContexteTls | false {
  if (!verify) return false;
  const ca = (caPem || "").trim();
  const connu = contextes.get(ca);
  if (connu !== undefined) return connu;
  let autorites: readonly string[];
  try {
    autorites = ca ? [...magasinSysteme(), ...certificatsPem(ca)] : magasinSysteme();
  } catch (e) {
    throw new ImageError("Autorité de certification illisible. " + HINT_ADMIN, {
      code: "unavailable",
      detail: e instanceof Error ? `SSLError(${JSON.stringify(e.message)})` : String(e),
      cause: e,
    });
  }
  const ctx = { autorites, contexte: createSecureContext({ ca: [...autorites] }) };
  if (contextes.size >= 8) contextes.delete(contextes.keys().next().value ?? "");
  contextes.set(ca, ctx);
  return ctx;
}

/** `httpx.AsyncClient(timeout=Timeout(t, connect=10))` : un pool par appel, fermé par `fermer()`. */
export class ClientImages {
  readonly delaiLecture: number;
  private readonly agent: Agent;

  constructor(delaiLecture: number, contexte: ContexteTls | false) {
    this.delaiLecture = delaiLecture;
    const securite =
      contexte === false ? { rejectUnauthorized: false } : { secureContext: contexte.contexte };
    this.agent = new Agent({ connect: { timeout: CONNEXION_S * 1000, ...securite }, allowH2: false });
  }

  get dispatcher(): Dispatcher {
    return this.agent;
  }

  async fermer(): Promise<void> {
    await bestEffort("[images] agent close", () => this.agent.destroy());
  }
}

export function client(timeout: number, options: { verify?: boolean; caPem?: string } = {}): ClientImages {
  return new ClientImages(timeout, tls(options.verify ?? true, options.caPem ?? ""));
}

/** `async with client(...) as c` : pool fermé quoi qu'il arrive. */
export async function avecClient<T>(
  timeout: number,
  options: { verify?: boolean; caPem?: string },
  fn: (c: ClientImages) => Promise<T>,
): Promise<T> {
  const c = client(timeout, options);
  try {
    return await fn(c);
  } finally {
    await c.fermer();
  }
}

const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true });

/** Réponse lue en entier. */
export class Reply {
  readonly statusCode: number;
  readonly content: Uint8Array;

  constructor(statusCode: number, content: Uint8Array) {
    this.statusCode = statusCode;
    this.content = content;
  }

  /** The body as plain JSON values (an empty body is `null`, a byte order mark is skipped); a bare `NaN` or `Infinity` reads as `null`, invalid UTF-8 or any other malformed text throws. */
  json(): unknown {
    return parseStoredJson(this.content.length ? STRICT_UTF8.decode(this.content) : "null");
  }

  get text(): string {
    return new TextDecoder("utf-8", { ignoreBOM: true }).decode(this.content);
  }
}

export type FichierMultipart = { nom: string; nomFichier: string; type: string; data: Uint8Array };
export type Multipart = {
  champs: readonly (readonly [string, string])[];
  fichiers: readonly FichierMultipart[];
};

const ECHAPPEMENTS_FORM: Readonly<Record<string, string>> = { '"': "%22", "\\": "\\\\" };

/** `_format_form_param` de httpx : guillemet, barre oblique inverse et contrôles (sauf ESC) échappés. */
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

/** Corps `multipart/form-data` de httpx : champs puis fichiers, frontière de 32 caractères hexadécimaux. */
export function multipartHttpx(
  m: Multipart,
  frontiere = randomBytes(16).toString("hex"),
): { corps: Buffer; type: string } {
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
  return { corps: Buffer.concat(morceaux), type: `multipart/form-data; boundary=${frontiere}` };
}

export type OptionsFetch = {
  limit?: number;
  headers?: Readonly<Record<string, string>>;
  json?: unknown;
  multipart?: Multipart;
  signal?: AbortSignal;
};

const enMs = (s: number): number => Math.max(1, Math.round(s * 1000));
const reprErreur = (e: unknown): string =>
  e instanceof Error ? `${e.name}(${JSON.stringify(e.message)})` : JSON.stringify(String(e));

/** Requête lue en flux, plafonnée à `limit` octets ; pannes réseau → `ImageError` (unavailable, timeout), Stop → `CancelledError`. */
export async function fetch(
  c: ClientImages,
  method: string,
  url: string,
  options: OptionsFetch = {},
): Promise<Reply> {
  const limit = options.limit ?? SMALL_BYTES;
  const signal = options.signal;
  const entetes: Record<string, string> = { accept: "*/*", "user-agent": AGENT_UTILISATEUR };
  let corps: Buffer | undefined;
  if (options.multipart !== undefined) {
    const m = multipartHttpx(options.multipart);
    corps = m.corps;
    entetes["content-type"] = m.type;
  } else if (options.json !== undefined) {
    corps = corpsJson(options.json);
    entetes["content-type"] = "application/json";
  }
  for (const [k, v] of Object.entries(options.headers ?? {})) entetes[k.toLowerCase()] = v;
  let entetesRecues = false;
  try {
    if (signal?.aborted) throw new CancelledError("requête annulée", { cause: signal.reason });
    const r = await request(url, {
      method: method as Dispatcher.HttpMethod,
      headers: entetes,
      body: corps,
      dispatcher: c.dispatcher,
      headersTimeout: enMs(c.delaiLecture),
      bodyTimeout: enMs(c.delaiLecture),
      signal,
    });
    entetesRecues = true;
    const annonce = r.headers["content-length"];
    const declare = Array.isArray(annonce) ? annonce[0] : annonce;
    const declared = integerFromText(declare ?? "", { trim: false, sign: "none", unbounded: true });
    if (declared !== undefined && declared > limit) {
      r.body.destroy();
      throw new ImageError("Réponse du moteur trop volumineuse.", {
        code: "too_large",
        detail: `${url}: ${declare} octets annoncés`,
      });
    }
    const morceaux: Buffer[] = [];
    let total = 0;
    for await (const m of r.body) {
      const morceau = m as Buffer;
      total += morceau.length;
      morceaux.push(morceau);
      if (total > limit) {
        r.body.destroy();
        throw new ImageError("Réponse du moteur trop volumineuse.", {
          code: "too_large",
          detail: `${url}: plus de ${limit} octets`,
        });
      }
    }
    return new Reply(r.statusCode, Buffer.concat(morceaux));
  } catch (e) {
    if (e instanceof ImageError) throw e;
    if (signal?.aborted) throw new CancelledError("requête annulée", { cause: signal.reason });
    const t = traduireErreur(e, entetesRecues);
    if (t instanceof CancelledError) throw t;
    if (t instanceof TimeoutException)
      throw new ImageError("Le moteur d'images ne répond pas à temps.", {
        code: "timeout",
        detail: `${url}: ${reprErreur(t)}`,
        cause: e,
      });
    throw new ImageError("Moteur d'images injoignable. " + HINT_ADMIN, {
      code: "unavailable",
      detail: `${url}: ${reprErreur(t instanceof HTTPError ? t : e)}`,
      cause: e,
    });
  }
}

const errorBodySchema = z.object({
  error: z.unknown().optional(),
  message: z.unknown().optional(),
  detail: z.unknown().optional(),
});
const errorMessageSchema = z.object({ message: z.string().min(1) });

/** Message lisible d'une réponse en erreur (journal seulement) ; corps non JSON : son texte. */
export function errorExcerpt(reply: Reply): string {
  let body: unknown;
  try {
    body = reply.json();
  } catch {
    body = null;
  }
  const parsed = errorBodySchema.safeParse(body);
  if (parsed.success) {
    const { error, message, detail } = parsed.data;
    if (typeof error === "string") return safeSlice(error, 0, 300);
    const inner = errorMessageSchema.safeParse(error);
    if (inner.success) return safeSlice(inner.data.message, 0, 300);
    for (const text of [message, detail])
      if (typeof text === "string" && text !== "") return safeSlice(text, 0, 300);
  }
  return safeSlice(reply.text.trim(), 0, 300);
}

/** Code HTTP du moteur → `ImageError` avec le geste utile ; le détail du moteur va au journal. */
export function raiseForStatus(reply: Reply, what: string): void {
  const code = reply.statusCode;
  if (code < 400) return;
  const detail = `${what}: HTTP ${code}: ${errorExcerpt(reply)}`;
  if (code === 401 || code === 403)
    throw new ImageError("Clé API refusée par le moteur d'images. " + HINT_ADMIN, {
      code: "unavailable",
      detail,
      status: code,
    });
  if (code === 429)
    throw new ImageError("Moteur d'images saturé : réessayez dans un instant.", {
      code: "busy",
      detail,
      status: code,
    });
  if (code >= 500)
    throw new ImageError(`Moteur d'images en erreur (HTTP ${code}).`, {
      code: "engine",
      detail,
      status: code,
    });
  throw new ImageError(`Le moteur a refusé la demande (HTTP ${code}).`, {
    code: "refused",
    detail,
    status: code,
  });
}

export function jsonBody(reply: Reply, what: string): unknown {
  try {
    return reply.json();
  } catch (e) {
    throw new ImageError("Réponse illisible du moteur d'images.", {
      code: "engine",
      detail: `${what}: ${reprErreur(e)}`,
      cause: e,
    });
  }
}
