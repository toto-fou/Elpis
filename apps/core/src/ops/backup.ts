// SPDX-License-Identifier: MIT
/** apps/core/src/ops/backup.ts — console backup archive (database, user_db, images, sandboxes, MCP, skins, skills) in the established backup format. */
import { randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdtempSync,
  openSync,
  read,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import type { BigIntStats } from "node:fs";
import path from "node:path";

import { bestEffort, realpathLenient, statIfPresent } from "@elpis/common";
import { config, configFile, inUserDb, safeSandboxName } from "@elpis/config";
import type { Base } from "@elpis/db";
import Database from "better-sqlite3";

import { logMetric } from "../loop/ports";
import { root as racineImages } from "../images/magasin";
import type { Journal } from "../journal";
import { LEGACY_MEMORY_SUBDIR, MEMORY_SUBDIR } from "../memory/portee";
import { cibleActive } from "./bascule";
import { errorLine, errorText, estErreurOs } from "./erreurs-os";
import {
  encryptionKeyPath,
  ErreurCheminBac,
  etatEcritureAudit,
  lireDossierBrut,
  ouvrirFeuille,
  parcourirSous,
  reglagesCoffreDeLEnvironnement,
  REPLI_CLE_COFFRE,
} from "@elpis/security";
import { AGENT_RUN_DIR, WORK_SUBDIR } from "@elpis/sandbox/shared";
import { transferer } from "./transfert";
import { EcrivainZip, ZIP64_LIMIT } from "./zip-disque";
import type { DateHeureZip } from "@elpis/common";

export const SCOPES = ["full", "db", "sandboxes"] as const;
export type BackupScope = (typeof SCOPES)[number];
export const DB_ANNEXES = ["-wal", "-shm", "-journal"] as const;
/** Files of `user_db/` that belong to this machine (secrets of its services and of its remote backup, set with `config.json`; state and caches made again). */
const HOST_ONLY: readonly string[] = [
  ".db_password",
  ".db_password.pending",
  ".db_maintenance",
  ".db_job.json",
  ".config_boot.json",
  ".session_secret",
  ".local_mcp_token",
  ".bootstrap_admin",
  ".tool_categories_cache.json",
  ".backup_ssh_key",
  ".backup_rsync_password",
  ".backup_known_hosts",
  ".backup_last_send.json",
];

/** Member of `user_db/`, named from inside it, that is neither backed up nor restored: a file of the machine, or a lock at its root (`*.lock`, `*.lock.rendu`, `*.lock.perime.*`). */
export function machineFile(rel: string): boolean {
  return !rel.includes("/") && (HOST_ONLY.includes(rel) || /\.lock(\.|$)/.test(rel));
}

/** Sub-folders of `user_db/` neither backed up nor restored: running state (logs, PIDs), `rag-cache` left by the removed RAG (drop it once no install keeps one), file history and browser relay authority (tool host only; the authority is created again when missing). */
export const RUNTIME_DIRS = ["logs", "run", "rag-cache", "file_history", "browser-relay-ca"] as const;
/** Data folders a setting can move: archived as `user_db/<name>/`, their default place, wherever the instance keeps them. */
export const MOVABLE_DIRS = { memory: "memoire", globalSkills: "global_skills" } as const;
const RELAY_DIR = ".elpis-relay";
const DL_SPOOL = ".dl_spool";
/** Tool host folders at the root of the sandboxes (relay, locks, preview cache): made again when needed, neither backed up nor restored. */
export const TOOL_HOST_DIRS: ReadonlySet<string> = new Set([
  RELAY_DIR,
  DL_SPOOL,
  ".write_locks",
  ".lifecycle_locks",
  ".office-cache",
]);
const BACKUP_INCOMPLETE_SUFFIX = "_incomplet";
const SCOPE_LABELS: Readonly<Record<string, string>> = {
  full: "complet",
  db: "db",
  sandboxes: "sandboxes",
};
const DATE_MIN: DateHeureZip = [1980, 1, 1, 0, 0, 0];
const DATE_MAX: DateHeureZip = [2107, 12, 31, 23, 59, 58];

/** Keys kept beside the database that its data needs (vault fallback, encryption key), each named and placed as the services read it: archived as `user_db/<name>`, restored there. */
export function dbKeyFiles(dbPath: string): [string, string][] {
  return [
    [REPLI_CLE_COFFRE, reglagesCoffreDeLEnvironnement({}, path.posix.dirname(dbPath)).repli],
    [".encryption_key", encryptionKeyPath(dbPath)],
  ];
}

export function isBackupScope(scope: unknown): scope is BackupScope {
  return typeof scope === "string" && (SCOPES as readonly string[]).includes(scope);
}

/** True if some data of the instance could not be read into this archive (`backup-warnings.txt` lists it). */
export function backupIncomplete(name: string): boolean {
  return name.endsWith(`${BACKUP_INCOMPLETE_SUFFIX}.zip`);
}

/** Accounts' /work, read and written by the tool host of each sandbox; without it, the /work is listed as not saved. */
export interface WorkPort {
  /** Members written under `arcroot`, omissions in `skipped`; false if the /work could not be read. */
  backUp(userId: number, arcroot: string, zip: EcrivainZip, skipped: string[]): Promise<boolean>;
  /** Pairs (entry, path under /work) written by the agent. */
  restore(
    userId: number,
    batch: readonly (readonly [string, string])[],
    readEntry: (entry: string) => Promise<Buffer>,
    restored: string[],
    errors: string[],
  ): Promise<void>;
}

const NO_AGENT = "agent_unavailable";

const noWorkPort: WorkPort = {
  backUp(_uid, arcroot, _zip, skipped) {
    skipped.push(`${arcroot} — ${NO_AGENT}: agent de sandbox indisponible : /work non sauvegardé`);
    return Promise.resolve(false);
  },
  restore(_uid, batch, _readEntry, _restored, errors) {
    for (const [entry] of batch) errors.push(`${entry}: ${NO_AGENT}`);
    return Promise.resolve();
  },
};

let workPort: WorkPort = noWorkPort;

/** Plugs in the access to the accounts' /work, or removes it with `null`. */
export function setWorkPort(port: WorkPort | null): void {
  workPort = port ?? noWorkPort;
}

export function getWorkPort(): WorkPort {
  return workPort;
}

function compareDates(a: DateHeureZip, b: DateHeureZip): number {
  for (let i = 0; i < 6; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
  return 0;
}

function localDate(seconds: number): DateHeureZip | null {
  const d = new Date(Math.floor(seconds) * 1000);
  if (Number.isNaN(d.getTime())) return null;
  return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()];
}

/** A file whose modification time is beyond what a calendar can hold: the backup is refused. */
export class BackupTimestampError extends Error {
  constructor() {
    super("timestamp out of range for platform time_t");
    this.name = "BackupTimestampError";
  }
}

/** Entry of the memory folder that holds an account's memory, `<account>/memory/`: the folder can be shared with other data, such as the sandboxes. */
function isMemory(rel: string, folder: boolean): boolean {
  const sub = rel.split("/")[1];
  return sub === undefined ? folder : sub === MEMORY_SUBDIR || sub === LEGACY_MEMORY_SUBDIR;
}

/** Local date of `t`, clamped to the range of the format (1980-2107). */
export function zipDate(seconds: number): DateHeureZip {
  const raw = localDate(seconds) ?? (seconds > 0 ? DATE_MAX : DATE_MIN);
  if (compareDates(raw, DATE_MIN) < 0) return DATE_MIN;
  return compareDates(raw, DATE_MAX) > 0 ? DATE_MAX : raw;
}

/** Modification date of a file: refused when out of the calendar's range; one before 1980 is refused by the zip writer. */
function strictDate(st: BigIntStats): DateHeureZip {
  const d = localDate(Number(st.mtimeNs) / 1e9);
  if (d === null) throw new BackupTimestampError();
  return d;
}

/** File `<prefix>XXXXXXXX<suffix>`, created 0600 and exclusive. */
export function createTemporary(folder: string, suffix: string, prefix = "tmp"): string {
  for (;;) {
    const file = path.join(
      folder,
      `${prefix}${randomBytes(6).toString("base64url").toLowerCase().replace(/-/g, "_")}${suffix}`,
    );
    try {
      closeSync(openSync(file, "wx", 0o600));
      return file;
    } catch (e) {
      if ((e as { code?: unknown }).code !== "EEXIST") throw e;
    }
  }
}

/** File read to its end in chunks of at most 1 MiB, each sized to what `size` (the stat size) leaves to read: a small file costs no 1 MiB buffer, one that grows past it is read by 64 KiB. */
async function* chunks(fd: number, size: number): AsyncGenerator<Buffer> {
  for (let left = size; ;) {
    const b = Buffer.allocUnsafe(left > 0 ? Math.min(1 << 20, left + 1) : 1 << 16);
    const n = await new Promise<number>((ok, fail) =>
      read(fd, b, 0, b.length, null, (e, count) => (e ? fail(e) : ok(count))),
    );
    if (n === 0) return;
    left -= n;
    yield b.subarray(0, n);
  }
}

/** True if the entry leads to a folder; any error counts as no. */
function leadsToFolder(p: string): boolean {
  return bestEffort("[backup] stat entry", () => statSync(p).isDirectory(), estErreurOs) ?? false;
}

function isLink(p: string): boolean {
  return bestEffort("[backup] lstat entry", () => lstatSync(p).isSymbolicLink(), estErreurOs) ?? false;
}

/** `p`, built under `root`, relative to it. */
function relative(root: string, p: string): string {
  return p.slice(root.length + 1);
}

/** SQLite's backup API, in a single step, into `dst` (already created 0600), then `journal_mode=DELETE`. */
async function snapshotSqlite(src: string, dst: string): Promise<void> {
  const source = new Database(src, { timeout: 30_000 });
  try {
    await source.backup(dst, { progress: () => 0x7fffffff });
    const copy = new Database(dst);
    try {
      copy.pragma("journal_mode = DELETE");
    } finally {
      copy.close();
    }
  } finally {
    source.close();
  }
}

/** Sandbox folder → account; empty if the accounts cannot be read. */
export async function accountsOfSandboxes(base: Base, journal?: Journal): Promise<Map<string, number>> {
  try {
    const rows = await base.valeurs<[unknown, unknown]>(
      "SELECT id, username FROM users ORDER BY username ASC",
    );
    return new Map(
      rows.map(([id, name]) => [safeSandboxName(name === null ? null : String(name)), Number(id)]),
    );
  } catch (e) {
    journal?.warn({ err: e }, "[backup] comptes illisibles : aucun /work par l'agent");
    return new Map();
  }
}

/** Temporary files and folders of the backups in progress (archive, database snapshot), for a stop by signal. */
const temporaries = new Set<string>();

/** Removes the temporaries of in-progress backups (Ctrl+C of `./elpis backup`). */
export function removeTemporaries(): void {
  for (const t of temporaries) rmSync(t, { recursive: true, force: true });
  temporaries.clear();
}

/** Where a backup is built, archive and database snapshot: `$TMPDIR` when set, else `/var/tmp`, on disk; `/tmp` may be memory (tmpfs), charged to the service. */
export function buildFolder(): string {
  return process.env["TMPDIR"] || "/var/tmp";
}

/** How far a backup has got: the part being saved, members written, source bytes read. */
export interface BackupProgress {
  readonly step: string;
  readonly files: number;
  readonly bytes: number;
}

interface BackupOptions {
  /** Where the archive is built (default: `buildFolder()`); it is removed from there on failure. */
  readonly folder?: string;
  /** Stops the build between two chunks; the archive is removed and the abort reason thrown. */
  readonly signal?: AbortSignal;
  /** Called at each part and each chunk read. */
  readonly onProgress?: (p: BackupProgress) => void;
  readonly journal?: Journal;
  /** Clock in seconds (tests). */
  readonly now?: () => number;
  /** Security journal archived with the full backup (default: `backup.include_audit`, true). */
  readonly includeAudit?: boolean;
}

/** Builds the archive of `scope`; returns its file (0600) and its download name. */
export async function makeBackupZip(
  base: Base,
  scope: BackupScope,
  options: BackupOptions = {},
): Promise<{ file: string; name: string }> {
  const file = createTemporary(options.folder ?? buildFolder(), ".zip");
  temporaries.add(file);
  try {
    return await build(base, scope, file, options);
  } catch (e) {
    rmSync(file, { force: true });
    throw e;
  } finally {
    temporaries.delete(file);
  }
}

async function build(
  base: Base,
  scope: BackupScope,
  file: string,
  options: BackupOptions,
): Promise<{ file: string; name: string }> {
  const now = options.now ?? (() => Date.now() / 1000);
  const journal = options.journal;
  const ts = Math.trunc(now());
  const skipped: string[] = [];
  const missedWork: string[] = [];
  let dbOk = false;
  let part = "";
  const signal = options.signal;
  const reportProgress = (): void =>
    options.onProgress?.({ step: part, files: zip.noms.length, bytes: zip.octetsLus });
  const zip: EcrivainZip = await EcrivainZip.ouvrir(file, {
    ...(signal ? { signal } : {}),
    progres: reportProgress,
  });
  /** Next part of the archive: checks the abort, then reports it. */
  const startPart = (name: string): void => {
    signal?.throwIfAborted();
    part = name;
    reportProgress();
  };

  const critical: string[] = [];
  let criticalMissed = false;
  const note = (place: string, text: string, isCritical = true): void => {
    skipped.push(`${place} — ${text}`);
    if (
      isCritical &&
      critical.some((r) => place === r || place.startsWith(`${r}/`) || place.startsWith(`${r} `))
    )
      criticalMissed = true;
  };
  const noteError = (place: string, e: unknown): void => {
    if ((e as { code?: unknown }).code === "ENOENT") return;
    note(place, errorLine(e));
  };

  /** One file written to the archive (a link is followed; `noLink`: opened with O_NOFOLLOW, a link is listed and never read); a special file, a dead link or an unreadable file is listed. */
  const writeFile = async (abs: string, arcname: string, noLink = false): Promise<void> => {
    let st: BigIntStats | null;
    let fd: number;
    let dateTime: DateHeureZip;
    if (noLink) {
      try {
        fd = openSync(abs, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      } catch (e) {
        if (!estErreurOs(e)) throw e;
        if ((e as { code?: unknown }).code === "ELOOP")
          note(
            abs,
            statIfPresent(abs) === undefined ? "fichier spécial ou lien mort" : "lien symbolique, non suivi",
            false,
          );
        else noteError(abs, e);
        return;
      }
      st = fstatSync(fd, { bigint: true });
      if (!st.isFile()) {
        closeSync(fd);
        skipped.push(`${abs} — fichier spécial ou lien mort`);
        return;
      }
      try {
        dateTime = strictDate(st);
      } catch (e) {
        closeSync(fd);
        throw e;
      }
    } else {
      try {
        const found = statIfPresent(abs);
        st = found?.isFile() ? found : null;
      } catch (e) {
        if (!estErreurOs(e)) throw e;
        noteError(abs, e);
        return;
      }
      if (st === null) {
        skipped.push(`${abs} — fichier spécial ou lien mort`);
        return;
      }
      dateTime = strictDate(st);
      try {
        fd = openSync(abs, "r");
      } catch (e) {
        if (!estErreurOs(e)) throw e;
        noteError(abs, e);
        return;
      }
    }
    try {
      await zip.ajouterFlux(
        {
          nom: arcname,
          dateHeure: dateTime,
          attributsExternes: Number(st.mode & 0xffffn) * 0x10000,
          tailleAnnoncee: Number(st.size),
        },
        chunks(fd, Number(st.size)),
      );
    } catch (e) {
      if (!estErreurOs(e)) throw e;
      noteError(abs, e);
    } finally {
      closeSync(fd);
    }
  };

  /** A single file, or a walked tree: links to folders are not entered; `noLink`: links to files are not followed; `take`: the entries wanted, by path under `p`. */
  const addPath = async (
    p: string,
    arcroot: string,
    excluded: ReadonlySet<string> | null = null,
    take: ((rel: string, folder: boolean) => boolean) | null = null,
    noLink = false,
  ): Promise<void> => {
    const found = statIfPresent(p);
    if (found === undefined) return;
    if (found.isFile()) {
      await writeFile(p, `${arcroot}/${path.basename(p)}`);
      return;
    }
    const stack = [p];
    while (stack.length) {
      const top = stack.pop() as string;
      let entries;
      try {
        entries = lireDossierBrut(top);
      } catch (e) {
        if (!estErreurOs(e)) throw e;
        noteError(top, e);
        continue;
      }
      const folders: string[] = [];
      const plainFiles: { name: string; link: boolean }[] = [];
      for (const e of entries) {
        const folder = e.lien ? leadsToFolder(`${top}/${e.name}`) : e.dossier;
        if (take && !take(relative(p, `${top}/${e.name}`), folder)) continue;
        if (folder) folders.push(e.name);
        else plainFiles.push({ name: e.name, link: e.lien });
      }
      let realTop: string | null = null;
      for (const f of plainFiles) {
        const abs = `${top}/${f.name}`;
        // Real path of a plain file: its folder's, resolved once, plus its name; a link is resolved on its own.
        const real = (): string =>
          f.link ? realpathLenient(abs) : `${(realTop ??= realpathLenient(top))}/${f.name}`;
        if (excluded && excluded.has(real())) continue;
        await writeFile(abs, `${arcroot}/${relative(p, abs)}`, noLink);
      }
      for (const d of folders.toReversed())
        if (!isLink(`${top}/${d}`) && !excluded?.has(`${(realTop ??= realpathLenient(top))}/${d}`))
          stack.push(`${top}/${d}`);
    }
  };

  /** Folder `dir` of the instance archived as `user_db/<name>/`; a link in its usual place, which the services write, is never followed, set before the settings resolved it or since. */
  const addMovable = async (dir: string, name: string, userDb: string): Promise<void> => {
    const usual = path.posix.join(userDb, name);
    const inPlace = dir === path.posix.join(realpathLenient(userDb), name);
    if (isLink(usual) && (inPlace || realpathLenient(usual) === dir)) {
      note(usual, "lien symbolique, non suivi");
      return;
    }
    if (!inPlace && statIfPresent(usual) !== undefined)
      skipped.push(`${usual} — ancien dossier, remplacé par ${dir} : non sauvegardé`);
    critical.push(dir);
    await addPath(dir, `user_db/${name}`, null, name === MOVABLE_DIRS.memory ? isMemory : null, true);
  };

  /** Open file streamed into the archive: date clamped, mode kept. */
  const copyOpen = async (arcname: string, fd: number): Promise<void> => {
    const st = fstatSync(fd, { bigint: true });
    await zip.ajouterFlux(
      {
        nom: arcname,
        dateHeure: zipDate(Number(st.mtimeNs) / 1e9),
        attributsExternes: Number(st.mode & 0xffffn) * 0x10000,
        forceZip64: Number(st.size) >= ZIP64_LIMIT,
      },
      chunks(fd, Number(st.size)),
    );
  };

  /** The host's part read by descriptors without following a link, each account's /work by the tool host. */
  const addSandboxes = async (p: string, arcroot: string): Promise<void> => {
    if (!statIfPresent(p)?.isDirectory()) return;
    const workOwners: string[] = [];
    try {
      for (const d of parcourirSous(p)) {
        if (!d.relDir) d.dossiers = d.dossiers.filter((x) => !TOOL_HOST_DIRS.has(x));
        if (d.relDir && !d.relDir.includes("/")) {
          for (const x of [WORK_SUBDIR, AGENT_RUN_DIR]) {
            const i = d.dossiers.indexOf(x);
            if (i < 0) continue;
            d.dossiers.splice(i, 1);
            if (x === WORK_SUBDIR) workOwners.push(d.relDir);
          }
        }
        for (const name of d.fichiers) {
          const rel = d.relDir ? `${d.relDir}/${name}` : name;
          try {
            const fd = ouvrirFeuille(d.fd, name);
            try {
              await copyOpen(`${arcroot}/${rel}`, fd);
            } finally {
              closeSync(fd);
            }
          } catch (e) {
            if (!estErreurOs(e) && !(e instanceof ErreurCheminBac)) throw e;
            noteError(path.posix.join(p, rel), e);
          }
        }
      }
    } catch (e) {
      if (!estErreurOs(e) && !(e instanceof ErreurCheminBac)) throw e;
      noteError(p, e);
    }
    const accounts = workOwners.length ? await accountsOfSandboxes(base, journal) : new Map<string, number>();
    if (workOwners.length && accounts.size === 0) missedWork.push(...workOwners);
    for (const name of workOwners) {
      startPart(`/work de ${name}`);
      const uid = accounts.get(name);
      if (uid === undefined) {
        skipped.push(`${path.posix.join(p, name, WORK_SUBDIR)} — compte inconnu : /work non sauvegardé`);
      } else if (!(await workPort.backUp(uid, `${arcroot}/${name}/${WORK_SUBDIR}`, zip, skipped))) {
        signal?.throwIfAborted();
        missedWork.push(name);
      }
    }
  };

  try {
    if (scope === "full" || scope === "db") {
      startPart("base de données");
      const dbFile = config.DB_PATH;
      const dbName = path.basename(dbFile);
      if (config.DB_BACKEND !== "sqlite") {
        const snapdir = mkdtempSync(path.join(buildFolder(), "tmp"));
        temporaries.add(snapdir);
        const snap = path.join(snapdir, dbName);
        try {
          const report = await transferer(
            cibleActive(),
            { backend: "sqlite", path: snap },
            journal ? { journal } : {},
          );
          if (report["ok"] !== true) {
            const mismatches = Array.isArray(report["mismatches"]) ? report["mismatches"].map(String) : [];
            throw new Error(mismatches.join("; ") || "vérification");
          }
          await writeFile(snap, `db/${dbName}`);
          dbOk = zip.noms.includes(`db/${dbName}`);
        } catch (e) {
          skipped.push(`base ${config.DB_BACKEND} — instantané impossible : ${errorText(e)}`);
        } finally {
          rmSync(snapdir, { recursive: true, force: true });
          temporaries.delete(snapdir);
        }
      } else if (statIfPresent(dbFile) !== undefined) {
        const snap = createTemporary(buildFolder(), ".db");
        for (const s of ["", ...DB_ANNEXES]) temporaries.add(snap + s);
        try {
          await snapshotSqlite(dbFile, snap);
          await writeFile(snap, `db/${dbName}`);
          dbOk = zip.noms.includes(`db/${dbName}`);
        } catch (e) {
          if (!(e instanceof Database.SqliteError)) throw e;
          skipped.push(`${dbFile} — instantané impossible : ${e.message}`);
        } finally {
          for (const s of ["", ...DB_ANNEXES]) {
            rmSync(snap + s, { force: true });
            temporaries.delete(snap + s);
          }
        }
      }
      const userDb = inUserDb();
      if (statIfPresent(userDb) !== undefined) {
        const real = realpathLenient(dbFile);
        const parent = path.dirname(real);
        const excluded = new Set<string>(["", ...DB_ANNEXES].map((s) => real + s));
        const realUserDb = realpathLenient(userDb);
        for (const n of HOST_ONLY) excluded.add(path.posix.join(realUserDb, n));
        const movable = [
          [config.MEMORY_DIR, MOVABLE_DIRS.memory],
          [config.SKILLS_DIR, MOVABLE_DIRS.globalSkills],
        ] as const;
        for (const [dir, name] of movable)
          excluded.add(path.posix.join(realUserDb, name)).add(realpathLenient(dir));
        if (statIfPresent(parent) !== undefined) {
          const siblings =
            bestEffort("[backup] list sibling folders", () => readdirSync(parent), estErreurOs) ?? [];
          const name = path.basename(real);
          for (const v of siblings)
            if (v.startsWith(`${name}.bak-`) || v.startsWith(`${name}.new-`))
              excluded.add(realpathLenient(path.posix.join(parent, v)));
        }
        // The services write user_db/: a link to a file is never followed there, it would bring a file from outside into the archive.
        critical.push(userDb);
        startPart("user_db");
        for (const [name, live] of dbKeyFiles(dbFile)) {
          const former = path.posix.join(realUserDb, name);
          const liveReal = realpathLenient(live);
          excluded.add(former).add(liveReal);
          if (realpathLenient(former) !== liveReal && statIfPresent(former) !== undefined)
            skipped.push(`${former} — ancienne clé, remplacée par ${live} : non sauvegardée`);
          critical.push(live);
          await writeFile(live, `user_db/${name}`, true);
        }
        const kept = (rel: string, folder: boolean): boolean =>
          folder ? !(RUNTIME_DIRS as readonly string[]).includes(rel) : !machineFile(rel);
        await addPath(userDb, "user_db", excluded, kept, true);
        for (const [dir, name] of movable) await addMovable(dir, name, userDb);
      }
      const images = racineImages();
      const insideUserDb =
        bestEffort(
          "[backup] resolve images folder",
          () => {
            const r = realpathLenient(images);
            const u = realpathLenient(userDb);
            return r === u || r.startsWith(`${u}/`);
          },
          estErreurOs,
        ) ?? false;
      if (statIfPresent(images)?.isDirectory() && !insideUserDb) {
        startPart("images générées");
        await addPath(images, "generated_images");
      }
    }
    if (scope === "full" || scope === "sandboxes") {
      startPart("bacs");
      await addSandboxes(config.SANDBOX_DIR, "sandboxes");
    }
    if (scope === "full") {
      startPart("apparences");
      await addPath(config.SKINS_DIR, "user_skins");
      startPart("compétences");
      await addPath(config.USER_SKILLS_DIR, "user_skills");
      // The security journal goes with the full backup and is never restored over the one in use.
      if (options.includeAudit ?? configFile().backup.include_audit) {
        const auditFolder = etatEcritureAudit().dossier;
        startPart("journal de sécurité");
        try {
          critical.push(auditFolder);
          if (statIfPresent(auditFolder) !== undefined) readdirSync(auditFolder);
          await addPath(auditFolder, "audit");
        } catch (e) {
          signal?.throwIfAborted();
          noteError(`${auditFolder} (journal de sécurité)`, e);
        }
      }
    }
    startPart("fin de l'archive");
    if (skipped.length) {
      journal?.warn(
        `[backup] ${skipped.length} entrée(s) ignorée(s) (voir backup-warnings.txt dans l'archive)`,
      );
      await zip.ecrireTexte(
        "backup-warnings.txt",
        `Fichiers ignorés (illisibles depuis l'hôte) :\n${skipped.join("\n")}\n`,
        zipDate(now()),
      );
    }
  } catch (e) {
    await zip.abandonner();
    throw e;
  }
  await zip.fermer();

  const label = SCOPE_LABELS[scope] ?? scope;
  if ((scope === "full" || scope === "db") && !dbOk) return { file, name: `backup_${label}_${ts}.zip` };
  if (missedWork.length || criticalMissed) {
    if (missedWork.length)
      journal?.warn(
        `[backup] /work non sauvegardé pour ${missedWork.length} compte(s) : ${missedWork.slice(0, 20).join(", ")}`,
      );
    if (criticalMissed)
      journal?.warn(
        "[backup] des fichiers de user_db ou du journal de sécurité n'ont pas pu être lus : archive incomplète",
      );
    logMetric("backup_incomplete", 1, { scope, accounts: missedWork.length });
    return { file, name: `backup_${label}_${ts}${BACKUP_INCOMPLETE_SUFFIX}.zip` };
  }
  logMetric("backup_created", 1, { scope, skipped: skipped.length, bytes: statSync(file).size });
  return { file, name: `backup_${label}_${ts}.zip` };
}
