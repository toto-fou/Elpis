// SPDX-License-Identifier: MIT
/** packages/mcp/src/serveurs.ts — serveurs MCP des comptes : bibliothèque partagée (admin, en base) et serveurs perso ; leurs secrets (jeton, en-têtes, variables) forment un secret du coffre par serveur, relu à chaque connexion, jamais renvoyé au navigateur ; reprise des anciens champs (Fernet, clair). */
import {
  ErreurLecturePy,
  ErreurPython,
  strPy,
  veritePy,
  ErreurCle,
  estDict,
  lire,
  nomTypePy,
  poserCle,
  reprPy,
  texteNet,
  warnThrottled,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { integerFromText, parseJsonPy } from "@elpis/config";
import type { Base, LectureFernet, Ligne } from "@elpis/db";
import { decryptStrict, EncryptionUnavailable, InvalidToken } from "@elpis/security";

import { coffreMcp, estVide, SecretMcpIndisponible, secretsVides, serveurDePortee } from "./coffre";
import type { ActeurMcp, ContexteSecretMcp, MotifSecretMcp, SecretsServeur } from "./coffre";
import { BUILTIN_SENTINEL } from "./manifeste";
import type { ConfigMcp } from "./manifeste";
import { texte } from "./outils";
import { gardeUrlBranchee, journalDe, marquerConfiance } from "./ports";
import { vaultSecretSchema } from "./vault-secret-schema";
import { readSharedRow } from "./shared-server-row-schema";
import type { SharedServerRow } from "./shared-server-row-schema";
import { entryKey, idSecretServeur, objectKey, readStoredServers, visibleOf } from "./stored-server-schema";
import type { StoredServer } from "./stored-server-schema";

export const SERVER_TYPES = ["sse", "stdio", "http"] as const;
export const AUTH_MODES = ["", "basic", "raw", "bearer", "header"] as const;
export const HTTP_TYPES = ["sse", "http"] as const;
export const DEFAULT_HEADER_NAME = "X-API-Key";

export const MAX_PAIRS = 20;
export const MAX_PAIR_NAME = 128;
export const MAX_PAIR_VALUE = 8192;

const NOM_ENTETE_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,128}$/;
const NOM_ENV_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

const ENTETES_RESERVES = new Set([
  "host",
  "content-length",
  "connection",
  "transfer-encoding",
  "upgrade",
  "keep-alive",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "expect",
]);

/** Variables que l'ancien lanceur stdio calculait lui-même. */
const ENV_RESERVES = new Set(["PYTHONPATH", "NODE_PATH", "APP_SANDBOX_DIR"]);

export interface Paire {
  name: string;
  value: string;
}

/** Nom d'en-tête ou de variable refusé (chemins qui peuvent répondre 400 : bibliothèque partagée). */
export class InvalidPair extends Error {
  override name = "InvalidPair";
}

/** Refus d'un serveur perso `stdio` à l'enregistrement, montré à l'utilisateur sans détail interne. */
export const STDIO_REFUSE =
  "Serveur MCP de type commande locale : non pris en charge. Utilisez une adresse HTTP (streamable) ou SSE.";

/** Un serveur perso `stdio` (commande lancée sur l'hôte) a été présenté à l'enregistrement : refusé à tous, administrateurs compris (400 côté routes). */
export class StdioRefused extends Error {
  override name = "StdioRefused";
}

/** URL d'un serveur perso vers une adresse interne, présentée par un compte non administrateur (403 côté routes). */
export class UrlNotAllowed extends Error {
  override name = "UrlNotAllowed";
}

function estHttp(type: unknown): boolean {
  return type === "sse" || type === "http";
}

/** `s[:n]` en points de code. */
function prefixe(s: string, n: number): string {
  let fin = 0;
  let compte = 0;
  for (const c of s) {
    if (compte === n) break;
    fin += c.length;
    compte++;
  }
  return s.slice(0, fin);
}

function nomPaireOk(name: string, kind: string): boolean {
  if (kind === "env") return NOM_ENV_RE.test(name) && !ENV_RESERVES.has(name);
  return NOM_ENTETE_RE.test(name) && !ENTETES_RESERVES.has(name.toLowerCase());
}

/** Un nom d'en-tête est-il utilisable comme créneau d'auth `header` ? */
export function headerNameOk(name: unknown): boolean {
  return nomPaireOk(texteNet(name), "headers");
}

/** `(raw or [])[:80]` : une liste est tranchée, un texte ne donne aucun dict, un dict lève KeyError (Python ≥ 3.12), le reste TypeError. */
function quatreVingtsPremiers(raw: unknown): unknown[] {
  if (!veritePy(raw)) return [];
  if (Array.isArray(raw)) return raw.slice(0, MAX_PAIRS * 4);
  if (typeof raw === "string") return [];
  if (estDict(raw)) throw new ErreurCle(`slice(None, ${MAX_PAIRS * 4}, None)`);
  throw new ErreurPython("TypeError", `'${nomTypePy(raw)}' object is not subscriptable`);
}

/** Liste client → paires propres ; `strict` lève `InvalidPair` sur un nom refusé ; doublons : la dernière valeur gagne, la première place reste. */
export function sanitizePairs(raw: unknown, kind: string, strict = false): Paire[] {
  const out: Paire[] = [];
  const vus = new Map<string, number>();
  for (const item of quatreVingtsPremiers(raw)) {
    if (!estDict(item)) continue;
    const name = prefixe(texteNet(lire(item, "name")), MAX_PAIR_NAME);
    if (!name) continue;
    if (!nomPaireOk(name, kind)) {
      if (strict) throw new InvalidPair(name);
      continue;
    }
    const value = prefixe(texte(lire(item, "value")), MAX_PAIR_VALUE).trim();
    const deja = vus.get(name);
    if (deja !== undefined) {
      const p = out[deja];
      if (p !== undefined) p.value = value;
      continue;
    }
    vus.set(name, out.length);
    out.push({ name, value });
    if (out.length >= MAX_PAIRS) break;
  }
  return out;
}

/** Fusion « vide = inchangé » par nom : une valeur vide reprend celle déjà stockée sous le même nom. */
export function mergePairs(oldPairs: unknown, newPairs: unknown, kind: string, strict = false): Paire[] {
  const stockees = new Map<string, unknown>();
  for (const p of Array.isArray(oldPairs) ? oldPairs : [])
    if (estDict(p) && veritePy(lire(p, "name"))) stockees.set(strPy(p["name"]), p["value"]);
  const out = sanitizePairs(newPairs, kind, strict);
  for (const p of out) if (!p.value) p.value = strPy(stockees.get(p.name) ?? "");
  return out;
}

/** Vue navigateur : le nom, jamais la valeur (`value` vide, `has_value`). */
export function pairsPublic(pairs: unknown): Dict[] {
  if (!Array.isArray(pairs)) return [];
  return pairs
    .filter((p) => estDict(p) && veritePy(lire(p, "name")))
    .map((p) => ({ name: (p as Dict)["name"], value: "", has_value: veritePy(lire(p, "value")) }));
}

/** Une paire reçue porte une valeur neuve (une valeur vide laisse l'ancienne). */
function pairesSaisies(raw: unknown): boolean {
  return Array.isArray(raw) && raw.some((p) => estDict(p) && texte(lire(p, "value")).trim() !== "");
}

