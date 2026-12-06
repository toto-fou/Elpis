// SPDX-License-Identifier: MIT
/** apps/core/src/turn/journal-run.ts — journal des événements d'un run de chat, relisible pour se rattacher au run (y compris après redémarrage) : un dossier par compte et chat, lignes `{"s", "t", "e"}` (numéro, heure d'émission en ms, événement ; port de shared_infra/runtime/run_journal.py). */
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
  chmodSync,
} from "node:fs";
import { join } from "node:path";

import {
  bestEffort,
  estDict,
  isErrno,
  isFolderNameAlnum,
  stringifyExactInts,
  warnThrottled,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { configFile } from "@elpis/config";

import { journal } from "../journal";
import { cheminExecution } from "../llm/acces-moteurs";
import { verrousChat } from "./etat";
import { countOf, textOf, wholeNumber } from "./fields";

const log = journal("uvicorn.error");

/** Journal terminé : supprimé après ce délai (le tour est en base depuis). */
const RETENTION_S = 600.0;
/** Journal jamais terminé (processus tué) : supprimé après ce délai. */
const ORPHAN_S = 24 * 3600.0;
const FLUSH_INTERVAL_S = 0.1;
const FLUSH_MAX_EVENTS = 64;
const SWEEP_EVERY_S = 300.0;
const READ_CHUNK_BYTES = 1 << 20;
const COALESCABLE: ReadonlySet<string> = new Set(["content_token", "thinking_token"]);
const DROPPABLE: ReadonlySet<string> = new Set([
  "content_token",
  "thinking_token",
  "tool_call_delta",
  "shell_output",
  "prompt_progress",
  "decode_progress",
  "tool_progress",
  "kv_cache",
  "ping",
]);

/** Horloge, attente et dossier : remplaçables par les tests (horloge logique, journal écrit à la demande). */
interface ReglagesJournal {
  dossier: string | null;
  flushIntervalS: number;
  maxBytes: (() => number) | null;
  maintenant: () => number;
  dormir: (s: number, signal: AbortSignal) => Promise<void>;
  balayage: boolean;
}

const DEFAUTS: ReglagesJournal = {
  dossier: null,
  flushIntervalS: FLUSH_INTERVAL_S,
  maxBytes: null,
  maintenant: () => Date.now() / 1000,
  dormir: (s, signal) =>
    new Promise((ok) => {
      const t = setTimeout(ok, Math.min(s * 1000, 2 ** 31 - 1));
      t.unref();
      signal.addEventListener("abort", () => (clearTimeout(t), ok()), { once: true });
    }),
  balayage: true,
};
let reglages: ReglagesJournal = { ...DEFAUTS };
let dernierBalayage = 0;

export function reglerJournalPourTests(r: Partial<ReglagesJournal> | null): void {
  reglages = r === null ? { ...DEFAUTS } : { ...reglages, ...r };
}

/** Heure du journal en secondes : celle de `started_at` et des `t` de ses lignes. */
export function heureJournal(): number {
  return reglages.maintenant();
}

/** `RUN_DIR` : surcharge du canal, sinon `ELPIS_RUNTIME_DIR/chat_runs`, sinon le chemin historique. */
export function runDir(): string {
  return reglages.dossier ?? cheminExecution("chat_runs", "ELPIS_CHAT_RUNS_DIR", "/tmp/elpis_chat_runs");
}

/** Clé de fusion de deux événements consécutifs (`null` : jamais fusionné). */
function mergeKey(ev: Dict): unknown[] | null {
  const t = ev["type"];
  if (typeof t === "string" && COALESCABLE.has(t) && (!("text" in ev) || typeof ev["text"] === "string"))
    return [t];
  if (t === "tool_call_delta" && ev["reset"] !== true) return [t, ev["iter"], ev["index"]];
  return null;
}

/** `asyncio.Event` : `set` réveille l'attente en cours ou la prochaine, `clear` le réarme. */
class Reveil {
  private pose = false;
  private attentes = new Set<AbortController>();

  set(): void {
    this.pose = true;
    for (const a of this.attentes) a.abort();
    this.attentes.clear();
  }

  clear(): void {
    this.pose = false;
  }

  /** Jusqu'au réveil ou au délai ; `signal` donné : aussi jusqu'à son abandon. */
  async attendre(s: number, signal?: AbortSignal): Promise<void> {
    if (this.pose) return;
    const a = new AbortController();
    this.attentes.add(a);
    signal?.addEventListener("abort", () => a.abort(), { once: true });
    try {
      await reglages.dormir(s, a.signal);
    } finally {
      this.attentes.delete(a);
      a.abort();
    }
  }
}

function memesCles(a: unknown[] | null, b: unknown[] | null): boolean {
  return (
    a !== null && b !== null && a.length === b.length && a.every((x, i) => (x ?? null) === (b[i] ?? null))
  );
}

interface EnAttente extends Dict {
  _parts?: string[] | [string[], string[]];
  /** Heure d'émission (ms), écrite en `t` sur la ligne : celle du premier événement d'une fusion. */
  _t?: number;
}

function joinParts(ev: EnAttente): Dict {
  const out: Dict = {};
  for (const [k, v] of Object.entries(ev)) if (k !== "_parts") out[k] = v;
  const parts = ev._parts!;
  if (Array.isArray(parts[0])) {
    const [noms, args] = [(parts[0] as string[]).join(""), (parts[1] as string[]).join("")];
    if (noms) out["name_delta"] = noms;
    if (args) out["args_delta"] = args;
  } else out["text"] = (parts as string[]).join("");
  return out;
}

/** Size cap of a run journal in bytes for a configured number of megabytes: 0 is the default (64 MB), any other value is at least 1 MB. */
export function journalCapBytes(megabytes: number): number {
  const mb = megabytes === 0 ? 64 : Math.max(megabytes, 1);
  return Math.trunc(mb * 1024 * 1024);
}

/** `llm.run_journal_max_mb` as a size in bytes. */
function maxBytes(): number {
  if (reglages.maxBytes !== null) return reglages.maxBytes();
  return journalCapBytes(configFile().llm.run_journal_max_mb);
}

/** La racine appartient-elle à ce compte, sans droits pour les autres ? Sinon le journal est désactivé (un tiers injecterait des événements). */
function baseOk(creer: boolean): boolean {
  const base = runDir();
  if (creer) {
    try {
      mkdirSync(base, { recursive: true, mode: 0o700 });
      chmodSync(base, 0o700);
    } catch (e) {
      warnThrottled("[run-journal] private root creation", e);
      return false;
    }
  }
  try {
    const st = statSync(base);
    return st.uid === process.geteuid?.() && (st.mode & 0o077) === 0;
  } catch (e) {
    if (!isErrno(e, "ENOENT")) warnThrottled("[run-journal] root check", e);
    return false;
  }
}

function chatDir(userId: number, chatId: string): string {
  const h = createHash("sha256")
    .update(`${Math.trunc(userId)}\x00${chatId}`, "utf8")
    .digest("hex")
    .slice(0, 24);
  return join(runDir(), `u${Math.trunc(userId)}-${h}`);
}

/** Run id: letters and digits of Unicode 15.1 only (it names the folder of existing runs), 32 at most; a value that is not text gives none. */
export function safeRunId(runId: unknown): string {
  return Array.from(textOf(runId))
    .filter((c) => isFolderNameAlnum(c))
    .slice(0, 32)
    .join("");
}

function ecrireJsonAtomique(chemin: string, data: Dict): void {
  const tmp = chemin.replace(/\.json$/u, ".tmp");
  const fd = openSync(tmp, "w", 0o600);
  try {
    writeSync(fd, JSON.stringify(data));
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, chemin);
}

function supprimer(chemin: string): void {
  try {
    unlinkSync(chemin);
  } catch (e) {
    if (!isErrno(e, "ENOENT")) warnThrottled("[run-journal] stale file removal", e);
  }
}

/** Journal d'UN run : `append` ne bloque jamais, l'écriture part par lots. */
export class RunJournal {
  readonly userId: number;
  readonly chatId: string;
  readonly runId: string;
  readonly meta: Dict;
  readonly dir: string;
  readonly path: string;
  private pending: EnAttente[] = [];
  private seq = 0;
  private octets = 0;
  private readonly cap = maxBytes();
  private truncated = false;
  closed = false;
  private ok = false;
  private boucle: Promise<void> | null = null;
  private readonly reveil = new Reveil();
  private ecriture: Promise<void> = Promise.resolve();

  constructor(userId: number, chatId: string, runId: string, meta: Dict = {}) {
    this.userId = Math.trunc(userId);
    this.chatId = chatId;
    this.runId = safeRunId(runId);
    this.meta = { ...meta };
    this.dir = chatDir(this.userId, this.chatId);
    this.path = join(this.dir, `${this.runId}.jsonl`);
  }

  /** Crée le journal, pose `current.json` et écrit `run_started` ; `false` : journal indisponible, le tour continue. */
  async open(started: Dict): Promise<boolean> {
    if (!this.runId) return false;
    try {
      this.preparer();
    } catch (e) {
      log.warn(
        `[run_journal] ouverture impossible (${String(e instanceof Error ? e.message : e).slice(0, 160)}) — reprise de l'affichage indisponible pour ce tour`,
      );
      return false;
    }
    this.ok = true;
    this.append({ ...started, type: "run_started", run_id: this.runId });
    this.boucle = this.boucleEcriture();
    return true;
  }

  private preparer(): void {
    const maintenant = reglages.maintenant();
    if (reglages.balayage && maintenant - dernierBalayage > SWEEP_EVERY_S) {
      dernierBalayage = maintenant;
      bestEffort("[run-journal] sweep", () => sweep());
    }
    if (!baseOk(true)) throw new Error(`${runDir()} n'est pas privé à ce compte`);
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    bestEffort("[run-journal] directory permissions", () => chmodSync(this.dir, 0o700));
    for (const nom of readdirSync(this.dir)) {
      if (!nom.endsWith(".end")) continue;
      const rid = nom.slice(0, -4);
      if (rid !== this.runId)
        for (const s of [".jsonl", ".end", ".annonce"]) supprimer(join(this.dir, `${rid}${s}`));
    }
    closeSync(openSync(this.path, "w", 0o600));
    ecrireJsonAtomique(join(this.dir, "current.json"), {
      run_id: this.runId,
      chat_id: this.chatId,
      user_id: this.userId,
      started_at: maintenant,
      ...this.meta,
    });
  }

  append(ev: unknown): void {
    if (!this.ok || this.closed || !estDict(ev)) return;
    const t = ev["type"];
    if (this.truncated && typeof t === "string" && DROPPABLE.has(t)) return;
    let dernier = this.pending.at(-1);
    if (dernier !== undefined && mergeKey(dernier) !== null && memesCles(mergeKey(dernier), mergeKey(ev))) {
      if (dernier._parts === undefined) {
        dernier = { ...dernier };
        this.pending[this.pending.length - 1] = dernier;
        if (t === "tool_call_delta") {
          const nom = textOf(dernier["name_delta"]);
          const args = textOf(dernier["args_delta"]);
          delete dernier["name_delta"];
          delete dernier["args_delta"];
          dernier._parts = [[nom], [args]];
        } else dernier._parts = [textOf(dernier["text"])];
      }
      if (t === "tool_call_delta") {
        const p = dernier._parts as [string[], string[]];
        p[0].push(textOf(ev["name_delta"]));
        p[1].push(textOf(ev["args_delta"]));
      } else {
        (dernier._parts as string[]).push(textOf(ev["text"]));
        dernier["n"] = countOf(dernier["n"]) + countOf(ev["n"]);
      }
    } else this.pending.push({ ...ev, _t: Math.round(reglages.maintenant() * 1000) });
    if (this.pending.length >= FLUSH_MAX_EVENTS && this.ok) this.reveil.set();
  }

  /** Écrit `run_end` et la marque de fin ; idempotent. */
  async close(status = "done"): Promise<void> {
    if (!this.ok || this.closed) return;
    this.append({ type: "run_end", status: status || "done" });
    this.closed = true;
    if (this.boucle !== null) {
      this.reveil.set();
      const delai = new AbortController();
      await Promise.race([this.boucle.finally(() => delai.abort()), reglages.dormir(5.0, delai.signal)]);
    }
    await this.flush();
    bestEffort("[run-journal] end mark", () => this.markEnd());
  }

  markEnd(): void {
    closeSync(openSync(join(this.dir, `${this.runId}.end`), "w", 0o600));
  }

  private async boucleEcriture(): Promise<void> {
    while (!this.closed) {
      await this.reveil.attendre(reglages.flushIntervalS);
      this.reveil.clear();
      await this.flush();
    }
  }

  /** Écrit les événements en attente (fusionnés, bornés au plafond du journal). */
  async flush(): Promise<void> {
    if (!this.pending.length) return;
    const tour = this.ecriture.then(() => this.ecrireLot());
    this.ecriture = tour.catch((e: unknown) => warnThrottled("[run-journal] batch write", e));
    await tour;
  }

  private ecrireLot(): void {
    const lot = this.pending;
    this.pending = [];
    const lignes: string[] = [];
    for (const enAttente of lot) {
      const { _t: heure, ...ev } = "_parts" in enAttente ? joinParts(enAttente) : enAttente;
      const t = ev["type"];
      if (this.octets >= this.cap && typeof t === "string" && DROPPABLE.has(t)) {
        if (!this.truncated) {
          this.truncated = true;
          this.seq += 1;
          lignes.push(JSON.stringify({ s: this.seq, e: { type: "journal_truncated" } }) + "\n");
        }
        continue;
      }
      let ligne: string;
      try {
        this.seq += 1;
        ligne = stringifyExactInts({ s: this.seq, t: heure, e: ev }) + "\n";
      } catch (e) {
        warnThrottled("[run-journal] event serialization", e);
        continue;
      }
      this.octets += Buffer.byteLength(ligne, "utf8");
      lignes.push(ligne);
    }
    if (!lignes.length) return;
    try {
      writeFileSync(this.path, lignes.join(""), { flag: "a", encoding: "utf8" });
    } catch (e) {
      warnThrottled("[run-journal] batch write", e);
    }
  }
}

// ── Lecture ──────────────────────────────────────────────────────────────

/** `current.json` d'un dossier de chat ; `null` quand il manque, illisible (tracé) sinon. */
function lireCourant(d: string): unknown {
  try {
    return JSON.parse(readFileSync(join(d, "current.json"), "utf8")) as unknown;
  } catch (e) {
    if (!isErrno(e, "ENOENT")) warnThrottled("[run-journal] current.json unreadable", e);
    return null;
  }
}

/** The latest run of a chat as `current.json` points to it: the fields read to attach to it, the forwarded ones as stored. */
interface CurrentRun {
  readonly run_id: string;
  readonly ended: boolean;
  readonly is_continue: boolean;
  /** Question of the run; `""` when the pointer holds no text. */
  readonly user_message: string;
  /** Engine that serves it; `builtin` when the pointer names none. */
  readonly engine_key: string;
  readonly started_at: unknown;
  readonly base_count: unknown;
  readonly image_request: unknown;
}

/** Pointeur du dernier run de ce chat, enrichi de `ended` ; `null` sans journal. */
export function currentRun(userId: number, chatId: string): CurrentRun | null {
  if (!baseOk(false)) return null;
  const d = chatDir(userId, chatId);
  const data = lireCourant(d);
  if (!estDict(data)) return null;
  const rid = safeRunId(data["run_id"]);
  if (!rid || !existsSync(join(d, `${rid}.jsonl`))) return null;
  const engine = data["engine_key"];
  return {
    run_id: rid,
    ended: existsSync(join(d, `${rid}.end`)),
    is_continue: data["is_continue"] === true,
    user_message: textOf(data["user_message"]),
    engine_key: typeof engine === "string" && engine !== "" ? engine : "builtin",
    started_at: data["started_at"],
    base_count: data["base_count"],
    image_request: data["image_request"],
  };
}

/** Runs du chat dont le journal n'a ni marque de fin ni marque d'annonce (process mort sans l'avoir clos), les plus récemment écrits d'abord, `max` au plus ; `exclure` : le run qui commence. */
export function runsSansFin(userId: number, chatId: string, exclure = "", max = 8): string[] {
  if (!baseOk(false)) return [];
  const d = chatDir(userId, chatId);
  const trouves: [string, number][] = [];
  try {
    for (const nom of readdirSync(d)) {
      if (!nom.endsWith(".jsonl")) continue;
      const rid = nom.slice(0, -6);
      if (!rid || safeRunId(rid) !== rid || rid === exclure) continue;
      if (existsSync(join(d, `${rid}.end`)) || existsSync(join(d, `${rid}.annonce`))) continue;
      trouves.push([rid, statSync(join(d, nom)).mtimeMs]);
    }
  } catch (e) {
    if (!isErrno(e, "ENOENT")) warnThrottled("[run-journal] interrupted runs listing", e);
    return [];
  }
  return trouves
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([rid]) => rid);
}

