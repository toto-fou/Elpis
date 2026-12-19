// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/historique.ts — history of files modified during a session: same files, same lock and same entries as the Python services that share it. */
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import type { Dirent } from "node:fs";
import { lstat, mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { deflateSync, inflateSync } from "node:zlib";

import {
  estDict,
  estErreurValeur,
  HttpError,
  isErrno,
  journalDe,
  parseStoredJson,
  warnThrottled,
  warnUnlessMissing,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config } from "@elpis/config";
import { VerrouFichier, VerrouOccupe } from "@elpis/locks";
import { parseHistoryIndex, parseSessionMeta } from "./history-schema";
import type { HistoryEntry, HistoryIndexView } from "./history-schema";

/** Au-delà : version notée, contenu non gardé. */
export const MAX_FILE = 5 * 1024 * 1024;
/** Par fichier et par session (l'original reste). */
export const MAX_VERSIONS = 100;
export const KEEP_SESSIONS = 3;
export const USER_CAP = 300 * 1024 * 1024;
const DELAI_VERROU_MS = 5_000;

/** `APP_FILE_HISTORY_DIR` (read at each call), else `<data>/user_db/file_history`: a folder of this account alone (created 0700, brought back to 0700 when it owns it), refused otherwise. */
export function racineHistorique(): string {
  const racine = process.env["APP_FILE_HISTORY_DIR"] || path.join(config.DATA_DIR, "user_db", "file_history");
  let st = null;
  try {
    mkdirSync(racine, { recursive: true, mode: 0o700 });
    st = lstatSync(racine);
    if (st.isDirectory() && st.uid === process.geteuid?.() && st.mode & 0o7077) {
      chmodSync(racine, 0o700);
      st = lstatSync(racine);
    }
  } catch (e) {
    journalDe("file_history").warn(`[file_history] ${racine} inutilisable : ${(e as Error).message}`);
  }
  if (st === null || !st.isDirectory() || st.uid !== process.geteuid?.() || st.mode & 0o077) {
    journalDe("file_history").warn(
      `[file_history] ${racine} refusé : il doit être un dossier de ce compte, fermé aux autres comptes`,
    );
    throw new HttpError(503, "Historique des fichiers indisponible. Demandez à votre administrateur.");
  }
  return racine;
}

export function dossierCompte(uid: number): string {
  return path.join(racineHistorique(), String(Math.trunc(uid)));
}

const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** A file read as strict UTF-8 text, or `null` when it is absent; any other failure is thrown for the caller to decide. */
function readTextOrNull(p: string): string | null {
  try {
    return STRICT_UTF8.decode(readFileSync(p));
  } catch (e) {
    if (isErrno(e, "ENOENT")) return null;
    throw e;
  }
}

/** The text is not JSON, not valid UTF-8, or has an integer too long: unreadable, as opposed to a failure of the disk. */
const isUnreadable = (e: unknown): boolean =>
  estErreurValeur(e) || isErrno(e, "ERR_ENCODING_INVALID_ENCODED_DATA") || e instanceof SyntaxError;

/** A readable entry: the parsed value decides, the raw one (and its raw `versions`) is what is completed and rewritten. */
interface ReadEntry {
  readonly parsed: HistoryEntry;
  readonly raw: Dict;
  readonly rawVersions: unknown[];
}
/** An index decoded twice: `raw` (lossless, the only thing rewritten or forwarded), and its readable entries by path. */
interface IndexRead {
  readonly raw: Dict;
  readonly entries: ReadonlyMap<string, ReadEntry>;
  readonly unreadable: HistoryIndexView["unreadable"];
}
type IndexState =
  | { readonly state: "ok"; readonly index: IndexRead }
  | { readonly state: "absent" }
  | { readonly state: "unreadable" }
  | { readonly state: "failed"; readonly error: unknown };

function readIndex(p: string): IndexState {
  let text: string | null;
  let raw: unknown;
  let view: HistoryIndexView | null;
  try {
    text = readTextOrNull(p);
    if (text === null) return { state: "absent" };
    raw = parseStoredJson(text);
    view = parseHistoryIndex(raw);
  } catch (e) {
    return isUnreadable(e) ? { state: "unreadable" } : { state: "failed", error: e };
  }
  if (view === null || !estDict(raw)) return { state: "unreadable" };
  const entries = new Map<string, ReadEntry>();
  for (const [path, parsed] of view.entries) {
    const entry = raw[path];
    const rawVersions = estDict(entry) ? entry["versions"] : undefined;
    if (estDict(entry) && Array.isArray(rawVersions)) entries.set(path, { parsed, raw: entry, rawVersions });
  }
  return { state: "ok", index: { raw, entries, unreadable: view.unreadable } };
}

const emptyIndex = (): IndexRead => ({ raw: {}, entries: new Map(), unreadable: [] });

/** Name of an error class, for a warning that must not carry the message. */
const describeName = (e: unknown): string => (e instanceof Error ? e.name : "non-error");

/** One warning for the entries skipped by a read (their paths and the first problem inside each, never a value). */
function warnSkippedEntries(index: IndexRead): void {
  if (index.unreadable.length === 0) return;
  const shown = index.unreadable.slice(0, 5).map((u) => `${u.path} (${u.at})`);
  const more =
    index.unreadable.length > shown.length ? ` +${index.unreadable.length - shown.length} more` : "";
  warnThrottled("[files] history entries skipped", new Error(shown.join(", ") + more));
}

/** The index for a reader: an index that cannot be read serves an empty list, with a warning; unreadable entries are skipped with a warning. */
function indexForReading(p: string): IndexRead {
  const s = readIndex(p);
  if (s.state === "ok") {
    warnSkippedEntries(s.index);
    return s.index;
  }
  if (s.state === "unreadable") warnThrottled("[files] history index unreadable", new Error(p));
  else if (s.state === "failed")
    warnThrottled("[files] history index not read", new Error(`${p}: ${describeName(s.error)}`));
  return emptyIndex();
}

/** An index that cannot be read is moved to a name that does not exist yet (`index.json.unreadable`, then `.1`, `.2`…), never over an earlier copy; the file is linked under the new name before the old one is removed. A failure is thrown. */
function setIndexAside(p: string): void {
  for (let n = 0; n < 1000; n++) {
    const target = n === 0 ? `${p}.unreadable` : `${p}.unreadable.${n}`;
    try {
      linkSync(p, target);
    } catch (e) {
      if (isErrno(e, "EEXIST")) continue;
      throw e;
    }
    unlinkSync(p);
    journalDe("file_history").error(`[file_history] ${p} unreadable, set aside as ${target}`);
    return;
  }
  throw new Error("no free name to set the unreadable index aside");
}

/** The index a write starts from: the file, an empty one when absent, an empty one after the unreadable file was set aside; any disk failure throws. */
function indexForWriting(p: string): IndexRead {
  const s = readIndex(p);
  if (s.state === "ok") {
    warnSkippedEntries(s.index);
    return s.index;
  }
  if (s.state === "failed") throw s.error;
  if (s.state === "unreadable") setIndexAside(p);
  return emptyIndex();
}

/** `_write_json`: JSON text to a temporary `<name>.<pid>.tmp`, then renamed over the file. */
function ecrireJson(p: string, donnees: unknown): void {
  mkdirSync(path.dirname(p), { recursive: true });
  const texte = JSON.stringify(donnees);
  const tmp = path.join(path.dirname(p), `${path.basename(p)}.${process.pid}.tmp`);
  writeFileSync(tmp, texte, "utf-8");
  renameSync(tmp, p);
}

const deux = (n: number): string => String(n).padStart(2, "0");

/** `time.strftime("%Y%m%d-%H%M%S")` (heure locale) + 3 octets aléatoires en hexadécimal. */
export function nouvelIdSession(maintenant: Date = new Date()): string {
  const d = maintenant;
  const date = `${d.getFullYear()}${deux(d.getMonth() + 1)}${deux(d.getDate())}`;
  const heure = `${deux(d.getHours())}${deux(d.getMinutes())}${deux(d.getSeconds())}`;
  return `${date}-${heure}-${randomBytes(3).toString("hex")}`;
}

/** `_user_lock` : verrou elpis.verrou.v1.1 `<uid>/.lock` ; au-delà de 5 s, on continue sans. */
async function sousVerrou<T>(uid: number, f: () => Promise<T>): Promise<T> {
  const d = dossierCompte(uid);
  await mkdir(d, { recursive: true });
  const verrou = new VerrouFichier(path.join(d, ".lock"), { delaiMs: DELAI_VERROU_MS });
  try {
    await verrou.acquerir();
  } catch (e) {
    if (!(e instanceof VerrouOccupe)) throw e;
  }
  try {
    return await f();
  } finally {
    await verrou.rendre();
  }
}

/** `_sessions` : dossiers de sessions du compte (liens suivis), triés ; `[]` si le dossier ne se lit pas. */
export async function sessions(uid: number): Promise<string[]> {
  const d = dossierCompte(uid);
  let noms: string[];
  try {
    noms = await readdir(d);
  } catch (e) {
    warnUnlessMissing("[files] history sessions not listed", e);
    return [];
  }
  const dossiers: string[] = [];
  for (const n of noms) {
    try {
      if ((await stat(path.join(d, n))).isDirectory()) dossiers.push(n);
    } catch {
      continue;
    }
  }
  return dossiers.sort();
}

/** `_dir_size` : `os.walk` sans suivre les liens de dossiers, tailles des fichiers (liens suivis), erreurs ignorées. */
async function tailleDossier(p: string): Promise<number> {
  let total = 0;
  let entrees: Dirent[];
  try {
    entrees = await readdir(p, { withFileTypes: true });
  } catch (e) {
    warnUnlessMissing("[files] history folder not measured", e);
    return 0;
  }
  for (const e of entrees) {
    const chemin = path.join(p, e.name);
    if (e.isDirectory()) {
      total += await tailleDossier(chemin);
      continue;
    }
    try {
      const st = await stat(chemin);
      if (!(e.isSymbolicLink() && st.isDirectory())) total += st.size;
    } catch {
      continue;
    }
  }
  return total;
}

/** `shutil.rmtree(ignore_errors=True)` : un lien symbolique n'est jamais supprimé. */
async function supprimerSession(uid: number, sid: string): Promise<void> {
  const p = path.join(dossierCompte(uid), sid);
  try {
    if ((await lstat(p)).isSymbolicLink()) return;
    await rm(p, { recursive: true, force: true });
  } catch (e) {
    warnUnlessMissing("[files] history session not removed", e);
    return;
  }
}

/** `_prune` : garde les `KEEP_SESSIONS` dernières (la courante comprise), puis retire les plus anciennes au-delà du plafond. */
export async function elaguer(uid: number, garder: string): Promise<void> {
  let anciennes = (await sessions(uid)).filter((s) => s !== garder);
  for (const s of anciennes.slice(0, Math.max(0, anciennes.length - (KEEP_SESSIONS - 1))))
    await supprimerSession(uid, s);
  anciennes = (await sessions(uid)).filter((s) => s !== garder);
  while (anciennes.length > 0 && (await tailleDossier(dossierCompte(uid))) > USER_CAP)
    await supprimerSession(uid, anciennes.shift() as string);
}

async function demarrerSansVerrou(uid: number): Promise<string> {
  const sid = nouvelIdSession();
  ecrireJson(path.join(dossierCompte(uid), "session.json"), {
    id: sid,
    started: Date.now() / 1000,
  });
  await elaguer(uid, sid);
  return sid;
}

/** `session.json` read both ways: the id that parsed, and `started` as written (forwarded as is when it parses). */
function readSession(uid: number): { id: string | null; started: unknown } {
  const p = path.join(dossierCompte(uid), "session.json");
  let raw: unknown;
  let meta;
  try {
    const text = readTextOrNull(p);
    if (text === null) return { id: null, started: null };
    raw = parseStoredJson(text);
    meta = parseSessionMeta(raw);
  } catch (e) {
    warnThrottled("[files] history session file not read", new Error(`${p}: ${describeName(e)}`));
    return { id: null, started: null };
  }
  if (meta.badKeys.length)
    warnThrottled("[files] history session file keys refused", new Error(`${p}: ${meta.badKeys.join(",")}`));
  const started = meta.startedValid && estDict(raw) && Object.hasOwn(raw, "started") ? raw["started"] : null;
  return { id: meta.id, started };
}

/** `start_session` (au login) : nouvelle session, anciennes élaguées ; un échec est journalisé et rend un id jamais écrit. */
export async function startSession(uid: number): Promise<string> {
  try {
    return await sousVerrou(uid, () => demarrerSansVerrou(uid));
  } catch (e) {
    journalDe("file_history").error({ err: e }, `[file_history] start_session uid=${uid}`);
    return nouvelIdSession();
  }
}

/** `_current_unlocked` : à appeler verrou tenu (il n'est pas réentrant). */
async function courantSansVerrou(uid: number): Promise<string> {
  return readSession(uid).id ?? demarrerSansVerrou(uid);
}

/** `current_session` : session enregistrée, sinon créée sous le verrou. */
export async function currentSession(uid: number): Promise<string> {
  const sid = readSession(uid).id;
  if (sid !== null) return sid;
  return sousVerrou(uid, () => courantSansVerrou(uid));
}

/** Sources reconnues d'une écriture ; toute autre devient `other`. */
export const SOURCES: readonly string[] = [
  "editor",
  "assistant",
  "replace",
  "upload",
  "restore",
  "git",
  "shell",
  "other",
];

/** Fichier existant trop gros pour être gardé (`TOO_BIG`). */
export const TOO_BIG: unique symbol = Symbol("TOO_BIG");
/** Fichier existant dont le contenu d'avant n'a pas pu être lu (`UNKNOWN`). */
export const UNKNOWN: unique symbol = Symbol("UNKNOWN");
/** Contenu d'une version : octets, `null` (absent ou supprimé), ou l'un des marqueurs. */
export type ContenuHistorique = Uint8Array | null | typeof TOO_BIG | typeof UNKNOWN;

/** `norm_rel` : clé POSIX sans `/` initial, `./` ni `work/` ; `..` refusé (`""`) ; `\\` reste un caractère de nom. */
export function normRel(rel: string | null | undefined): string {
  let s = (rel || "").trim();
  while (s.startsWith("/")) s = s.slice(1);
  const parts = s.split("/").filter((p) => p !== "" && p !== ".");
  if (parts[0] === "work") parts.shift();
  if (!parts.length || parts.includes("..")) return "";
  return parts.join("/");
}

/** `sha_of` : clé de blob d'un contenu ; `null` s'il est absent, trop gros ou inconnu. */
export function shaOf(donnees: ContenuHistorique): string | null {
  if (donnees === null || typeof donnees === "symbol" || donnees.length > MAX_FILE) return null;
  return createHash("sha256").update(donnees).digest("hex");
}

const maintenant = (): number => Date.now() / 1000;

function dossierSession(uid: number, sid: string): string {
  return path.join(dossierCompte(uid), sid);
}

/** Head of a content deflated once to tell whether it compresses at all. */
const ECHANTILLON = 64 * 1024;

/** zlib level 6, or level 0 (stored blocks, still zlib) when the head does not shrink: an image or an archive is not compressed for nothing. */
function niveauBlob(donnees: Uint8Array): number {
  const tete = donnees.subarray(0, ECHANTILLON);
  return deflateSync(tete, { level: 1 }).length >= tete.length * 0.95 ? 0 : 6;
}

/** `_store_blob` : contenu zlib sous son sha256, écrit une fois (temporaire puis remplacement). */
function stockerBlob(sdir: string, donnees: Uint8Array): string {
  const sha = createHash("sha256").update(donnees).digest("hex");
  const p = path.join(sdir, "blobs", sha);
  if (!existsSync(p)) {
    mkdirSync(path.dirname(p), { recursive: true });
    const tmp = path.join(path.dirname(p), `${sha}.${process.pid}.tmp`);
    writeFileSync(tmp, deflateSync(donnees, { level: niveauBlob(donnees) }));
    renameSync(tmp, p);
  }
  return sha;
}

/** `_snap` : `{exists, sha, size}` (+ `unknown` ou `too_big`), blob gardé au passage. */
function cliche(sdir: string, donnees: ContenuHistorique): Dict {
  if (donnees === null) return { exists: false, sha: null, size: 0 };
  if (donnees === UNKNOWN) return { exists: true, sha: null, size: -1, unknown: true };
  if (donnees === TOO_BIG || donnees.length > MAX_FILE)
    return { exists: true, sha: null, size: -1, too_big: true };
  return { exists: true, sha: stockerBlob(sdir, donnees), size: donnees.length };
}

/** `get_blob` : contenu d'une version (sessions de la plus récente à la plus ancienne) ; `null` si le nom est forgé ou le blob illisible. */
export async function getBlob(uid: number, sha: unknown): Promise<Buffer | null> {
  if (typeof sha !== "string" || !/^[0-9a-f]{64}$/u.test(sha)) return null;
  for (const s of (await sessions(uid)).reverse()) {
    const p = path.join(dossierSession(uid, s), "blobs", sha);
    try {
      if (!(await stat(p)).isFile()) continue;
    } catch {
      continue;
    }
    try {
      return inflateSync(await readFile(p));
    } catch (e) {
      warnUnlessMissing("[files] history blob unreadable", e);
      return null;
    }
  }
  return null;
}

function majCliche(c: Dict, source: string, ts = maintenant()): void {
  c["ts"] = ts;
  c["source"] = source;
}

/** `index[cle] = entree` as an own key, `__proto__` included: a file may bear any name. */
function poserEntree(index: Dict, cle: string, entree: unknown): void {
  Object.defineProperty(index, cle, { value: entree, writable: true, enumerable: true, configurable: true });
}

/** Last version of a path as a snapshot: the version, else the original when there is none. */
const lastSnapshot = (e: HistoryEntry): { sha: string | null; exists: boolean } =>
  e.versions.at(-1) ?? e.original;

/** A write the index cannot take: its entry is there but unreadable, and is left as it is. */
class EntreeIllisible extends Error {}

/** One write of a path, as `record_write` takes it. */
export interface EcritureHistorique {
  readonly rel: string;
  readonly avant: ContenuHistorique;
  readonly apres: ContenuHistorique;
  /** When the file was written (seconds), if it is noted later; else when it is noted. */
  readonly ts?: number;
}

/** One write noted in an index already read: the entry is read through its schema, but it is the raw entry that is completed. */
function noterDans(
  index: IndexRead,
  sdir: string,
  cle: string,
  avant: ContenuHistorique,
  apres: ContenuHistorique,
  src: string,
  ts = maintenant(),
): void {
  const read = index.entries.get(cle);
  let rawEntry: Dict;
  let versions: unknown[];
  let lastSha: string | null | undefined;
  if (read === undefined) {
    if (Object.hasOwn(index.raw, cle)) throw new EntreeIllisible("history entry unreadable, left as it is");
    versions = [];
    rawEntry = { original: cliche(sdir, avant), versions, created: maintenant() };
    lastSha = undefined;
  } else {
    rawEntry = read.raw;
    versions = read.rawVersions;
    const prec = lastSnapshot(read.parsed);
    const bsnap = cliche(sdir, avant);
    const shaAvant = bsnap["sha"];
    if ((shaAvant !== null && shaAvant !== prec.sha) || (avant === null && prec.exists)) {
      majCliche(bsnap, "other", ts);
      versions.push(bsnap);
      lastSha = typeof shaAvant === "string" ? shaAvant : null;
    } else lastSha = read.parsed.versions.at(-1)?.sha;
  }
  const ver = cliche(sdir, apres);
  const memeQueDernier = lastSha !== undefined && lastSha === ver["sha"] && ver["sha"] !== null;
  if (!memeQueDernier) {
    majCliche(ver, src, ts);
    versions.push(ver);
    if (versions.length > MAX_VERSIONS)
      rawEntry["versions"] = [versions[0], ...versions.slice(-(MAX_VERSIONS - 1))];
  }
  poserEntree(index.raw, cle, rawEntry);
}

/** `record_write` of several paths under the account lock (current session held): the index is read once and written once if a path was noted, and again before a path written twice; an unreadable entry is skipped alone, any other failure keeps what was noted before it. */
function noterEcritures(
  uid: number,
  lot: readonly (readonly [string, EcritureHistorique])[],
  src: string,
  sid: string,
): void {
  const sdir = dossierSession(uid, sid);
  const idxP = path.join(sdir, "index.json");
  let index = indexForWriting(idxP);
  const notes = new Set<string>();
  for (const [cle, { rel, avant, apres, ts }] of lot) {
    if (notes.has(cle)) {
      ecrireJson(idxP, index.raw);
      index = indexForWriting(idxP);
      notes.clear();
    }
    try {
      noterDans(index, sdir, cle, avant, apres, src, ts);
      notes.add(cle);
    } catch (e) {
      if (!(e instanceof EntreeIllisible)) {
        if (notes.size) ecrireJson(idxP, index.raw);
        throw e;
      }
      journalDe("file_history").error({ err: e }, `[file_history] record_write uid=${uid} path=${rel}`);
    }
  }
  if (notes.size) ecrireJson(idxP, index.raw);
}

/** `record_write` of several writes at once (an upload): `avant` sert d'original à la première écriture de la session, `apres` est le contenu écrit (`null` = suppression) ; ne lève jamais. */
export async function recordWrites(
  uid: number | null,
  ecritures: readonly EcritureHistorique[],
  source = "other",
): Promise<void> {
  const lot = ecritures.map((e) => [normRel(e.rel), e] as const).filter(([cle]) => cle);
  try {
    if (lot.length === 0 || uid === null) return;
    const src = SOURCES.includes(source) ? source : "other";
    await sousVerrou(uid, async () => {
      const sid = await courantSansVerrou(uid);
      noterEcritures(uid, lot, src, sid);
    });
  } catch (e) {
    const chemins =
      lot
        .slice(0, 5)
        .map(([, x]) => x.rel)
        .join(", ") + (lot.length > 5 ? ` +${lot.length - 5}` : "");
    journalDe("file_history").error({ err: e }, `[file_history] record_write uid=${uid} path=${chemins}`);
  }
}

/** `record_write` : one write, as `recordWrites`. */
export async function recordWrite(
  uid: number | null,
  rel: string,
  avant: ContenuHistorique,
  apres: ContenuHistorique,
  source = "other",
): Promise<void> {
  await recordWrites(uid, [{ rel, avant, apres }], source);
}

/** `record_move`: a file (or a folder and its content) that is renamed keeps its history under its new name; an unreadable entry stays where it is. */
export async function recordMove(uid: number, ancien: string, nouveau: string): Promise<void> {
  try {
    const a = normRel(ancien);
    const b = normRel(nouveau);
    if (!a || !b || a === b) return;
    await sousVerrou(uid, async () => {
      const sdir = dossierSession(uid, await courantSansVerrou(uid));
      const idxP = path.join(sdir, "index.json");
      const index = indexForReading(idxP);
      let deplace = false;
      for (const k of Object.keys(index.raw)) {
        if (k !== a && !k.startsWith(a + "/")) continue;
        const nk = b + k.slice(a.length);
        const moved = index.entries.get(k);
        if (moved === undefined || Object.hasOwn(index.raw, nk)) continue;
        delete index.raw[k];
        poserEntree(index.raw, nk, moved.raw);
        moved.raw["moved_from"] = k;
        deplace = true;
      }
      if (deplace) ecrireJson(idxP, index.raw);
    });
  } catch (e) {
    journalDe("file_history").error({ err: e }, `[file_history] record_move uid=${uid}`);
  }
}

/** `session_info`: current session, start, files noted (last written first); the timestamps and the source are those of the raw decode. */
export async function sessionInfo(uid: number): Promise<Dict> {
  const sid = await currentSession(uid);
  const meta = readSession(uid);
  const index = indexForReading(path.join(dossierSession(uid, sid), "index.json"));
  const files: { info: Dict; sortKey: number }[] = [];
  for (const k of Object.keys(index.raw)) {
    const read = index.entries.get(k);
    if (read === undefined) continue;
    const last = read.parsed.versions.at(-1);
    const rawLast = read.rawVersions.at(-1);
    files.push({
      info: {
        path: k,
        versions: read.parsed.versions.length,
        original_exists: read.parsed.original.exists,
        deleted: last !== undefined && !last.exists,
        last_ts: estDict(rawLast) ? (rawLast["ts"] ?? null) : null,
        last_source: estDict(rawLast) ? (rawLast["source"] ?? null) : null,
      },
      sortKey: -(last?.ts ?? 0),
    });
  }
  files.sort((x, y) => x.sortKey - y.sortKey);
  return { session: sid, started: meta.started, files: files.map((f) => f.info) };
}

/** `file_entry`: the entry of the file in the current session, with `path` added; `null` when absent or unreadable. */
export async function fileEntry(uid: number, rel: string): Promise<Dict | null> {
  const cle = normRel(rel);
  if (!cle) return null;
  const index = indexForReading(path.join(dossierSession(uid, await currentSession(uid)), "index.json"));
  const read = index.entries.get(cle);
  if (read === undefined) return null;
  return { ...read.raw, path: cle };
}