const signales = new Set<string>();
const ignores = new Map<string, number>();
const RAPPEL_IGNORE_MS = 3_600_000;

/** Tests : oublie les noms de paires et les serveurs ignorés déjà signalés (`_SIGNALES.clear()`). */
export function oublierAvertissementsPaires(): void {
  signales.clear();
  ignores.clear();
}

/** Paires → dict pour le transport : valeur vide = créneau en attente ; nom refusé par la validation ignoré, signalé une fois par processus. */
function pairesEnDict(pairs: unknown, kind: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of Array.isArray(pairs) ? pairs : []) {
    if (!(estDict(p) && veritePy(lire(p, "name")) && veritePy(lire(p, "value")))) continue;
    const nom = strPy(p["name"]);
    if (!nomPaireOk(nom, kind)) {
      if (!signales.has(`${kind}\u0000${nom}`)) {
        signales.add(`${kind}\u0000${nom}`);
        journalDe("mcp").warn(
          `${kind} : nom enregistré refusé par la validation, paire ignorée : ${reprPy(nom)}`,
        );
      }
      continue;
    }
    poserCle(out, nom, p["value"]);
  }
  return out;
}

export const ID_PREFIX = "shared:";

export function publicId(rowId: number): string {
  return `${ID_PREFIX}${rowId}`;
}

/** `"shared:3"` → 3 ; toute autre forme → `null`. */
export function sharedId(publicValue: unknown): number | null {
  if (typeof publicValue !== "string" || !publicValue.startsWith(ID_PREFIX)) return null;
  return integerFromText(publicValue.slice(ID_PREFIX.length)) ?? null;
}

/** Secret nettoyé avant stockage ; en mode `bearer`, le jeton nu (« Bearer eyJ… » collé tel quel est retaillé). */
export function normalizeSecret(mode: unknown, secret: unknown): string {
  let s = texte(secret).trim();
  if (mode === "bearer" && s.slice(0, 7).toLowerCase() === "bearer ") s = s.slice(7).trim();
  return s;
}

// ── Secrets au coffre : valeur, lecture ──────────────────────────────────────

/** Valeur JSON d'un secret MCP, parties non vides seulement : `{"auth": …, "headers": [{name, value}], "env": […]}`. */
export function secretsEnJson(v: SecretsServeur): string {
  const o: Dict = {};
  if (v.auth) o["auth"] = v.auth;
  if (v.headers.length > 0) o["headers"] = v.headers.map((p) => ({ name: p.name, value: p.value }));
  if (v.env.length > 0) o["env"] = v.env.map((p) => ({ name: p.name, value: p.value }));
  return JSON.stringify(o);
}

/** Paires d'un chiffré d'avant le coffre (liste `{name, value}` ou objet `{nom: valeur}`) : noms vérifiés à la connexion seulement (`pairesEnDict`). */
function pairesBrutes(brut: unknown): Paire[] {
  const liste = estDict(brut) ? Object.entries(brut).map(([name, value]) => ({ name, value })) : brut;
  if (!Array.isArray(liste)) return [];
  return liste
    .filter((p) => estDict(p) && veritePy(lire(p, "name")))
    .map((p) => ({ name: texte(lire(p, "name")), value: texte(lire(p, "value")) }));
}

/** Valeur lue au coffre : un objet JSON (`auth`, `headers`, `env`) ; tout autre texte est le jeton d'authentification. Un objet qui n'est pas ce que `secretsEnJson` écrit est un secret illisible (jamais écrasé sans nouvelle saisie). */
export function secretsDeJson(t: string): SecretsServeur {
  let o: unknown;
  try {
    o = JSON.parse(t);
  } catch {
    o = null;
  }
  if (!estDict(o)) return { auth: t.trim(), headers: [], env: [] };
  const lu = vaultSecretSchema.safeParse(o);
  if (!lu.success) throw new SecretMcpIndisponible("undecryptable", "vault secret value unreadable");
  return lu.data;
}

/** Secrets tels que lus : valeur (vide sans secret) et motif d'une lecture impossible (rien n'est alors écrasé sans nouvelle saisie). */
export interface EtatSecrets {
  valeur: SecretsServeur;
  erreur: MotifSecretMcp | null;
}

export function etatSansSecret(): EtatSecrets {
  return { valeur: secretsVides(), erreur: null };
}

async function lireEtat(
  base: Base,
  proprietaire: number | null,
  secretId: unknown,
  serveur: string,
  contexte?: ContexteSecretMcp,
): Promise<EtatSecrets> {
  const id = idSecretServeur(secretId);
  if (id === null) return etatSansSecret();
  try {
    return { valeur: await coffreMcp().lire(base, proprietaire, id, serveur, contexte), erreur: null };
  } catch (e) {
    if (!(e instanceof SecretMcpIndisponible)) throw e;
    return { valeur: secretsVides(), erreur: e.motif };
  }
}

/** Vault secrets of a stored personal server of `proprietaire`; without a known account a recorded secret counts as missing. */
export async function secretsPerso(
  base: Base,
  proprietaire: number | null,
  e: StoredServer,
  contexte?: ContexteSecretMcp,
): Promise<EtatSecrets> {
  if (proprietaire === null)
    return idSecretServeur(e.secret_id) === null
      ? etatSansSecret()
      : { valeur: secretsVides(), erreur: "missing" };
  return lireEtat(base, proprietaire, e.secret_id, serveurDePortee(e.id), contexte);
}

/** Lecture tolérante d'une colonne (base pas encore migrée). */
function colonne(r: Ligne, cle: string, defaut: unknown = ""): unknown {
  const v = Object.hasOwn(r, cle) ? r[cle] : undefined;
  return v === null || v === undefined ? defaut : v;
}

/** Secrets d'un serveur de la bibliothèque partagée : secret d'instance, lu au coffre. */
export async function secretsPartage(
  base: Base,
  r: Ligne,
  contexte?: ContexteSecretMcp,
): Promise<EtatSecrets> {
  const row = readSharedRow(r);
  if (row === null) return { valeur: secretsVides(), erreur: "undecryptable" };
  return lireEtat(base, null, colonne(r, "secret_id", null), publicId(row.id), contexte);
}

const MOTIFS: Readonly<Record<MotifSecretMcp, string>> = {
  undecryptable: "illisible avec la clé actuelle du coffre",
  key_unavailable: "inaccessible (clé du coffre indisponible)",
  missing: "absent du coffre",
  refused: "refusé par sa politique (routines, sous-agents)",
  not_migrated: "resté hors du coffre à la migration",
};

/** Une partie des secrets n'est pas au coffre : drapeau de la migration (`secret_error`), ou ancien champ secret encore rempli (migration pas encore passée). */
export function drapeauSecret(src: unknown): MotifSecretMcp | null {
  if (!estDict(src)) return null;
  const d = texte(src["secret_error"]);
  if (d) return d === "not_migrated" ? "not_migrated" : "undecryptable";
  const reste = CLES_HERITEES.some((k) => k !== "key_scheme" && k !== "extra_scheme" && veritePy(src[k]));
  return reste ? "not_migrated" : null;
}