/** Pose la marque « annoncé » d'un run interrompu : ses sous-agents ne sont plus annoncés aux tours suivants ; best-effort. */
export function marquerAnnonce(userId: number, chatId: string, runId: string): void {
  const rid = safeRunId(runId);
  if (!rid || !baseOk(false)) return;
  bestEffort("[run-journal] announce mark", () =>
    closeSync(openSync(join(chatDir(userId, chatId), `${rid}.annonce`), "w", 0o600)),
  );
}

export function journalPath(userId: number, chatId: string, runId: string): string | null {
  const rid = safeRunId(runId);
  return rid ? join(chatDir(userId, chatId), `${rid}.jsonl`) : null;
}

export function isEnded(userId: number, chatId: string, runId: string): boolean {
  const rid = safeRunId(runId);
  return Boolean(rid) && existsSync(join(chatDir(userId, chatId), `${rid}.end`));
}

/** A line of a run journal: its number `s` and its event `e`, the decoded line kept whole. */
export type JournalLine = Dict & { readonly e: Dict };

/** Number of a journal line: its whole number, 0 when it holds none. */
export function lineNumber(line: JournalLine): number {
  return wholeNumber(line["s"]) ?? 0;
}

/** Lignes ENTIÈRES à partir de `offset` (octets) → `[entrées, nouvel offset]` ; une ligne partielle attend la lecture suivante. */
export function readLines(chemin: string, offset: number, max = READ_CHUNK_BYTES): [JournalLine[], number] {
  const fd = openSync(chemin, "r");
  let morceau: Buffer;
  try {
    const lire = (pos: number): Buffer => {
      const b = Buffer.alloc(max);
      return b.subarray(0, readSync(fd, b, 0, max, pos));
    };
    morceau = lire(offset);
    while (morceau.length && !morceau.includes(0x0a)) {
      const suite = lire(offset + morceau.length);
      if (!suite.length) break;
      morceau = Buffer.concat([morceau, suite]);
    }
  } finally {
    closeSync(fd);
  }
  if (!morceau.length) return [[], offset];
  const fin = morceau.lastIndexOf(0x0a);
  if (fin < 0) return [[], offset];
  const out: JournalLine[] = [];
  const decodeur = new TextDecoder("utf-8", { fatal: true });
  let debut = 0;
  const utile = morceau.subarray(0, fin + 1);
  for (let i = 0; i <= utile.length; i++) {
    const c = utile[i];
    if (i < utile.length && c !== 0x0a && c !== 0x0d) continue;
    const brut = utile.subarray(debut, i);
    debut = i + 1 + (c === 0x0d && utile[i + 1] === 0x0a ? 1 : 0);
    if (c === 0x0d && utile[i + 1] === 0x0a) i++;
    if (!brut.toString("latin1").trim()) continue;
    let item: unknown;
    try {
      item = JSON.parse(decodeur.decode(brut));
    } catch (e) {
      warnThrottled("[run-journal] unreadable line skipped", e);
      continue;
    }
    if (isJournalLine(item)) out.push(item);
    else warnThrottled("[run-journal] line without an event skipped", "skipped");
  }
  return [out, offset + fin + 1];
}

