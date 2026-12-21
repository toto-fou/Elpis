// SPDX-License-Identifier: MIT
/** packages/browser/src/relais.ts — secret relay of a sandbox's browser (outside the container, in the tool host): HTTP proxy on a unix socket that carries all the outgoing traffic of the browser; destinations judged by the host; for the origins of a secret in use only, TLS terminated by the authority of the instance, substitute of a login replaced by the value (armed window, origin of the secret, request body), 401 Basic and Digest challenges answered by the relay, value and encoded forms purged from the responses; elsewhere an untouched CONNECT tunnel. */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, closeSync, constants, fstatSync, lstatSync, openSync, unlinkSync } from "node:fs";
import path from "node:path";
import { createServer as serveurHttp, request as requeteHttp } from "node:http";
import type {
  ClientRequestArgs,
  IncomingHttpHeaders,
  IncomingMessage,
  Server,
  ServerResponse,
} from "node:http";
import { request as requeteHttps } from "node:https";
import type { RequestOptions as OptionsHttps } from "node:https";
import { connect as connexionNet, isIP } from "node:net";
import type { Socket } from "node:net";
import { Transform } from "node:stream";
import type { Duplex, TransformCallback } from "node:stream";
import { pipeline } from "node:stream/promises";
import { connect as connexionTls, createSecureContext, getCACertificates, TLSSocket } from "node:tls";
import type { ConnectionOptions, SecureContext } from "node:tls";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

import { isErrno } from "@elpis/common";
import { saisirSocket } from "@elpis/security";

import { Feuilles } from "./autorite";
import { traceStreamAbort, warnNameOnly } from "./trace";
import type { Autorite } from "./autorite";

/** Verdict of the host on a destination: address to join (never resolved again) and every judged address, or reason of the refusal, the one the model reads (`journal`: text of the host's log when it differs). */
export type VerdictRelais =
  | { readonly ok: true; readonly adresse: string; readonly adresses?: readonly string[] }
  | { readonly ok: false; readonly motif: string; readonly journal?: string };
export type JugeRelais = (hote: string, port: number) => Promise<VerdictRelais>;

/** Credentials of a secret, resolved by the core at the last moment: SECRET, kept in memory as long as the binding (purge of the responses). */
export interface IdentifiantsRelais {
  readonly username: string;
  readonly secret: string;
}

/** Secret in use in a session of the sandbox's browser. */
export interface LiaisonRelais {
  readonly id: string;
  readonly nom: string;
  readonly kind: "web-login" | "http-auth";
  /** Origins `scheme://host[:port]` of the secret. */
  readonly origines: readonly string[];
  readonly tls: "strict" | "insecure";
  /** Substitute used once that a login types in place of the password (web-login). */
  readonly substitut: string | null;
  /** http-auth: key of the service session that asked for the binding; Authorization is only added to the requests that carry it (header `ENTETE_LIAISON`), never to the other processes of the sandbox. */
  readonly cle?: string | null;
  /** Lifetime of the binding without extension (default `liaisonMs`). */
  readonly dureeMs?: number;
  resoudre(): Promise<IdentifiantsRelais | null>;
}

/** Header that carries the key of an http-auth binding (set by the session of the sandbox service, removed by the relay). */
const ENTETE_LIAISON = "x-elpis-binding";

interface EtatLiaison {
  readonly l: LiaisonRelais;
  /** Term of the binding (extended at each call of the account). */
  jusqua: number;
  fenetreJusqua: number;
  valeur: IdentifiantsRelais | null;
  formes: Buffer[];
  substitutions: number;
  refus: number;
  digest: DefiDigest | null;
  nc: number;
  basic: boolean;
}

interface DefiDigest {
  readonly realm: string;
  readonly nonce: string;
  readonly opaque: string | null;
  readonly qop: string | null;
  readonly algorithme: string;
}

/** Bounds of the relay; tests tune them. */
export const reglagesRelaisNavigateur = {
  /** Request body kept in memory to be inspected (substitution, retry after a 401); beyond, to an origin in its login window: 413. */
  corpsMax: 1024 * 1024,
  /** Bytes of bodies that one relay keeps in memory at a time (every request); beyond: 503. */
  tamponsMax: 8 * 1024 * 1024,
  /** Upstream connection: total time, every address tried (ms). */
  connexionMs: 10_000,
  /** Time before the next address is tried while a connection drags on (ms, RFC 8305). */
  essaiSuivantMs: 250,
  /** Default lifetime of a binding without extension (ms). */
  liaisonMs: 15 * 60_000,
  /** Substitutions per armed window: one submit (a second one could store the value to read it back otherwise). */
  substitutionsMax: 1,
};