/** Serveur laissé de côté à la connexion faute de pouvoir lire son secret (jamais connecté avec une partie de ses secrets) : signalé une fois par heure et par motif, pas à chaque tour. */
export function signalerServeurIgnore(nom: unknown, motif: MotifSecretMcp): void {
  const libelle = reprPy(prefixe(strPy(nom ?? "?"), 80));
  const cle = `${motif}\u0000${libelle}`;
  const t = Date.now();
  const vu = ignores.get(cle);
  if (vu !== undefined && t - vu < RAPPEL_IGNORE_MS) return;
  if (ignores.size >= 1000) ignores.clear();
  ignores.set(cle, t);
  journalDe("mcp").warn(`serveur MCP ${libelle} ignoré : secret ${MOTIFS[motif]}`);
}

// ── Reprise des champs d'avant le coffre (Fernet, clair) ─────────────────────

export type PartieSecrete = "auth" | "headers" | "env";

/** Champs d'avant le coffre : chiffrés (Fernet, ou clair selon leur schéma), clair hérité (`authorization`, `basic_auth`, `headers`/`env` en objet), jeton saisi resté stocké. */
export const CLES_HERITEES: readonly string[] = [
  "auth_enc",
  "key_scheme",
  "headers_enc",
  "env_enc",
  "extra_scheme",
  "authorization",
  "basic_auth",
  "auth_secret",
  "headers",
  "env",
];

/** Champs laissés en place quand le chiffré d'une partie est illisible. */
const CLES_DES_PARTIES: Readonly<Record<PartieSecrete, readonly string[]>> = {
  auth: ["auth_enc", "key_scheme"],
  headers: ["headers_enc", "extra_scheme"],
  env: ["env_enc", "extra_scheme"],
};

export interface Heritage {
  /** Parties lisibles : Fernet déchiffré avec la clé actuelle, ou clair hérité. */
  valeur: SecretsServeur;
  /** Parties dont le chiffré est illisible (clé changée, donnée altérée, clé Fernet absente). */
  illisibles: PartieSecrete[];
  /** Un chiffré n'a pas pu être lu faute de clé Fernet (jamais créée) : à réessayer, pas illisible. */
  cleAbsente: boolean;
  /** Mode d'un ancien clair : `basic_auth` → basic, `authorization` → raw (bearer s'il l'était déjà). */
  mode: { auth_mode: string; auth_user: string } | null;
}

/** Lecture d'un jeton Fernet de la clé maître, sans jamais créer de clé. */
export type LecteurFernet = (jeton: string) => LectureFernet;

/** Lecture par défaut (connexion, enregistrement) : `decryptStrict`. */
function lireFernet(jeton: string): LectureFernet {
  try {
    return { clair: decryptStrict(jeton) };
  } catch (e) {
    if (e instanceof InvalidToken) return { erreur: "illisible" };
    if (e instanceof EncryptionUnavailable) return { erreur: "cle_absente" };
    throw e;
  }
}

/** Chiffré d'avant le coffre : texte, `null` s'il est illisible (jeton invalide, clé Fernet changée ou absente, notée dans `h`). */
function lireChiffre(enc: unknown, scheme: unknown, lire: LecteurFernet, h: Heritage): string | null {
  if (!veritePy(enc)) return "";
  if (scheme !== "fernet") return strPy(enc);
  const r = lire(strPy(enc));
  if ("clair" in r) return r.clair;
  if (r.erreur === "cle_absente") h.cleAbsente = true;
  return null;
}

/** Paires d'un chiffré d'avant le coffre ; illisible ou mal formé : `null`. */
function pairesChiffrees(
  enc: unknown,
  scheme: unknown,
  lire: LecteurFernet,
  h: Heritage,
  contexte: { nom: string; kind: string },
): Paire[] | null {
  const t = lireChiffre(enc, scheme, lire, h);
  if (t === null) return null;
  if (!t) return [];
  let data: unknown;
  try {
    data = parseJsonPy(t);
  } catch (e) {
    if (!(e instanceof SyntaxError || e instanceof ErreurLecturePy)) throw e;
    journalDe("MCP_SERVERS").warn(
      `legacy encrypted ${contexte.kind} of server '${contexte.nom}' is not valid JSON: ${e.name}`,
    );
    return null;
  }
  return Array.isArray(data) ? pairesBrutes(data) : null;
}

function pairesEnClair(brut: unknown, kind: string): Paire[] {
  if (!estDict(brut)) return [];
  return sanitizePairs(
    Object.entries(brut).map(([name, value]) => ({ name, value })),
    kind,
  );
}

/** Secrets d'avant le coffre d'une entrée perso ou d'une ligne partagée, lus comme à la connexion : chiffré d'abord, sinon clair hérité ; chiffré illisible (ou sans clé Fernet) : partie signalée. */
export function secretsHerites(src: Dict, lire: LecteurFernet = lireFernet): Heritage {
  const h: Heritage = { valeur: secretsVides(), illisibles: [], cleAbsente: false, mode: null };
  if (veritePy(src["auth_enc"])) {
    const t = lireChiffre(
      src["auth_enc"],
      veritePy(src["key_scheme"]) ? src["key_scheme"] : "plain",
      lire,
      h,
    );
    if (t === null) h.illisibles.push("auth");
    else h.valeur.auth = t;
  } else {
    const b = src["basic_auth"];
    const u = estDict(b) ? texteNet(b["username"]) : "";
    const p = estDict(b) ? texteNet(veritePy(b["password"]) ? b["password"] : b["token"]) : "";
    const a = typeof src["authorization"] === "string" ? src["authorization"].trim() : "";
    if (u && p) {
      h.valeur.auth = p;
      h.mode = { auth_mode: "basic", auth_user: prefixe(u, 200) };
    } else if (a) {
      const bearer = src["auth_mode"] === "bearer" && a.slice(0, 7).toLowerCase() === "bearer ";
      h.valeur.auth = bearer ? a.slice(7).trim() : a;
      h.mode = { auth_mode: bearer ? "bearer" : "raw", auth_user: "" };
    }
  }
  const scheme = veritePy(src["extra_scheme"]) ? src["extra_scheme"] : "plain";
  for (const kind of ["headers", "env"] as const) {
    const lues = pairesChiffrees(src[`${kind}_enc`], scheme, lire, h, {
      nom: typeof src["name"] === "string" ? src["name"] : "?",
      kind,
    });
    if (lues === null) h.illisibles.push(kind);
    h.valeur[kind] = lues !== null && lues.length > 0 ? lues : pairesEnClair(src[kind], kind);
  }
  return h;
}

export interface RepriseHeritee extends Heritage {
  /** Type tel que la fusion l'enregistre (`sse` s'il manque ou est inconnu), comme la connexion le lisait. */
  type: string;
  /** Valeur utile non vide, à garder au coffre. */
  aReprendre: boolean;
  /** Un champ hérité porte une valeur (chiffrée ou claire) : la ligne ou l'entrée est à réécrire. */
  aVider: boolean;
  /** Champs hérités présents ; `gardees` : ceux des chiffrés illisibles utiles, laissés en place. */
  cles: string[];
  gardees: string[];
}