function isJournalLine(item: unknown): item is JournalLine {
  return estDict(item) && estDict(item["e"]);
}

/** Chats du compte dont un run est EN COURS : journal non terminé et verrou de présence tenu. */
export function listActiveChatIds(userId: number): string[] {
  const out: string[] = [];
  if (!baseOk(false)) return out;
  let dossiers: string[];
  try {
    dossiers = readdirSync(runDir()).filter((n) => n.startsWith(`u${Math.trunc(userId)}-`));
  } catch (e) {
    if (!isErrno(e, "ENOENT")) warnThrottled("[run-journal] active chats listing", e);
    return out;
  }
  for (const nom of dossiers) {
    const d = join(runDir(), nom);
    const data = lireCourant(d);
    if (!estDict(data)) continue;
    const rid = safeRunId(data["run_id"]);
    const cid = textOf(data["chat_id"]);
    if (!rid || !cid || existsSync(join(d, `${rid}.end`))) continue;
    if (verrousChat.isHeld("gen", Math.trunc(userId), cid)) out.push(cid);
  }
  return out;
}

/** Supprime les journaux terminés depuis `RETENTION_S` et les orphelins de plus de `ORPHAN_S` ; rend le nombre de runs supprimés. */
export function sweep(now: number = reglages.maintenant()): number {
  let supprimes = 0;
  let dossiers: string[];
  try {
    dossiers = readdirSync(runDir(), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => join(runDir(), e.name));
  } catch (e) {
    if (!isErrno(e, "ENOENT")) warnThrottled("[run-journal] sweep listing", e);
    return 0;
  }
  for (const d of dossiers) {
    try {
      for (const nom of readdirSync(d).filter((n) => n.endsWith(".jsonl"))) {
        const jl = join(d, nom);
        const fin = join(d, `${nom.slice(0, -6)}.end`);
        let expire: boolean;
        try {
          expire = existsSync(fin)
            ? now - statSync(fin).mtimeMs / 1000 > RETENTION_S
            : now - statSync(jl).mtimeMs / 1000 > ORPHAN_S;
        } catch (e) {
          if (!isErrno(e, "ENOENT")) warnThrottled("[run-journal] sweep stat", e);
          continue;
        }
        if (expire) {
          supprimer(jl);
          supprimer(fin);
          supprimer(join(d, `${nom.slice(0, -6)}.annonce`));
          supprimes += 1;
        }
      }
      if (!readdirSync(d).some((n) => n.endsWith(".jsonl"))) rmSync(d, { recursive: true, force: true });
    } catch (e) {
      if (!isErrno(e, "ENOENT")) warnThrottled("[run-journal] sweep directory", e);
      continue;
    }
  }
  return supprimes;
}