const SAUT_PAR_SAUT = new Set([
  "proxy-connection",
  "proxy-authorization",
  "connection",
  "keep-alive",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);
const METHODES_SUBSTITUTION = new Set(["POST", "PUT", "PATCH"]);
/** Request headers that never go upstream. */
const NON_RELAYES = new Set([...SAUT_PAR_SAUT, ENTETE_LIAISON]);
const MASQUE = "[secret]";

/** Forms under which a value can come back, same list as `formesSecret` of the service (services/browser/src/secret_util.ts): raw, URL and form (%xx in upper and lower case, every byte encoded), HTML (named, decimal, hexadecimal entities), JSON (`\/`, `\uXXXX` of the non-ASCII, of the HTML characters or of all), base64, hexadecimal. */
export function formesValeur(v: string): string[] {
  if (v.length < 3) return [];
  const o = Buffer.from(v, "utf8");
  const b64 = o.toString("base64");
  const f = new Set([v, b64, b64.replace(/={1,2}$/u, ""), o.toString("base64url"), o.toString("hex")]);
  const pourcents = [[...o].map((x) => `%${x.toString(16).padStart(2, "0").toUpperCase()}`).join("")];
  try {
    const u = encodeURIComponent(v);
    pourcents.push(
      u,
      u.replaceAll("%20", "+"),
      new URLSearchParams({ x: v }).toString().slice(2),
      encodeURI(v),
    );
  } catch (e) {
    if (!(e instanceof URIError)) throw e;
  }
  for (const p of pourcents) {
    f.add(p);
    f.add(p.replace(/%[0-9A-F]{2}/gu, (m) => m.toLowerCase()));
  }
  f.add(
    v
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;"),
  );
  f.add(
    v.replaceAll("&", "&amp;").replaceAll("\u00a0", "&nbsp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
  );
  f.add(v.replaceAll("&", "&amp;").replaceAll("\u00a0", "&nbsp;").replaceAll('"', "&quot;"));
  const car = [...v];
  const html = (c: string): boolean => /[&<>"']/u.test(c);
  const dec = (c: string): string => `&#${c.codePointAt(0) ?? 0};`;
  const hex = (c: string): string => `&#x${(c.codePointAt(0) ?? 0).toString(16)};`;
  f.add(car.map((c) => (html(c) ? dec(c) : c)).join(""));
  f.add(car.map((c) => (html(c) ? hex(c) : c)).join(""));
  f.add(car.map(dec).join(""));
  f.add(car.map(hex).join(""));
  f.add(car.map((c) => hex(c).toUpperCase().replace("&#X", "&#x")).join(""));
  const u4 = (c: string): string => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`;
  const majuscules = (j: string): string =>
    j.replace(/\\u([0-9a-f]{4})/gu, (_m, h: string) => `\\u${h.toUpperCase()}`);
  const json = JSON.stringify(v).slice(1, -1);
  const ascii = json.replace(/[^\p{ASCII}]/gu, (c) => c.split("").map(u4).join(""));
  const sur = (j: string): string => j.replace(/[<>&']/gu, u4);
  for (const j of [json, ascii, sur(json), sur(ascii), v.split("").map(u4).join("")]) {
    f.add(j);
    f.add(j.replaceAll("/", "\\/"));
    f.add(majuscules(j));
  }
  return [...f].filter((x) => x.length >= 3).sort((a, b) => b.length - a.length);
}

/** Forms of an `Authorization: Basic` header (user name and value) that the upstream can send back: raw, base64 (three variants). */
function formesBasic(username: string, secret: string): string[] {
  const brut = `${username}:${secret}`;
  const b64 = Buffer.from(brut, "utf8").toString("base64");
  return [brut, b64, b64.replace(/={1,2}$/u, ""), Buffer.from(brut, "utf8").toString("base64url")];
}

/** Value encoded for the body where it replaces the substitute: form, JSON, else raw. */
export function valeurPourCorps(valeur: string, typeContenu: string): string {
  const t = typeContenu.toLowerCase();
  if (t.includes("application/x-www-form-urlencoded"))
    return new URLSearchParams({ x: valeur }).toString().slice(2);
  if (/[/+]json\b/u.test(t)) return JSON.stringify(valeur).slice(1, -1);
  return valeur;
}

/** Replaces every occurrence of `de` by `par` in `b`. */
export function remplacerOctets(b: Buffer, de: Buffer, par: Buffer): Buffer {
  if (de.length === 0) return b;
  const morceaux: Buffer[] = [];
  let i = 0;
  for (let j = b.indexOf(de, i); j >= 0; j = b.indexOf(de, i)) {
    morceaux.push(b.subarray(i, j), par);
    i = j + de.length;
  }
  if (i === 0) return b;
  morceaux.push(b.subarray(i));
  return Buffer.concat(morceaux);
}

/** Stream that purges forms (bytes) and holds back a tail for the occurrences that straddle two chunks. */
export class Purgeur extends Transform {
  private reste: Buffer = Buffer.alloc(0);
  private readonly traine: number;
  private readonly formes: readonly Buffer[];
  private readonly par: Buffer;

  constructor(formes: readonly Buffer[], par: Buffer) {
    super();
    this.formes = formes;
    this.par = par;
    this.traine = Math.max(0, ...formes.map((f) => f.length - 1));
  }

  override _transform(morceau: Buffer, _e: BufferEncoding, fin: TransformCallback): void {
    let b: Buffer = Buffer.concat([this.reste, morceau]);
    for (const f of this.formes) b = remplacerOctets(b, f, this.par);
    const coupe = Math.max(0, b.length - this.traine);
    this.reste = b.subarray(coupe);
    fin(null, b.subarray(0, coupe));
  }

  override _flush(fin: TransformCallback): void {
    let b: Buffer = this.reste;
    for (const f of this.formes) b = remplacerOctets(b, f, this.par);
    fin(null, b);
  }
}

/** WHATWG origin (`scheme://host[:port]`, default port left out) of a host and a port. */
export function origineDe(schema: "http" | "https", hote: string, port: number): string {
  const h = isIP(hote) === 6 ? `[${hote}]` : hote.toLowerCase();
  const defaut = schema === "https" ? 443 : 80;
  return `${schema}://${h}${port === defaut ? "" : `:${port}`}`;
}

/** Comparable host name: lower case, brackets and final dot removed (`example.com.` is `example.com`). */
function hoteNormal(h: string): string {
  return h
    .toLowerCase()
    .replace(/^\[|\]$/gu, "")
    .replace(/\.+$/u, "");
}

function hotePort(brut: string, defaut: number): { hote: string; port: number } | null {
  const m = /^\[([^\]]+)\](?::(\d+))?$/u.exec(brut) ?? /^([^:/\s]+)(?::(\d+))?$/u.exec(brut);
  if (!m?.[1]) return null;
  const port = m[2] ? Number(m[2]) : defaut;
  const hote = hoteNormal(m[1]);
  return hote && port > 0 && port < 65536 ? { hote, port } : null;
}

/** Scheme, host (normalized) and port of an origin `scheme://host[:port]`, `null` when it cannot be read. */
function partiesOrigine(o: string): { schema: "http" | "https"; hote: string; port: number } | null {
  try {
    const u = new URL(o);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const schema = u.protocol === "https:" ? "https" : "http";
    return { schema, hote: hoteNormal(u.hostname), port: Number(u.port || (schema === "https" ? 443 : 80)) };
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    return null;
  }
}

/** Coverage of a destination by the bindings: `exactes` by its origin, `liees` also by the same host or the same address on the same port, `schemas` of the origins concerned. */
interface Couverture {
  readonly liees: EtatLiaison[];
  readonly exactes: EtatLiaison[];
  readonly schemas: ReadonlySet<"http" | "https">;
}

/** `WWW-Authenticate` challenges of a response (repeated headers kept): scheme and parameters, read in one pass (the header comes from the origin). */
export function defisAuth(brut: readonly string[]): { schema: string; params: Record<string, string> }[] {
  const sortie: { schema: string; params: Record<string, string> }[] = [];
  for (let i = 0; i + 1 < brut.length; i += 2)
    if ((brut[i] ?? "").toLowerCase() === "www-authenticate") lireDefis(brut[i + 1] ?? "", sortie);
  return sortie;
}

/** Token character: ASCII letter, digit, `_` or `-`. */
function estCaractereJeton(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 45;
}

/** Header blank: space, tab, carriage return, line feed. */
function estBlanc(c: string | undefined): boolean {
  return c === " " || c === "\t" || c === "\r" || c === "\n";
}

/** Adds the challenges of a value to `sortie`: a token followed by `=` is a parameter of the current challenge, else a new scheme. */
function lireDefis(t: string, sortie: { schema: string; params: Record<string, string> }[]): void {
  const n = t.length;
  let i = 0;
  let courant: { schema: string; params: Record<string, string> } | null = null;
  const sauter = (avecVirgule: boolean): void => {
    while (i < n && (estBlanc(t[i]) || (avecVirgule && t[i] === ","))) i++;
  };
  sauter(true);
  while (i < n) {
    const debut = i;
    while (i < n && estCaractereJeton(t.charCodeAt(i))) i++;
    const nom = t.slice(debut, i);
    if (!nom) {
      i++;
      sauter(true);
      continue;
    }
    sauter(false);
    if (courant !== null && t[i] === "=") {
      i++;
      sauter(false);
      let valeur: string;
      if (t[i] === '"') {
        const morceaux: string[] = [];
        i++;
        while (i < n && t[i] !== '"') {
          if (t[i] === "\\" && i + 1 < n) i++;
          morceaux.push(t[i] ?? "");
          i++;
        }
        i++;
        valeur = morceaux.join("");
      } else {
        const d = i;
        while (i < n && t[i] !== "," && !estBlanc(t[i])) i++;
        valeur = t.slice(d, i);
      }
      courant.params[nom.toLowerCase()] = valeur;
    } else {
      const c = nom.charCodeAt(0);
      if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
        courant = { schema: nom.toLowerCase(), params: {} };
        sortie.push(courant);
      }
    }
    sauter(true);
  }
}

/** Digest response (RFC 7616: MD5, SHA-256 and their -sess variants, qop auth or none). */
export function reponseDigest(
  d: DefiDigest,
  id: IdentifiantsRelais,
  methode: string,
  uri: string,
  nc: number,
  cnonce: string = randomBytes(8).toString("hex"),
): string {
  const algo = d.algorithme.toUpperCase();
  const h = (s: string): string =>
    createHash(algo.startsWith("SHA-256") ? "sha256" : "md5")
      .update(s, "utf8")
      .digest("hex");
  let ha1 = h(`${id.username}:${d.realm}:${id.secret}`);
  if (algo.endsWith("-SESS")) ha1 = h(`${ha1}:${d.nonce}:${cnonce}`);
  const ha2 = h(`${methode}:${uri}`);
  const ncs = nc.toString(16).padStart(8, "0");
  const qop = d.qop ? "auth" : null;
  const reponse = qop ? h(`${ha1}:${d.nonce}:${ncs}:${cnonce}:${qop}:${ha2}`) : h(`${ha1}:${d.nonce}:${ha2}`);
  const q = (v: string): string => `"${v.replace(/(["\\])/gu, "\\$1")}"`;
  const champs = [
    `username=${q(id.username)}`,
    `realm=${q(d.realm)}`,
    `nonce=${q(d.nonce)}`,
    `uri=${q(uri)}`,
    `algorithm=${d.algorithme}`,
    `response=${q(reponse)}`,
  ];
  if (qop) champs.push(`qop=${qop}`, `nc=${ncs}`, `cnonce=${q(cnonce)}`);
  if (d.opaque !== null) champs.push(`opaque=${q(d.opaque)}`);
  return `Digest ${champs.join(", ")}`;
}

function egal(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** Body read in memory, held to `max` bytes and reserved as it comes in the relay's budget: the body, or `trop` / `occupe` (reading stopped). */
function lireCorps(
  req: IncomingMessage,
  max: number,
  reserver: (n: number) => boolean,
): Promise<Buffer | "trop" | "occupe"> {
  return new Promise((ok, ko) => {
    const morceaux: Buffer[] = [];
    let n = 0;
    const arret = (issue: "trop" | "occupe"): void => {
      req.removeListener("data", donnees);
      req.pause();
      ok(issue);
    };
    const donnees = (d: Buffer): void => {
      n += d.length;
      if (n > max) return arret("trop");
      if (!reserver(d.length)) return arret("occupe");
      morceaux.push(d);
    };
    req.on("data", donnees);
    req.on("end", () => ok(Buffer.concat(morceaux)));
    req.on("error", ko);
    req.on("close", () => {
      if (!req.complete) ko(new Error("request aborted by the client"));
    });
  });
}

/** Request stream relayed without being kept: tells each substitute that goes through (counted as refused), bytes untouched. */
class Detecteur extends Transform {
  private reste: Buffer = Buffer.alloc(0);
  private readonly cherches: readonly { sub: Buffer; vu: () => void }[];
  private readonly traine: number;

  constructor(cherches: readonly { sub: Buffer; vu: () => void }[]) {
    super();
    this.cherches = cherches;
    this.traine = Math.max(0, ...cherches.map((c) => c.sub.length - 1));
  }

  override _transform(morceau: Buffer, _e: BufferEncoding, fin: TransformCallback): void {
    const b = Buffer.concat([this.reste, morceau]);
    for (const c of this.cherches) if (b.includes(c.sub)) c.vu();
    this.reste = b.subarray(Math.max(0, b.length - this.traine));
    fin(null, morceau);
  }
}

/** Socket open to all (0666: the sandbox service has not the UID of the host) without following a link set by the sandbox: taken with O_PATH|O_NOFOLLOW, checked to be a socket, mode set through /proc/self/fd on that inode only; returns its inode. */
export function ouvrirSocketATous(chemin: string): number {
  const fd = saisirSocket(chemin);
  try {
    chmodSync(`/proc/self/fd/${fd}`, 0o666);
    return fstatSync(fd).ino;
  } finally {
    closeSync(fd);
  }
}

/** Addresses alternated by family, the family of the first one first (RFC 8305). */
function alterner(adresses: readonly string[]): string[] {
  const premiere = isIP(adresses[0] ?? "");
  const a = adresses.filter((x) => isIP(x) === premiere);
  const b = adresses.filter((x) => isIP(x) !== premiere);
  const sortie: string[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++)
    sortie.push(...[a[i], b[i]].filter((x) => x !== undefined));
  return sortie;
}

/** TCP connection to the first judged address that answers: next try after `essaiSuivantMs` or at a failure (Happy Eyeballs), the whole held to `connexionMs`. */
export function connecterAdresses(adresses: readonly string[], port: number): Promise<Socket> {
  const liste = alterner(adresses);
  return new Promise((ok, ko) => {
    const essais = new Set<Socket>();
    let i = 0;
    let fini = false;
    let derniere: unknown = new Error("no address to connect to");
    let pas: NodeJS.Timeout | undefined;
    const total = setTimeout(
      () => terminer(new Error(`connection to port ${port} timed out`)),
      reglagesRelaisNavigateur.connexionMs,
    );
    const terminer = (e: unknown, s?: Socket): void => {
      if (fini) return;
      fini = true;
      clearTimeout(total);
      clearTimeout(pas);
      for (const x of essais) if (x !== s) x.destroy();
      if (s) ok(s);
      else ko(e);
    };
    const suivant = (): void => {
      clearTimeout(pas);
      if (fini) return;
      const adresse = liste[i++];
      if (adresse === undefined) {
        if (essais.size === 0) terminer(derniere);
        return;
      }
      const s = connexionNet({ host: adresse, port });
      essais.add(s);
      s.once("connect", () => terminer(null, s));
      s.on("error", (e) => {
        if (fini) return;
        essais.delete(s);
        s.destroy();
        derniere = e;
        suivant();
      });
      pas = setTimeout(suivant, reglagesRelaisNavigateur.essaiSuivantMs);
    };
    suivant();
  });
}

/** Refusal of the relay; with `req` (body not read) the connection is closed after the response. */
function refuser(res: ServerResponse, statut: number, motif: string, req?: IncomingMessage): void {
  if (res.headersSent) return void res.destroy();
  const texte = `Blocked by the Elpis browser relay: ${motif}.`;
  res.writeHead(statut, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
    ...(req ? { connection: "close" } : {}),
  });
  res.end(texte);
  if (req) res.once("finish", () => req.destroy());
}

interface OptionsRelais {
  /** Unix socket of the relay on the host (`<P>/.elpis-agent/browser-relay.sock`). */
  readonly socket: string;
  /** `Proxy-Authorization: Bearer` token expected from the sandbox service. */
  readonly jeton: string;
  readonly juger: JugeRelais;
  readonly autorite: Autorite;
  readonly journal?: (m: string) => void;
  /** Trusted authorities for the upstream in strict TLS (default: those of Node and of the system). */
  readonly caAmont?: readonly string[];
}

/** Secret relay of the browser of ONE sandbox (one per account). */
export class RelaisNavigateur {
  private serveur: Server;
  private readonly interne: Server;
  private readonly feuilles: Feuilles;
  private readonly liaisons = new Map<string, EtatLiaison>();
  private readonly ouvertes = new Set<Socket>();
  private readonly journal: (m: string) => void;
  private ino: number | null = null;
  /** Folder of the socket, kept open as long as the server listens. */
  private dossierFd: number | null = null;
  /** Bytes of request bodies kept in memory now (bound `tamponsMax`). */
  private tampons = 0;
  /** Authorities of the joined servers, loaded once. */
  private amont: SecureContext | undefined;

  private readonly o: OptionsRelais;

  constructor(o: OptionsRelais) {
    this.o = o;
    this.journal = o.journal ?? ((): void => undefined);
    this.feuilles = new Feuilles(o.autorite);
    this.serveur = this.creerServeur();
    this.interne = serveurHttp((req, res) => {
      const origine = (req.socket as Socket & { origineElpis?: string }).origineElpis ?? "";
      this.versOrigine(req, res, origine, req.url ?? "/").catch((e: unknown) => this.echec(res, e));
    });
    // CONNECT in a decrypted stream: a tunnel would escape the purge.
    this.interne.on("connect", (_req: IncomingMessage, s: Socket) => {
      s.end("HTTP/1.1 405 Method Not Allowed\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
    });
    this.interne.on("upgrade", (req: IncomingMessage, s: Socket, tete: Buffer) => {
      const origine = (s as Socket & { origineElpis?: string }).origineElpis ?? null;
      this.miseANiveau(req, s, tete, origine).catch((e: unknown) => this.echec(s, e));
    });
  }

  /** Failure of a request (client gone, upstream cut): connection closed, never an unhandled rejection (the tool host serves every account). */
  private echec(cible: ServerResponse | Socket, e: unknown): void {
    this.journal(`request dropped: ${e instanceof Error ? e.message : String(e)}`);
    cible.destroy();
  }

  private creerServeur(): Server {
    const srv = serveurHttp((req, res) => {
      this.requeteClaire(req, res).catch((e: unknown) => this.echec(res, e));
    });
    srv.on("connect", (req: IncomingMessage, s: Socket, tete: Buffer) => {
      this.tunnel(req, s, tete).catch((e: unknown) => this.echec(s, e));
    });
    srv.on("upgrade", (req: IncomingMessage, s: Socket, tete: Buffer) => {
      this.miseANiveau(req, s, tete, null).catch((e: unknown) => this.echec(s, e));
    });
    srv.on("connection", (s: Socket) => this.suivre(s));
    return srv;
  }

  /** Listens again (socket removed or replaced in the sandbox), bindings kept. */
  async rouvrir(): Promise<void> {
    this.serveur.close();
    this.fermerDossier();
    this.serveur = this.creerServeur();
    await this.ouvrir();
  }

  /** Folder of the socket closed after the server: libuv removes the socket by this path, which must still designate the same folder. */
  private fermerDossier(): void {
    const fd = this.dossierFd;
    if (fd === null) return;
    this.dossierFd = null;
    closeSync(fd);
  }

  private suivre(s: Socket): void {
    this.ouvertes.add(s);
    s.once("close", () => this.ouvertes.delete(s));
    s.on("error", () => s.destroy());
  }

  /** Listens on the socket (0666: the sandbox service has not the UID of the host), former socket removed. */
  async ouvrir(): Promise<void> {
    try {
      unlinkSync(this.o.socket);
    } catch (e) {
      if (!isErrno(e, "ENOENT"))
        this.journal(`old relay socket not removed: ${e instanceof Error ? e.name : "error"}`);
    }
    // Socket created through /proc/self/fd/N/name: a sandbox path too long for sun_path (108 bytes) stays usable.
    const dossier = openSync(path.dirname(this.o.socket), constants.O_RDONLY | constants.O_DIRECTORY);
    try {
      await new Promise<void>((ok, ko) => {
        this.serveur.once("error", ko);
        this.serveur.listen(`/proc/self/fd/${dossier}/${path.basename(this.o.socket)}`, () => ok());
      });
    } catch (e) {
      closeSync(dossier);
      throw e;
    }
    this.dossierFd = dossier;
    this.ino = ouvrirSocketATous(this.o.socket);
  }

  /** True when the socket listened to is still the one of the relay (the sandbox can remove or replace the files of /run/elpis). */
  ecoute(): boolean {
    try {
      const st = lstatSync(this.o.socket);
      return st.isSocket() && st.ino === this.ino && this.serveur.listening;
    } catch (e) {
      if (!isErrno(e, "ENOENT"))
        warnNameOnly("[browser-relay] socket check failed, relay treated as gone", e);
      return false;
    }
  }

  async fermer(): Promise<void> {
    for (const s of this.ouvertes) s.destroy();
    await new Promise<void>((ok) => this.serveur.close(() => ok()));
    this.fermerDossier();
    this.liaisons.clear();
  }

  /** Secret in use in a session: its origins go through the relay (TLS terminated), without an armed window. */
  lier(l: LiaisonRelais): void {
    this.liaisons.set(l.id, {
      l,
      jusqua: Date.now() + (l.dureeMs ?? reglagesRelaisNavigateur.liaisonMs),
      fenetreJusqua: 0,
      valeur: null,
      formes: [],
      substitutions: 0,
      refus: 0,
      digest: null,
      nc: 0,
      basic: false,
    });
  }

  /** Opens the substitution window of a web-login binding for `dureeMs` (the time of a login). */
  armer(id: string, dureeMs: number): void {
    const e = this.liaisons.get(id);
    if (e === undefined) return;
    e.fenetreJusqua = Date.now() + dureeMs;
    e.substitutions = 0;
    e.refus = 0;
  }

  /** Closes the window; result of the login (substitutions done, substitutes refused). */
  desarmer(id: string): { substitutions: number; refus: number } {
    const e = this.liaisons.get(id);
    if (e === undefined) return { substitutions: 0, refus: 0 };
    e.fenetreJusqua = 0;
    return { substitutions: e.substitutions, refus: e.refus };
  }

  oublier(id: string): void {
    this.liaisons.delete(id);
  }

  /** Current bindings (ids, for the tests and the state). */
  ids(): string[] {
    return this.vivantes().map((e) => e.l.id);
  }

  /** Moves the term of every binding to `dureeMs` from now (call of a tool of the account). */
  prolonger(dureeMs: number): void {
    const fin = Date.now() + dureeMs;
    for (const e of this.vivantes()) e.jusqua = Math.max(e.jusqua, fin);
  }

  /** Bindings within their term; the others are forgotten. */
  private vivantes(): EtatLiaison[] {
    const t = Date.now();
    for (const [id, e] of this.liaisons) if (e.jusqua <= t) this.liaisons.delete(id);
    return [...this.liaisons.values()];
  }

  /** Bindings that cover the judged destination `v` (`schema://hote:port`): decided on the normalized name AND on the joined address, so that the origin of a secret is intercepted however it is named (IP address, final dot, other name). */
  private async couvrant(
    schema: "http" | "https",
    hote: string,
    port: number,
    v: { readonly adresse: string; readonly adresses?: readonly string[] },
  ): Promise<Couverture> {
    const liees: EtatLiaison[] = [];
    const exactes: EtatLiaison[] = [];
    const schemas = new Set<"http" | "https">();
    if (this.liaisons.size === 0) return { liees, exactes, schemas };
    const nom = hoteNormal(hote);
    const cible = new Set(v.adresses ?? [v.adresse]);
    for (const e of this.vivantes()) {
      let touchee = false;
      for (const o of e.l.origines) {
        const p = partiesOrigine(o);
        if (p === null || p.port !== port) continue;
        let meme = p.hote === nom;
        if (!meme) {
          const w = await this.o.juger(p.hote, p.port).catch((err: unknown) => {
            warnNameOnly("[browser-relay] origin not judged, not matched", err);
            return null;
          });
          meme = w !== null && w.ok && (w.adresses ?? [w.adresse]).some((a) => cible.has(a));
        }
        if (!meme) continue;
        touchee = true;
        schemas.add(p.schema);
        if (p.hote === nom && p.schema === schema && !exactes.includes(e)) exactes.push(e);
      }
      if (touchee) liees.push(e);
    }
    return { liees, exactes, schemas };
  }

  /** TLS of the upstream for exact bindings: strict, unless all those that cover the origin (at least one) relax it. */
  private optionsTls(
    hote: string,
    exactes: readonly EtatLiaison[],
  ): Pick<ConnectionOptions, "servername" | "rejectUnauthorized" | "secureContext"> {
    this.amont ??= createSecureContext({
      ca: this.o.caAmont
        ? [...this.o.caAmont]
        : [...new Set([...getCACertificates("default"), ...getCACertificates("system")])],
    });
    return {
      ...(isIP(hote) ? {} : { servername: hote }),
      rejectUnauthorized: !(exactes.length > 0 && exactes.every((e) => e.l.tls === "insecure")),
      secureContext: this.amont,
    };
  }

  private autorise(req: IncomingMessage): boolean {
    const a = String(req.headers["proxy-authorization"] ?? "");
    const p = a.toLowerCase().startsWith("bearer ") ? a.slice(7).trim() : "";
    return this.o.jeton !== "" && p !== "" && egal(p, this.o.jeton);
  }

  private async valeur(e: EtatLiaison): Promise<IdentifiantsRelais | null> {
    if (e.valeur !== null) return e.valeur;
    const v = await e.l.resoudre().catch((err: unknown) => {
      warnNameOnly("[browser-relay] binding not resolved, no secret relayed", err);
      return null;
    });
    if (v === null || !v.secret) return null;
    e.valeur = v;
    const formes = new Set([
      ...formesValeur(v.secret),
      ...(e.l.kind === "http-auth" ? formesBasic(v.username, v.secret) : []),
    ]);
    e.formes = [...formes].sort((a, b) => b.length - a.length).map((f) => Buffer.from(f, "utf8"));
    return v;
  }

  /** Plain http request (absolute form): refusal, origin of a secret (handled), else relayed as it is. */
  private async requeteClaire(req: IncomingMessage, res: ServerResponse): Promise<void> {
    req.on("error", () => undefined);
    if (!this.autorise(req)) return refuser(res, 407, "missing or invalid relay token");
    let u: URL;
    try {
      u = new URL(req.url ?? "");
    } catch (e) {
      if (!(e instanceof TypeError)) throw e;
      return refuser(res, 400, "malformed proxy request");
    }
    if (u.protocol !== "http:") return refuser(res, 400, "only http requests are relayed in clear");
    const hote = hoteNormal(u.hostname);
    if (!hote) return refuser(res, 400, "malformed proxy request");
    await this.versOrigine(req, res, origineDe("http", hote, Number(u.port || 80)), u.pathname + u.search);
  }

  /** CONNECT: refusal, untouched tunnel, or TLS terminated for the origin of a secret. */
  private async tunnel(req: IncomingMessage, client: Socket, tete: Buffer): Promise<void> {
    this.suivre(client);
    if (!this.autorise(req))
      return void client.end("HTTP/1.1 407 Proxy Authentication Required\r\ncontent-length: 0\r\n\r\n");
    const hp = hotePort(req.url ?? "", 443);
    if (hp === null) return void client.end("HTTP/1.1 400 Bad Request\r\ncontent-length: 0\r\n\r\n");
    const v = await this.o.juger(hp.hote, hp.port);
    if (client.destroyed) return;
    if (!v.ok) {
      this.journal(`refused tunnel ${req.url ?? ""}: ${v.journal ?? v.motif}`);
      const corps = `Blocked by the Elpis browser relay: ${v.motif}.`;
      return void client.end(
        `HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain; charset=utf-8\r\ncontent-length: ${Buffer.byteLength(corps)}\r\n\r\n${corps}`,
      );
    }
    const c = await this.couvrant("https", hp.hote, hp.port, v);
    if (client.destroyed) return;
    if (c.liees.length > 0 && !c.schemas.has("https")) {
      // Port of an http origin of a secret: the same interception, in the clear (HTTP or WebSocket in the tunnel).
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (tete.length) client.unshift(tete);
      (client as Socket & { origineElpis?: string }).origineElpis = origineDe("http", hp.hote, hp.port);
      this.interne.emit("connection", client);
      return;
    }
    if (c.liees.length === 0) {
      let amont: Socket;
      try {
        amont = await connecterAdresses(v.adresses ?? [v.adresse], hp.port);
      } catch (e) {
        this.journal(`tunnel ${req.url ?? ""} unreachable: ${e instanceof Error ? e.message : String(e)}`);
        if (!client.destroyed) client.end("HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\n\r\n");
        return;
      }
      this.suivre(amont);
      const fin = (): void => {
        amont.destroy();
        client.destroy();
      };
      amont.on("error", fin);
      client.on("close", fin);
      if (client.destroyed) return fin();
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (tete.length) amont.write(tete);
      amont.pipe(client);
      client.pipe(amont);
      return;
    }
    let contexte: ReturnType<Feuilles["contexte"]>;
    try {
      contexte = this.feuilles.contexte(hp.hote);
    } catch (e) {
      this.journal(`no certificate for ${hp.hote}: ${e instanceof Error ? e.message : String(e)}`);
      return void client.end("HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\n\r\n");
    }
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (tete.length) client.unshift(tete);
    const ts = new TLSSocket(client, { isServer: true, secureContext: contexte }) as TLSSocket & {
      origineElpis?: string;
    };
    ts.origineElpis = origineDe("https", hp.hote, hp.port);
    ts.on("error", () => client.destroy());
    this.interne.emit("connection", ts);
  }

  /** Request to `origine` (plain http, or decrypted https): substitution, HTTP authentication, purge of the response. */
  private async versOrigine(
    req: IncomingMessage,
    res: ServerResponse,
    origine: string,
    chemin: string,
  ): Promise<void> {
    req.on("error", () => undefined);
    const methode = (req.method ?? "GET").toUpperCase();
    // TRACE and TRACK send back the request that the upstream received (substitution, Authorization): never relayed.
    if (methode === "TRACE" || methode === "TRACK") return refuser(res, 405, `${methode} is not relayed`);
    const p = partiesOrigine(origine);
    if (p === null) return refuser(res, 400, "malformed destination");
    const https = p.schema === "https";
    const { port, hote } = p;
    const v = await this.o.juger(hote, port);
    if (!v.ok) {
      this.journal(`refused ${origine}: ${v.journal ?? v.motif}`);
      return refuser(res, 403, v.motif);
    }
    const { liees, exactes } = await this.couvrant(p.schema, hote, port, v);
    const maintenant = Date.now();
    const substituts = this.vivantes().filter((e) => e.l.kind === "web-login" && e.l.substitut !== null);
    const raisonDe = (e: EtatLiaison, dansUrl: boolean): string | null =>
      !exactes.includes(e)
        ? `towards ${origine}, not an origin of the secret`
        : e.fenetreJusqua <= maintenant
          ? "outside the login window"
          : dansUrl
            ? "in the URL (only request bodies are substituted)"
            : !METHODES_SUBSTITUTION.has(methode)
              ? `in a ${methode} request`
              : e.substitutions >= reglagesRelaisNavigateur.substitutionsMax
                ? "too many submissions in this window"
                : null;
    const refuserSubstitut = (e: EtatLiaison, raison: string): void => {
      e.refus++;
      this.journal(`placeholder of secret '${e.l.nom}' not substituted: ${raison}`);
    };
    // Authorization for the session that asked for the binding only: its key is in the request.
    const cle = String(req.headers[ENTETE_LIAISON] ?? "");
    const auth = exactes.find(
      (e) => e.l.kind === "http-auth" && typeof e.l.cle === "string" && cle !== "" && egal(cle, e.l.cle),
    );
    // Body kept in memory only when it must be inspected: possible substitution (exact origin in its window, allowed method), or retry after a 401 (small known body); else relayed as a stream.
    const max = reglagesRelaisNavigateur.corpsMax;
    const longueur =
      req.headers["content-length"] === undefined ? null : Number(req.headers["content-length"]);
    const sansCorps = longueur === 0 || (longueur === null && req.headers["transfer-encoding"] === undefined);
    const enFenetre = substituts.some(
      (e) => exactes.includes(e) && e.fenetreJusqua > maintenant && METHODES_SUBSTITUTION.has(methode),
    );
    const garder = enFenetre || (auth !== undefined && (sansCorps || (longueur !== null && longueur <= max)));
    let corps: Buffer | null = null;
    if (garder) {
      if (longueur !== null && longueur > max)
        return refuser(res, 413, `request body over ${max} bytes towards an origin covered by a secret`, req);
      let reserve = 0;
      const liberer = (): void => {
        this.tampons -= reserve;
        reserve = 0;
      };
      res.once("close", liberer);
      const lu = await lireCorps(req, max, (n) => {
        if (this.tampons + n > reglagesRelaisNavigateur.tamponsMax) return false;
        this.tampons += n;
        reserve += n;
        return true;
      });
      if (lu === "trop") {
        liberer();
        return refuser(res, 413, `request body over ${max} bytes towards an origin covered by a secret`, req);
      }
      if (lu === "occupe") {
        liberer();
        return refuser(res, 503, "too many request bodies held by the relay, retry", req);
      }
      corps = lu;
    }
    for (const e of substituts) {
      const sub = e.l.substitut ?? "";
      const dansUrl = chemin.includes(sub);
      const dansCorps = corps !== null && corps.includes(sub);
      if (!dansUrl && !dansCorps) continue;
      const raison = raisonDe(e, dansUrl);
      const id = raison === null ? await this.valeur(e) : null;
      if (raison !== null || id === null || corps === null) {
        refuserSubstitut(e, raison ?? "value unavailable");
        continue;
      }
      corps = remplacerOctets(
        corps,
        Buffer.from(sub, "utf8"),
        Buffer.from(valeurPourCorps(id.secret, String(req.headers["content-type"] ?? "")), "utf8"),
      );
      e.substitutions++;
    }
    const entetes: Record<string, string | string[]> = {};
    for (const [k, val] of Object.entries(req.headers as IncomingHttpHeaders))
      if (val !== undefined && !NON_RELAYES.has(k)) entetes[k] = val;
    entetes["host"] = new URL(origine).host;
    if (liees.length > 0) {
      // Whole response without an unknown coding: a range would only carry a piece of the value, out of reach of the purge.
      entetes["accept-encoding"] = "identity";
      delete entetes["range"];
      delete entetes["if-range"];
    }
    if (corps !== null) {
      delete entetes["transfer-encoding"];
      entetes["content-length"] = String(corps.length);
    }
    // Body relayed as a stream: a substitute that goes through is counted as refused (never replaced outside a kept body).
    const flux: NodeJS.ReadableStream =
      corps === null && substituts.length > 0 && !sansCorps
        ? req.pipe(
            new Detecteur(
              substituts
                .filter((e) => !chemin.includes(e.l.substitut ?? ""))
                .map((e) => ({
                  sub: Buffer.from(e.l.substitut ?? "", "utf8"),
                  vu: (): void => refuserSubstitut(e, raisonDe(e, false) ?? "request body not inspected"),
                })),
            ),
          )
        : req;
    const envoyer = (autorisation: string | null): Promise<IncomingMessage> =>
      new Promise((ok, ko) => {
        const t = { ...entetes, ...(autorisation ? { authorization: autorisation } : {}) };
        // Connection by the judged addresses (next try, bounded time), TLS on top; no agent (no reuse).
        const connecter = (_o: ClientRequestArgs, fini: (e: Error | null, s: Duplex) => void): undefined => {
          void connecterAdresses(v.adresses ?? [v.adresse], port).then(
            (tcp) =>
              fini(null, https ? connexionTls({ socket: tcp, ...this.optionsTls(hote, exactes) }) : tcp),
            (e: unknown) => (fini as (e: Error) => void)(e instanceof Error ? e : new Error(String(e))),
          );
          return undefined;
        };
        const options = {
          port,
          method: methode,
          path: chemin,
          headers: t,
          setHost: false,
          createConnection: connecter,
        };
        const r = https ? requeteHttps(options as OptionsHttps, ok) : requeteHttp(options, ok);
        r.on("error", ko);
        res.once("close", () => r.destroy());
        if (corps !== null) r.end(corps);
        else flux.pipe(r);
      });
    let r: IncomingMessage;
    try {
      r = await envoyer(auth ? await this.autorisationConnue(auth, methode, chemin) : null);
      if (r.statusCode === 401 && auth !== undefined && corps !== null) {
        const a = await this.repondreDefi(auth, r.rawHeaders, methode, chemin);
        if (a !== null) {
          r.resume();
          r = await envoyer(a);
        }
      }
    } catch (e) {
      this.journal(`upstream ${origine} unreachable: ${e instanceof Error ? e.message : String(e)}`);
      return refuser(res, 502, "upstream unreachable");
    }
    const formes = [...new Set(liees.flatMap((e) => e.formes))].sort((a, b) => b.length - a.length);
    const par = Buffer.from(
      liees.find((e) => e.l.substitut !== null && e.formes.length)?.l.substitut ?? MASQUE,
      "utf8",
    );
    const sortie: Record<string, string | string[]> = {};
    const purger = (t: string): string => {
      let x = t;
      for (const f of formes) x = x.split(f.toString("utf8")).join(par.toString("utf8"));
      return x;
    };
    const brut = r.rawHeaders;
    for (let i = 0; i + 1 < brut.length; i += 2) {
      const k = (brut[i] ?? "").toLowerCase();
      if (SAUT_PAR_SAUT.has(k)) continue;
      if (liees.length > 0 && (k === "content-length" || k === "content-encoding")) continue;
      const val = purger(brut[i + 1] ?? "");
      const deja = sortie[k];
      sortie[k] = deja === undefined ? val : ([] as string[]).concat(deja, val);
    }
    if (liees.length === 0) {
      res.writeHead(r.statusCode ?? 502, r.statusMessage, sortie);
      await pipeline(r, res).catch((e: unknown) => {
        traceStreamAbort("[browser-relay] response stream aborted", e);
        res.destroy();
      });
      return;
    }
    // One known coding is decoded then purged; any other (zstd, stacked codings "gzip, br") would go through without a purge: refused.
    const codage = String(r.headers["content-encoding"] ?? "")
      .toLowerCase()
      .trim();
    const etapes: NodeJS.ReadWriteStream[] = [];
    if (codage === "gzip" || codage === "x-gzip") etapes.push(createGunzip());
    else if (codage === "deflate") etapes.push(createInflate());
    else if (codage === "br") etapes.push(createBrotliDecompress());
    else if (codage !== "" && codage !== "identity") {
      r.resume();
      this.journal(`response of ${origine} refused: content encoding '${codage}' cannot be scrubbed`);
      return refuser(res, 502, `content encoding '${codage}' of an origin covered by a secret`);
    }
    res.writeHead(r.statusCode ?? 502, r.statusMessage, sortie);
    if (formes.length) etapes.push(new Purgeur(formes, par));
    await (pipeline as (...f: unknown[]) => Promise<void>)(r, ...etapes, res).catch((e: unknown) => {
      traceStreamAbort("[browser-relay] scrubbed response stream aborted", e);
      res.destroy();
    });
  }

  /** Authorization known in advance for an http-auth binding (Basic after a first challenge, Digest with the current nonce). */
  private async autorisationConnue(e: EtatLiaison, methode: string, uri: string): Promise<string | null> {
    if (!e.basic && e.digest === null) return null;
    const id = await this.valeur(e);
    if (id === null) return null;
    if (e.digest !== null) return reponseDigest(e.digest, id, methode, uri, ++e.nc);
    return "Basic " + Buffer.from(`${id.username}:${id.secret}`, "utf8").toString("base64");
  }

  /** Answer to a 401 challenge of the upstream (Basic or Digest), kept for the next requests; `null` without a usable challenge. */
  private async repondreDefi(
    e: EtatLiaison,
    brut: readonly string[],
    methode: string,
    uri: string,
  ): Promise<string | null> {
    const defis = defisAuth(brut);
    const digest = defis.find(
      (d) => d.schema === "digest" && /^(md5|sha-256)(-sess)?$/iu.test(d.params["algorithm"] ?? "MD5"),
    );
    const basic = defis.find((d) => d.schema === "basic");
    if (digest === undefined && basic === undefined) return null;
    const id = await this.valeur(e);
    if (id === null) return null;
    if (digest !== undefined) {
      const qop = (digest.params["qop"] ?? "").split(",").map((x) => x.trim().toLowerCase());
      e.digest = {
        realm: digest.params["realm"] ?? "",
        nonce: digest.params["nonce"] ?? "",
        opaque: digest.params["opaque"] ?? null,
        qop: qop.includes("auth") ? "auth" : null,
        algorithme: digest.params["algorithm"] ?? "MD5",
      };
      e.nc = 0;
      return reponseDigest(e.digest, id, methode, uri, ++e.nc);
    }
    e.basic = true;
    return "Basic " + Buffer.from(`${id.username}:${id.secret}`, "utf8").toString("base64");
  }

  /** WebSocket (upgrade): relayed as it is, without substitution nor purge (out of the scope of the secrets). */
  private async miseANiveau(
    req: IncomingMessage,
    client: Socket,
    tete: Buffer,
    origineInterceptee: string | null,
  ): Promise<void> {
    this.suivre(client);
    let u: URL;
    try {
      u = new URL(origineInterceptee === null ? (req.url ?? "") : `${origineInterceptee}${req.url ?? "/"}`);
    } catch (e) {
      if (!(e instanceof TypeError)) throw e;
      return void client.destroy();
    }
    if (origineInterceptee === null && !this.autorise(req)) return void client.destroy();
    const tls = u.protocol === "https:" || u.protocol === "wss:";
    const port = Number(u.port || (tls ? 443 : 80));
    const hote = hoteNormal(u.hostname);
    const v = await this.o.juger(hote, port);
    if (!v.ok) {
      this.journal(`refused websocket ${u.origin}: ${v.journal ?? v.motif}`);
      return void client.destroy();
    }
    if (client.destroyed) return void client.destroy();
    // Upstream in TLS as for a request: strict, unless every exact binding relaxes it.
    const { exactes } = await this.couvrant(tls ? "https" : "http", hote, port, v);
    if (client.destroyed) return;
    const lignes = [`${req.method ?? "GET"} ${u.pathname}${u.search} HTTP/1.1`];
    for (let i = 0; i + 1 < req.rawHeaders.length; i += 2)
      if (
        !/^proxy-/iu.test(req.rawHeaders[i] ?? "") &&
        (req.rawHeaders[i] ?? "").toLowerCase() !== ENTETE_LIAISON
      )
        lignes.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    let tcp: Socket;
    try {
      tcp = await connecterAdresses(v.adresses ?? [v.adresse], port);
    } catch (e) {
      warnNameOnly("[browser-relay] upstream connection failed, client closed", e);
      return void client.destroy();
    }
    if (client.destroyed) return void tcp.destroy();
    const amont = tls ? connexionTls({ socket: tcp, ...this.optionsTls(hote, exactes) }) : tcp;
    this.suivre(amont);
    const pret = (): void => {
      amont.write(lignes.join("\r\n") + "\r\n\r\n");
      if (tete.length) amont.write(tete);
      amont.pipe(client);
      client.pipe(amont);
    };
    if (tls) amont.once("secureConnect", pret);
    else pret();
    amont.on("error", () => client.destroy());
    client.on("close", () => amont.destroy());
  }
}