/** Reprise au coffre d'une entrée perso ou d'une ligne partagée : parties utiles à son type et à son mode (les autres n'étaient jamais envoyées) ; `null` sans champ hérité. */
export function repriseHeritee(src: Dict, lire: LecteurFernet = lireFernet): RepriseHeritee | null {
  const cles = CLES_HERITEES.filter((k) => Object.hasOwn(src, k));
  if (cles.length === 0) return null;
  const h = secretsHerites(src, lire);
  const brut = texte(veritePy(src["type"]) ? src["type"] : "sse")
    .trim()
    .toLowerCase();
  const type = (SERVER_TYPES as readonly string[]).includes(brut) ? brut : "sse";
  const http = estHttp(type);
  const mode = http ? h.mode : null;
  const avecAuth = http && (mode?.auth_mode ?? texte(src["auth_mode"]).trim()) !== "";
  const utile = (p: PartieSecrete): boolean =>
    p === "auth" ? avecAuth : p === "headers" ? http : type === "stdio";
  const valeur: SecretsServeur = {
    auth: avecAuth ? h.valeur.auth : "",
    headers: http ? h.valeur.headers : [],
    env: type === "stdio" ? h.valeur.env : [],
  };
  const illisibles = h.illisibles.filter(utile);
  return {
    type,
    valeur,
    illisibles,
    cleAbsente: h.cleAbsente && illisibles.length > 0,
    mode,
    aReprendre: !estVide(valeur),
    aVider: cles.some((k) => k !== "key_scheme" && k !== "extra_scheme" && veritePy(src[k])),
    cles,
    gardees: illisibles.flatMap((p) => CLES_DES_PARTIES[p]),
  };
}

/** Drapeau d'une reprise aux chiffrés gardés : `not_migrated` faute de clé Fernet (réessayé), `undecryptable` sinon ; rien de gardé : aucun. */
export function drapeauReprise(r: RepriseHeritee): "not_migrated" | "undecryptable" | "" {
  if (r.illisibles.length === 0) return "";
  return r.cleAbsente ? "not_migrated" : "undecryptable";
}

/** Entrée perso telle que la migration la laisse : type et mode repris, champs hérités retirés sauf les chiffrés illisibles (signalés, sinon le drapeau d'avant est levé), `secret_id` posé. */
export function entreeReprise(srv: Dict, r: RepriseHeritee, secretId: number | null): void {
  if (srv["type"] !== r.type) poserCle(srv, "type", r.type);
  if (r.mode !== null) for (const [k, v] of Object.entries(r.mode)) poserCle(srv, k, v);
  for (const k of r.cles) if (!r.gardees.includes(k)) delete srv[k];
  if (secretId !== null) poserCle(srv, "secret_id", secretId);
  const drapeau = drapeauReprise(r);
  if (drapeau) poserCle(srv, "secret_error", drapeau);
  else delete srv["secret_error"];
}

// ── Fusion « vide = inchangé » ───────────────────────────────────────────────

interface Saisie {
  /** Type et mode effectifs après l'enregistrement. */
  type: string;
  mode: string;
  /** Jeton saisi ; vide : inchangé. */
  secret: string;
  /** Paires reçues ; `undefined` : inchangées. */
  headers: unknown;
  env: unknown;
}

interface Fusion {
  valeur: SecretsServeur | null;
  changee: boolean;
  illisibles: PartieSecrete[];
  /** Utilisateur d'un ancien `basic_auth` dont le mot de passe est repris. */
  utilisateur: string | null;
}

/** `a` complété partie par partie de `b` (jeton, en-têtes, variables). */
export function completer(a: SecretsServeur, b: SecretsServeur | undefined): SecretsServeur {
  if (b === undefined) return a;
  return {
    auth: a.auth || b.auth,
    headers: a.headers.length > 0 ? a.headers : b.headers,
    env: a.env.length > 0 ? a.env : b.env,
  };
}

/** Nouvelle valeur : jeton et paires saisis sur l'ancienne (coffre, sinon champs hérités lisibles, gardés tels quels sans nouvelle valeur), parties inutiles au type ou au mode retirées ; secret du coffre illisible ou retiré et rien de saisi : gardé tel quel (`null`). */
function fusionnerSecrets(s: Saisie, etat: EtatSecrets, herite: Heritage | null): Fusion {
  const http = estHttp(s.type);
  const stdio = s.type === "stdio";
  const secret = s.mode ? normalizeSecret(s.mode, s.secret) : "";
  const saisies: Readonly<Record<PartieSecrete, boolean>> = {
    auth: secret !== "",
    headers: pairesSaisies(s.headers),
    env: pairesSaisies(s.env),
  };
  const illisibles = (herite?.illisibles ?? []).filter(
    (p) => !saisies[p] && (p === "auth" ? s.mode !== "" : p === "headers" ? http : stdio),
  );
  if (!saisies.auth && !saisies.headers && !saisies.env && etat.erreur !== null)
    return { valeur: null, changee: false, illisibles, utilisateur: null };
  const avant = completer(etat.valeur, herite?.valeur);
  const paires = (kind: "headers" | "env", recues: unknown): Paire[] => {
    if (recues === undefined) return avant[kind];
    const fusion = mergePairs(avant[kind], recues, kind);
    const heritees = etat.valeur[kind].length === 0 ? (herite?.valeur[kind] ?? []) : [];
    if (heritees.length === 0 || saisies[kind]) return fusion;
    const noms = new Set(fusion.map((p) => p.name));
    return [...fusion, ...heritees.filter((p) => !noms.has(p.name))].slice(0, MAX_PAIRS);
  };
  const valeur: SecretsServeur = {
    auth: !s.mode ? "" : secret || avant.auth,
    headers: http ? paires("headers", s.headers) : [],
    env: stdio ? paires("env", s.env) : [],
  };
  const heriteLisible = herite !== null && !estVide(herite.valeur);
  const authHeritee = valeur.auth !== "" && !secret && !etat.valeur.auth;
  return {
    valeur,
    changee: etat.erreur !== null || heriteLisible || secretsEnJson(valeur) !== secretsEnJson(etat.valeur),
    illisibles,
    utilisateur: authHeritee && herite?.mode?.auth_mode === "basic" ? herite.mode.auth_user : null,
  };
}

/** Chiffrés illisibles encore utiles : laissés en place dans `cible`, signalés (`secret_error`). */
function garderIllisibles(cible: Dict, ancien: Dict, illisibles: readonly PartieSecrete[]): void {
  if (illisibles.length === 0) return;
  for (const k of illisibles.flatMap((p) => CLES_DES_PARTIES[p]))
    if (Object.hasOwn(ancien, k)) poserCle(cible, k, ancien[k]);
  poserCle(cible, "secret_error", "undecryptable");
}

// ── Bibliothèque partagée : lectures ─────────────────────────────────────────

const COLONNES_COMPTE = ["id", "name", "type", "enabled"] as const;
const COLONNES_ADMIN = [
  ...COLONNES_COMPTE,
  "url",
  "command",
  "auth_mode",
  "auth_user",
  "created_at",
  "updated_at",
] as const;

/** Secrets montrés (noms seulement) : ceux du coffre, complétés des anciens champs lisibles encore en place, que le prochain enregistrement reprend. */
function secretsMontres(r: RepriseHeritee | null, etat: EtatSecrets): SecretsServeur {
  return r === null ? etat.valeur : completer(etat.valeur, r.valeur);
}

/** Vue sans secret ; un compte ordinaire n'a que de quoi reconnaître le serveur (`has_auth` : un secret est enregistré, sans le déchiffrer ; drapeau de la migration) ; l'admin : `has_auth`, `has_value` lisibles avec la clé actuelle (`etat`). */
function vuePublique(row: SharedServerRow, admin: boolean, etat: EtatSecrets | null): Dict {
  const r = row.raw;
  const d: Dict = {};
  for (const k of admin ? COLONNES_ADMIN : COLONNES_COMPTE) poserCle(d, k, r[k]);
  d["id"] = publicId(row.id);
  d["enabled"] = row.enabled;
  d["shared"] = true;
  if (!admin || etat === null) {
    d["has_auth"] = idSecretServeur(colonne(r, "secret_id", null)) !== null || row.auth_enc !== "";
    const drapeau = drapeauSecret(r);
    if (drapeau !== null) d["secret_error"] = drapeau;
    return d;
  }
  const vus = secretsMontres(repriseHeritee(r), etat);
  d["has_auth"] = veritePy(vus.auth);
  d["headers"] = pairsPublic(vus.headers);
  d["env"] = pairsPublic(vus.env);
  const erreur = etat.erreur ?? drapeauSecret(r);
  if (erreur !== null) d["secret_error"] = erreur;
  return d;
}

/** Bibliothèque publiée, vue sans secret ; un compte ordinaire ne voit que les entrées actives. */
export async function listShared(
  base: Base,
  options: { admin?: boolean; includeDisabled?: boolean | null } = {},
): Promise<Dict[]> {
  const admin = options.admin ?? false;
  const inclure = options.includeDisabled ?? admin;
  let sql = "SELECT * FROM mcp_shared_servers";
  if (!inclure) sql += " WHERE enabled=1";
  sql += " ORDER BY name ASC, id ASC";
  const out: Dict[] = [];
  for (const r of await base.all(sql)) {
    const row = readSharedRow(r);
    if (row !== null) out.push(vuePublique(row, admin, admin ? await secretsPartage(base, r) : null));
  }
  return out;
}

export async function getShared(
  base: Base,
  serverId: number,
  options: { admin?: boolean } = {},
): Promise<Dict | null> {
  const r = await base.get("SELECT * FROM mcp_shared_servers WHERE id=?", [serverId]);
  const row = r ? readSharedRow(r) : null;
  if (!r || row === null) return null;
  const admin = options.admin ?? false;
  return vuePublique(row, admin, admin ? await secretsPartage(base, r) : null);
}

// ── Bibliothèque partagée : écritures (admin) ────────────────────────────────

export interface ChampsPartage {
  name?: string | null;
  type?: string | null;
  url?: string | null;
  command?: string | null;
  auth_mode?: string | null;
  auth_user?: string | null;
  auth_secret?: string | null;
  enabled?: boolean | null;
  headers?: unknown;
  env?: unknown;
}

/** Publication : la ligne, puis son secret d'instance au coffre (`mcp-shared-<n>`), dans une même transaction. */
export async function createShared(base: Base, f: ChampsPartage, acteur: ActeurMcp): Promise<number> {
  const type = f.type ?? "sse";
  const mode = f.auth_mode || "";
  const valeur: SecretsServeur = {
    auth: mode ? normalizeSecret(mode, f.auth_secret ?? "") : "",
    headers: estHttp(type) ? sanitizePairs(f.headers, "headers") : [],
    env: type === "stdio" ? sanitizePairs(f.env, "env") : [],
  };
  const maintenant = Date.now() / 1000;
  return base.ecriture(async (x) => {
    const id = await x.insertId(
      "INSERT INTO mcp_shared_servers(name, type, url, command, auth_mode, " +
        "auth_user, auth_enc, key_scheme, headers_enc, env_enc, extra_scheme, " +
        "enabled, created_at, updated_at) " +
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [
        f.name ?? "",
        type,
        f.url || "",
        f.command || "",
        mode,
        f.auth_user || "",
        "",
        "plain",
        "",
        "",
        "plain",
        (f.enabled ?? true) ? 1 : 0,
        maintenant,
        maintenant,
      ],
    );
    if (!estVide(valeur)) {
      const sid = await coffreMcp().ecrire(base, null, publicId(id), valeur, null, acteur);
      await x.run("UPDATE mcp_shared_servers SET secret_id=? WHERE id=?", [sid, id]);
    }
    return id;
  });
}

/** Ligne brute (`secret_id`, champs hérités) : côté serveur seulement (bouton « Tester », fusion « vide = inchangé »). */
export async function rawShared(base: Base, serverId: number): Promise<Dict | null> {
  const r = await base.get("SELECT * FROM mcp_shared_servers WHERE id=?", [serverId]);
  return r ? { ...r } : null;
}

/** Mise à jour partielle : champ absent inchangé, secret vide inchangé, `auth_mode=""` retire le jeton ; secret illisible gardé tel quel sans nouvelle saisie. */
export async function updateShared(
  base: Base,
  rid: number,
  f: ChampsPartage,
  acteur: ActeurMcp,
): Promise<boolean> {
  return base.ecriture(async (x) => {
    const r = await x.get("SELECT * FROM mcp_shared_servers WHERE id=?", [rid]);
    if (!r) return false;
    const sets: string[] = [];
    const vals: (string | number | null)[] = [];
    const poserCol = (col: string, v: string | number | null): void => {
      sets.push(`${col}=?`);
      vals.push(v);
    };
    for (const k of ["name", "type", "url", "command", "auth_user"] as const) {
      const v = f[k];
      if (v !== null && v !== undefined) poserCol(k, v);
    }
    if (f.enabled !== null && f.enabled !== undefined) poserCol("enabled", f.enabled ? 1 : 0);
    if (f.auth_mode !== null && f.auth_mode !== undefined) poserCol("auth_mode", f.auth_mode);
    const type = f.type ?? (texte(r["type"]) || "sse");
    const fusion = fusionnerSecrets(
      {
        type,
        mode: f.auth_mode ?? texte(r["auth_mode"]),
        secret: texte(f.auth_secret),
        headers: f.headers ?? undefined,
        env: f.env ?? undefined,
      },
      await secretsPartage(base, r),
      secretsHerites(r),
    );
    if (fusion.valeur !== null) {
      const serveur = publicId(rid);
      let sid = idSecretServeur(r["secret_id"]);
      if (estVide(fusion.valeur)) {
        if (sid !== null) await coffreMcp().supprimer(base, null, sid, serveur, acteur);
        sid = null;
      } else if (fusion.changee || sid === null)
        sid = await coffreMcp().ecrire(base, null, serveur, fusion.valeur, sid, acteur);
      const gardees = new Set(fusion.illisibles.flatMap((p) => CLES_DES_PARTIES[p]));
      for (const [col, vide] of [
        ["auth_enc", ""],
        ["key_scheme", "plain"],
        ["headers_enc", ""],
        ["env_enc", ""],
        ["extra_scheme", "plain"],
      ] as const)
        if (!gardees.has(col)) poserCol(col, vide);
      poserCol("secret_id", sid);
      poserCol("secret_error", fusion.illisibles.length > 0 ? "undecryptable" : "");
    }
    if (sets.length === 0) return false;
    poserCol("updated_at", Date.now() / 1000);
    const res = await x.run(`UPDATE mcp_shared_servers SET ${sets.join(", ")} WHERE id=?`, [...vals, rid]);
    return res.changes > 0;
  });
}

/** Retrait : la ligne et son secret d'instance, dans une même transaction. */
export async function deleteShared(base: Base, rid: number, acteur: ActeurMcp): Promise<boolean> {
  return base.ecriture(async (x) => {
    const r = await x.get("SELECT secret_id FROM mcp_shared_servers WHERE id=?", [rid]);
    if (!r) return false;
    await x.run("DELETE FROM mcp_shared_servers WHERE id=?", [rid]);
    const sid = idSecretServeur(r["secret_id"]);
    if (sid !== null) await coffreMcp().supprimer(base, null, sid, publicId(rid), acteur);
    return true;
  });
}

// ── Résolution côté serveur (secret inclus : jamais sérialisée vers HTTP) ────

/** Pose le créneau d'auth principal ; le mode prime sur un en-tête homonyme de la liste. */
function appliquerModeAuth(cfg: ConfigMcp, mode: unknown, user: unknown, secret: string): void {
  const m = texte(mode);
  const u = texte(user);
  if (!secret) return;
  if (m === "basic" && u) cfg.basic_auth = { username: u, token: secret };
  else if (m === "bearer") cfg.authorization = `Bearer ${secret}`;
  else if (m === "raw") cfg.authorization = secret;
  else if (m === "header") {
    const nom = u.trim() || DEFAULT_HEADER_NAME;
    if (headerNameOk(nom)) {
      const h: Record<string, string> = { ...cfg.headers };
      poserCle(h, nom, secret);
      cfg.headers = h;
    }
  }
}

/** Ligne → config MCP de confiance, secrets lus au coffre, paires revérifiées. */
export function ligneEnConfig(r: SharedServerRow, secrets: SecretsServeur = secretsVides()): ConfigMcp {
  const cfg: ConfigMcp = marquerConfiance({
    id: publicId(r.id),
    name: r.name,
    type: r.type,
    url: r.url,
    command: r.command,
  });
  if (!estHttp(r.type)) {
    const env = pairesEnDict(secrets.env, "env");
    if (Object.keys(env).length > 0) cfg.env = env;
    return cfg;
  }
  const headers = pairesEnDict(secrets.headers, "headers");
  if (Object.keys(headers).length > 0) cfg.headers = headers;
  appliquerModeAuth(cfg, r.auth_mode, r.auth_user, normalizeSecret(r.auth_mode, secrets.auth));
  return cfg;
}

/** Ligne → config, secret lu au coffre ; illisible, retiré ou refusé : `null` (serveur ignoré, signalé). */
async function ligneResolue(
  base: Base,
  brut: Ligne,
  contexte?: ContexteSecretMcp,
): Promise<ConfigMcp | null> {
  const r = readSharedRow(brut);
  if (r === null) return null;
  const etat = await secretsPartage(base, brut, contexte);
  const motif = etat.erreur ?? drapeauSecret(brut);
  if (motif === null) return ligneEnConfig(r, etat.valeur);
  signalerServeurIgnore(r.name, motif);
  return null;
}

/** Config prête pour le client MCP, en-tête d'auth compris ; `null` si l'entrée est inconnue, désactivée, ou son secret illisible. */
export async function resolveConfig(
  base: Base,
  serverId: number,
  contexte?: ContexteSecretMcp,
): Promise<ConfigMcp | null> {
  const r = await base.get("SELECT * FROM mcp_shared_servers WHERE id=? AND enabled=1", [serverId]);
  return r ? ligneResolue(base, r, contexte) : null;
}

/** `resolveConfig` sur des ids publics, ordre préservé, inconnus, désactivés et illisibles jetés, une seule requête. */
export async function resolveMany(
  base: Base,
  publicIds: unknown,
  contexte?: ContexteSecretMcp,
): Promise<ConfigMcp[]> {
  const rids: number[] = [];
  for (const pid of Array.isArray(publicIds) ? publicIds : []) {
    const rid = sharedId(pid);
    if (rid !== null && !rids.includes(rid)) rids.push(rid);
  }
  if (rids.length === 0) return [];
  const marques = rids.map(() => "?").join(",");
  const lignes = await base.all(
    `SELECT * FROM mcp_shared_servers WHERE enabled=1 AND id IN (${marques})`,
    rids,
  );
  const parId = new Map<number, Ligne>();
  for (const r of lignes) {
    const row = readSharedRow(r);
    if (row !== null) parId.set(row.id, r);
  }
  const out: ConfigMcp[] = [];
  for (const rid of rids) {
    const r = parId.get(rid);
    const cfg = r ? await ligneResolue(base, r, contexte) : null;
    if (cfg !== null) out.push(cfg);
  }
  return out;
}

// ── Serveurs perso (settings.mcp_servers) ────────────────────────────────────

const CLES_CLIENT_PERSO = [
  "id",
  "name",
  "type",
  "url",
  "command",
  "visible",
  "auth_mode",
  "auth_user",
] as const;
/** Jamais dans la vue navigateur : champs hérités, référence au coffre, paires (rendues à part, sans valeur). */
const CLES_PRIVEES_PERSO = new Set([...CLES_HERITEES, "has_auth", "secret_id", "secret_error"]);

/** Vue navigateur d'un serveur perso : sans secret ni champ hérité ; `has_auth`, `has_value` lisibles avec la clé actuelle (coffre, et anciens champs encore en place, mode implicite compris) ; `secret_error` quand un secret ne peut pas être lu. */
export function personalPublic(e: StoredServer, etat: EtatSecrets = etatSansSecret()): Dict {
  const srv = e.raw;
  const out: Dict = {};
  for (const [k, v] of Object.entries(srv)) if (!CLES_PRIVEES_PERSO.has(k)) poserCle(out, k, v);
  const visible = visibleOf(srv);
  if (visible !== undefined && Object.hasOwn(out, "visible")) out["visible"] = visible;
  const r = repriseHeritee(srv);
  if (r?.mode) for (const [k, v] of Object.entries(r.mode)) poserCle(out, k, v);
  const vus = secretsMontres(r, etat);
  out["has_auth"] = veritePy(vus.auth);
  poserCle(out, "headers", pairsPublic(vus.headers));
  poserCle(out, "env", pairsPublic(vus.env));
  const erreur = etat.erreur ?? drapeauSecret(srv);
  if (erreur !== null) poserCle(out, "secret_error", erreur);
  return out;
}

const verdicts = new Map<string, [number, string | null]>();

/** Motif de refus de l'URL d'un serveur perso d'un non-admin (garde SSRF stricte), mémorisé 60 s ; garde absente = refus. */
export async function personalUrlBlockReason(u: string): Promise<string | null> {
  const maintenant = performance.now() / 1000;
  const vu = verdicts.get(u);
  if (vu !== undefined && maintenant - vu[0] < 60) return vu[1];
  const garde = gardeUrlBranchee();
  if (garde === null) return "garde SSRF non branchée";
  let why: string | null;
  try {
    why = await garde(u, ["http", "https"]);
  } catch (e) {
    warnThrottled(
      "[mcp] a personal server address could not be read, the entry is refused",
      new Error(e instanceof Error ? e.name : "unreadable"),
    );
    why = "adresse illisible";
  }
  if (verdicts.size > 512) verdicts.clear();
  verdicts.set(u, [maintenant, why]);
  return why;
}

/** Tests : oublie les verdicts mémorisés de la garde d'URL. */
export function oublierVerdictsUrl(): void {
  verdicts.clear();
}

/** Asks the URL guard in advance (verdicts kept 60 s) for the HTTP addresses of the received body (a request body) that are new or changed against the stored entries: the merge, done afterwards in the write transaction, resolves no name. */
export async function prechaufferGardeUrl(
  recus: unknown,
  enregistrees: readonly StoredServer[],
): Promise<void> {
  const connues = new Map<string, string>();
  for (const e of enregistrees) {
    const key = entryKey(e);
    if (key !== null) connues.set(key, e.url ?? "");
  }
  for (const srv of Array.isArray(recus) ? recus : []) {
    if (!estDict(srv)) continue;
    const type = texte(veritePy(srv["type"]) ? srv["type"] : "sse")
      .trim()
      .toLowerCase();
    const url = prefixe(texte(srv["url"]), 2000);
    if (estHttp(type) && connues.get(strPy(srv["id"] ?? null)) !== url) await personalUrlBlockReason(url);
  }
}

/** Stored entry → MCP config, secrets read from the vault by the caller; `confiance` (an administrator's entry): marked trusted, internal addresses allowed; without it, `stdio` and an internal URL give `{}`. */
export async function personalToConfig(
  e: StoredServer,
  options: { confiance?: boolean; secrets?: SecretsServeur | null },
): Promise<ConfigMcp> {
  const confiance = options.confiance ?? false;
  if ((e.type ?? "").toLowerCase() === "stdio" && !confiance) return {};
  if (estHttp(e.type) && !confiance && (await personalUrlBlockReason(e.url ?? "")) !== null) return {};
  const cfg: ConfigMcp = confiance ? marquerConfiance({}) : {};
  if (e.id !== undefined) cfg.id = e.id;
  if (e.name !== undefined) cfg.name = e.name;
  if (e.type !== undefined) cfg.type = e.type;
  if (e.url !== undefined) cfg.url = e.url;
  if (e.command !== undefined) cfg.command = e.command;
  if (e.auth_mode !== undefined) cfg.auth_mode = e.auth_mode;
  if (e.auth_user !== undefined) cfg.auth_user = e.auth_user;
  const secrets = options.secrets ?? secretsVides();
  if (e.type === "stdio") {
    const envMap = pairesEnDict(secrets.env, "env");
    if (Object.keys(envMap).length > 0) cfg.env = envMap;
  } else if (estHttp(e.type)) {
    const enTetes = pairesEnDict(secrets.headers, "headers");
    if (Object.keys(enTetes).length > 0) cfg.headers = enTetes;
    appliquerModeAuth(cfg, e.auth_mode, e.auth_user, normalizeSecret(e.auth_mode, secrets.auth));
  }
  return cfg;
}

/** Une entrée fusionnée : à enregistrer sans valeur secrète, et sa nouvelle valeur pour le coffre. */
export interface FusionPerso {
  /** `secret_id` de l'ancienne entrée repris tel quel ; `appliquerSecretsPerso` le confirme, le remplace ou le retire. */
  entree: Dict;
  /** `null` : secret illisible gardé tel quel (rien de saisi). */
  valeur: SecretsServeur | null;
  /** Valeur à écrire au coffre (ou à retirer si elle est vide). */
  changee: boolean;
  /** The stored entry is kept byte for byte (a received placeholder of an entry that does not read): nothing of it is merged or written to the vault. */
  asStored?: boolean;
}

/** Fusionne la liste perso reçue avec celle en base : un secret n'est jamais pris des octets du client sans saisie (« vide = inchangé ») ; `secrets` : anciennes valeurs lues au coffre, par id ; un stdio déjà enregistré (même commande) est gardé tel quel, hors `visible`, tout autre est refusé. */
export async function mergePersonalMcp(
  stored: readonly StoredServer[],
  received: unknown,
  options: {
    confiance?: boolean;
    secrets?: ReadonlyMap<string, EtatSecrets>;
    /** Stored entries that do not read (`splitStoredServers`): a received placeholder with the id of one of them keeps it as stored; any other received entry with that id is a new entry. */
    unreadable?: readonly Record<string, unknown>[];
  } = {},
): Promise<FusionPerso[]> {
  const confiance = options.confiance ?? false;
  const unreadableByKey = new Map<string, Record<string, unknown>>();
  const unreadableList = options.unreadable ?? [];
  for (const u of unreadableList) {
    const key = objectKey(u);
    if (key !== null) unreadableByKey.set(key, u);
  }
  const kept = new Set<Record<string, unknown>>();
  const anciens = new Map<string, StoredServer>();
  const stdioSansId = new Map<string, StoredServer>();
  for (const s of stored) {
    const key = entryKey(s);
    if (key !== null) anciens.set(key, s);
    else if ((s.type ?? "").trim().toLowerCase() === "stdio")
      stdioSansId.set(`${s.name ?? ""}\u0000${s.command ?? ""}`, s);
  }
  const out: FusionPerso[] = [];
  for (const srv of Array.isArray(received) ? received : []) {
    if (!estDict(srv)) continue;
    if (srv["unreadable"] === true) {
      // A placeholder is never an entry, whatever other keys it carries: it designates a stored entry that does not read, by its id or, without a usable id, by its position among those entries.
      const key = objectKey(srv);
      const position = srv["position"];
      const designated =
        key !== null
          ? unreadableByKey.get(key)
          : typeof position === "number" && Number.isInteger(position)
            ? unreadableList[position]
            : undefined;
      if (
        designated !== undefined &&
        !kept.has(designated) &&
        (key !== null || objectKey(designated) === null)
      ) {
        kept.add(designated);
        out.push({ entree: { ...designated }, valeur: null, changee: false, asStored: true });
      }
      continue;
    }
    const entry: Dict = {};
    for (const k of CLES_CLIENT_PERSO) if (Object.hasOwn(srv, k)) poserCle(entry, k, srv[k]);
    const stype = texte(veritePy(entry["type"]) ? entry["type"] : "sse")
      .trim()
      .toLowerCase();
    poserCle(entry, "type", (SERVER_TYPES as readonly string[]).includes(stype) ? stype : "sse");
    const idClient = strPy(srv["id"] ?? null);
    if (entry["type"] === "stdio") {
      const prec = veritePy(srv["id"])
        ? anciens.get(idClient)
        : stdioSansId.get(`${texte(srv["name"])}\u0000${texte(srv["command"])}`);
      if (
        prec === undefined ||
        (prec.type ?? "").trim().toLowerCase() !== "stdio" ||
        (prec.command ?? "") !== texte(entry["command"])
      )
        throw new StdioRefused(STDIO_REFUSE);
      out.push({
        entree: { ...prec.raw, ...(typeof srv["visible"] === "boolean" ? { visible: srv["visible"] } : {}) },
        valeur: null,
        changee: false,
      });
      continue;
    }
    if (estHttp(entry["type"]) && !confiance) {
      const prec = anciens.get(idClient);
      const url = prefixe(texte(entry["url"]), 2000);
      if (prec === undefined || (prec.url ?? "") !== url) {
        const why = await personalUrlBlockReason(url);
        if (why)
          throw new UrlNotAllowed(
            `Adresse de serveur MCP refusée (${why}) : les adresses ` +
              "internes (machine locale, réseau privé) sont réservées " +
              "aux serveurs publiés par un administrateur.",
          );
      }
    }
    const mode = texte(entry["auth_mode"]).trim().toLowerCase();
    poserCle(entry, "auth_mode", (AUTH_MODES as readonly string[]).includes(mode) ? mode : "");
    poserCle(entry, "name", prefixe(texte(entry["name"]), 120));
    for (const k of ["url", "command"])
      if (Object.hasOwn(entry, k)) poserCle(entry, k, prefixe(texte(entry[k]), 2000));
    poserCle(entry, "auth_user", prefixe(texte(entry["auth_user"]), 200));
    if (entry["auth_mode"] === "header") {
      const nom = (entry["auth_user"] as string).trim() || DEFAULT_HEADER_NAME;
      if (headerNameOk(nom)) poserCle(entry, "auth_user", nom);
      else poserCle(entry, "auth_mode", "");
    }
    if (!entry["auth_mode"]) poserCle(entry, "auth_user", "");

    const ancien = anciens.get(idClient);
    const fusion = fusionnerSecrets(
      {
        type: texte(entry["type"]),
        mode: texte(entry["auth_mode"]),
        secret: texte(srv["auth_secret"]),
        headers: Object.hasOwn(srv, "headers") ? srv["headers"] : undefined,
        env: Object.hasOwn(srv, "env") ? srv["env"] : undefined,
      },
      ancien === undefined ? etatSansSecret() : (options.secrets?.get(idClient) ?? etatSansSecret()),
      ancien === undefined ? null : secretsHerites(ancien.raw),
    );
    if (ancien !== undefined) {
      const sid = idSecretServeur(ancien.secret_id);
      if (sid !== null) poserCle(entry, "secret_id", sid);
      garderIllisibles(entry, ancien.raw, fusion.illisibles);
    }
    if (fusion.utilisateur !== null && entry["auth_mode"] === "basic" && !texte(entry["auth_user"]).trim())
      poserCle(entry, "auth_user", fusion.utilisateur);
    out.push({ entree: entry, valeur: fusion.valeur, changee: fusion.changee });
  }
  return out;
}

/** Writes the merged secrets of `proprietaire` to the vault (creation, new value, removal) and returns the entries to store with their `secret_id`; the secrets of the stored entries that are not in the list, readable or not (`unreadable`), are deleted with them. */
export async function appliquerSecretsPerso(
  base: Base,
  proprietaire: number,
  anciens: readonly StoredServer[],
  unreadable: readonly Record<string, unknown>[],
  fusion: readonly FusionPerso[],
  acteur: ActeurMcp,
): Promise<Dict[]> {
  const coffre = coffreMcp();
  const pris = new Set<number>();
  const out: Dict[] = [];
  for (const f of fusion) {
    const e = f.entree;
    if (f.asStored === true) {
      const kept = idSecretServeur(e["secret_id"]);
      if (kept !== null) pris.add(kept);
      out.push(e);
      continue;
    }
    const serveur = serveurDePortee(e["id"]);
    const repris = idSecretServeur(e["secret_id"]);
    let sid = repris !== null && !pris.has(repris) ? repris : null;
    delete e["secret_id"];
    if (f.valeur !== null) {
      if (estVide(f.valeur)) {
        if (sid !== null) await coffre.supprimer(base, proprietaire, sid, serveur, acteur);
        sid = null;
      } else if (f.changee || sid === null)
        sid = await coffre.ecrire(base, proprietaire, serveur, f.valeur, sid, acteur);
    }
    if (sid !== null) {
      pris.add(sid);
      poserCle(e, "secret_id", sid);
    }
    out.push(e);
  }
  for (const s of anciens) {
    const sid = idSecretServeur(s.secret_id);
    if (sid !== null && !pris.has(sid))
      await coffre.supprimer(base, proprietaire, sid, serveurDePortee(s.id), acteur);
  }
  for (const u of unreadable) {
    const sid = idSecretServeur(u["secret_id"]);
    if (sid !== null && !pris.has(sid))
      await coffre.supprimer(base, proprietaire, sid, serveurDePortee(u["id"]), acteur);
  }
  return out;
}

/** Entrée « outils locaux » reçue d'un client → sentinelle reconstruite (nom et catégories seulement). */
export function clientBuiltinRef(raw: unknown): ConfigMcp | null {
  if (!estDict(raw) || raw["command"] !== BUILTIN_SENTINEL) return null;
  const cfg: ConfigMcp = {
    type: "stdio",
    name: prefixe(texte(veritePy(raw["name"]) ? raw["name"] : "Outils Locaux"), 120),
    command: BUILTIN_SENTINEL,
  };
  const cats = raw["filter_categories"];
  if (Array.isArray(cats))
    cfg.filter_categories = cats.filter((c): c is string => typeof c === "string").slice(0, 64);
  return cfg;
}

/** The account settings that carry servers (the stored settings of `@elpis/auth` satisfy it). */
interface PersonalServerSettings {
  readonly mcp_servers?: unknown;
  readonly shared_mcp_visible?: unknown;
}

/** Entrée perso → config, secret lu au coffre ; illisible, retiré ou refusé : `null` (serveur ignoré, signalé). */
async function persoResolue(
  base: Base,
  proprietaire: number | null,
  e: StoredServer,
  options: { confiance?: boolean; contexte?: ContexteSecretMcp },
): Promise<ConfigMcp | null> {
  const etat = await secretsPerso(base, proprietaire, e, options.contexte);
  const motif = etat.erreur ?? drapeauSecret(e);
  if (motif !== null) {
    signalerServeurIgnore(e.name ?? e.id, motif);
    return null;
  }
  const cfg = await personalToConfig(e, { confiance: options.confiance ?? false, secrets: etat.valeur });
  return Object.keys(cfg).length > 0 ? cfg : null;
}

/** Config perso par id, secret lu au coffre ; `null` si l'id est inconnu, refusé ou son secret illisible. */
export async function resolvePersonal(
  base: Base,
  proprietaire: number | null,
  userSettings: PersonalServerSettings,
  serverId: unknown,
  options: { confiance?: boolean; contexte?: ContexteSecretMcp } = {},
): Promise<ConfigMcp | null> {
  if (typeof serverId !== "string" && typeof serverId !== "number") return null;
  const wanted = String(serverId);
  for (const e of readStoredServers(userSettings.mcp_servers))
    if (e.id !== undefined && String(e.id) === wanted) return persoResolue(base, proprietaire, e, options);
  return null;
}

/** Serveurs qu'un agent custom peut référencer : perso (même masqués) + partagés que le compte affiche, résolus avec leur auth (secret illisible : serveur ignoré). */
export async function resolveForAgents(
  base: Base,
  userSettings: PersonalServerSettings,
  options: { confiance?: boolean; proprietaire?: number | null; contexte?: ContexteSecretMcp } = {},
): Promise<ConfigMcp[]> {
  const propres: ConfigMcp[] = [];
  for (const e of readStoredServers(userSettings.mcp_servers)) {
    const cfg = await persoResolue(base, options.proprietaire ?? null, e, options);
    if (cfg !== null) propres.push(cfg);
  }
  return [...propres, ...(await resolveMany(base, userSettings.shared_mcp_visible, options.contexte))];
}
