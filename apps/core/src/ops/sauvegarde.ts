// SPDX-License-Identifier: MIT
/** apps/core/src/ops/sauvegarde.ts — console backup archive (database, user_db, images, sandboxes, MCP, skins, skills) in the established backup format. */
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
import { config, configFile, safeSandboxName } from "@elpis/config";
import type { Base } from "@elpis/db";
import Database from "better-sqlite3";

import { logMetric } from "../loop/ports";
import { root as racineImages } from "../images/magasin";
import type { Journal } from "../journal";
import { LEGACY_MEMORY_SUBDIR, MEMORY_SUBDIR } from "../memory/portee";
import { cibleActive } from "./bascule";
import { errorLine, errorText, estErreurOs } from "./erreurs-os";
import {
  ErreurCheminBac,
  etatEcritureAudit,
  lireDossierBrut,
  ouvrirFeuille,
  parcourirSous,
} from "@elpis/security";
import { transferer } from "./transfert";
import { EcrivainZip, ZIP64_LIMIT } from "./zip-disque";
import type { DateHeureZip } from "@elpis/common";

export const SCOPES = ["full", "db", "sandboxes", "mcp"] as const;
export type Portee = (typeof SCOPES)[number];
export const DB_ANNEXES = ["-wal", "-shm", "-journal"] as const;
/** Fichiers de `user_db/` propres à l'hôte : ni sauvegardés ni restaurés. */
export const HOST_ONLY = [
  ".db_password",
  ".db_password.pending",
  ".db_maintenance",
  ".db_job.json",
  ".config_boot.json",
  ".backup_send.lock",
  ".backup_send.lock.reprise",
] as const;
/** Sub-folders of `user_db/` neither backed up nor restored: running state (logs, PIDs), `rag-cache` left by the removed RAG (drop it once no install keeps one), file history and browser relay authority (tool host only; the authority is created again when missing). */
export const RUNTIME_DIRS = ["logs", "run", "rag-cache", "file_history", "browser-relay-ca"] as const;
/** Data folders a setting can move: archived as `user_db/<name>/`, their default place, wherever the instance keeps them. */
export const MOVABLE_DIRS = { memory: "memoire", globalSkills: "global_skills" } as const;
export const WORK_SUBDIR = "work";
export const AGENT_RUN_DIR = ".elpis-agent";
const RELAY_DIR = ".elpis-relay";
const DL_SPOOL = ".dl_spool";
/** Dossiers de la racine des bacs propres à l'hôte d'outils (relais, verrous, cache des aperçus) : régénérés, jamais sauvegardés ni restaurés. */
export const HORS_SAUVEGARDE: ReadonlySet<string> = new Set([
  RELAY_DIR,
  DL_SPOOL,
  ".write_locks",
  ".lifecycle_locks",
  ".office-cache",
]);
const BACKUP_INCOMPLETE_SUFFIX = "_incomplet";
const LIBELLES: Readonly<Record<string, string>> = {
  full: "complet",
  db: "db",
  sandboxes: "sandboxes",
  mcp: "mcp",
};
const DATE_MIN: DateHeureZip = [1980, 1, 1, 0, 0, 0];
const DATE_MAX: DateHeureZip = [2107, 12, 31, 23, 59, 58];

export function estPortee(scope: unknown): scope is Portee {
  return typeof scope === "string" && (SCOPES as readonly string[]).includes(scope);
}

/** True if some data of the instance could not be read into this archive (`backup-warnings.txt` lists it). */
export function backupIncomplete(nom: string): boolean {
  return nom.endsWith(`${BACKUP_INCOMPLETE_SUFFIX}.zip`);
}

/** /work des comptes, lu et écrit par l'hôte d'outils de chaque sandbox ; absent, le /work est signalé non sauvegardé. */
export interface PortTravail {
  /** `_zip_work` : membres écrits sous `arcroot`, omissions dans `skipped` ; faux si le /work n'a pas pu être lu. */
  sauvegarder(userId: number, arcroot: string, zip: EcrivainZip, skipped: string[]): Promise<boolean>;
  /** `_restaurer_work` : couples (entrée, chemin sous /work) écrits par l'agent. */
  restaurer(
    userId: number,
    lot: readonly (readonly [string, string])[],
    lire: (entree: string) => Promise<Buffer>,
    restored: string[],
    errors: string[],
  ): Promise<void>;
}

const AGENT_ABSENT = "agent_unavailable";

const travailAbsent: PortTravail = {
  sauvegarder(_uid, arcroot, _zip, skipped) {
    skipped.push(`${arcroot} — ${AGENT_ABSENT}: agent de sandbox indisponible : /work non sauvegardé`);
    return Promise.resolve(false);
  },
  restaurer(_uid, lot, _lire, _restored, errors) {
    for (const [entree] of lot) errors.push(`${entree}: ${AGENT_ABSENT}`);
    return Promise.resolve();
  },
};

let travail: PortTravail = travailAbsent;

/** Branche (ou retire avec `null`) l'accès au /work des comptes. */
export function brancherTravail(port: PortTravail | null): void {
  travail = port ?? travailAbsent;
}

export function portTravail(): PortTravail {
  return travail;
}

function comparerDates(a: DateHeureZip, b: DateHeureZip): number {
  for (let i = 0; i < 6; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
  return 0;
}

function dateLocale(secondes: number): DateHeureZip | null {
  const d = new Date(Math.floor(secondes) * 1000);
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

/** `_date_zip` : `time.localtime(t)[:6]` bornée à la plage du format (1980-2107). */
export function dateZip(secondes: number): DateHeureZip {
  const brut = dateLocale(secondes) ?? (secondes > 0 ? DATE_MAX : DATE_MIN);
  if (comparerDates(brut, DATE_MIN) < 0) return DATE_MIN;
  return comparerDates(brut, DATE_MAX) > 0 ? DATE_MAX : brut;
}

/** `ZipInfo.from_file` strict : date avant 1980 (ValueError) ou hors de portée refusée, comme `zf.write`. */
function dateStricte(st: BigIntStats): DateHeureZip {
  const d = dateLocale(Number(st.mtimeNs) / 1e9);
  if (d === null) throw new BackupTimestampError();
  return d;
}

/** Fichier `<préfixe>XXXXXXXX<suffixe>` créé 0600 en exclusif (`tempfile.mkstemp`). */
export function creerTemporaire(dossier: string, suffixe: string, prefixe = "tmp"): string {
  for (;;) {
    const chemin = path.join(
      dossier,
      `${prefixe}${randomBytes(6).toString("base64url").toLowerCase().replace(/-/g, "_")}${suffixe}`,
    );
    try {
      closeSync(openSync(chemin, "wx", 0o600));
      return chemin;
    } catch (e) {
      if ((e as { code?: unknown }).code !== "EEXIST") throw e;
    }
  }
}

/** File read to its end in chunks of at most 1 MiB, each sized to what `taille` (the stat size) leaves to read: a small file costs no 1 MiB buffer, one that grows past it is read by 64 KiB. */
async function* morceaux(fd: number, taille: number): AsyncGenerator<Buffer> {
  for (let reste = taille; ;) {
    const b = Buffer.allocUnsafe(reste > 0 ? Math.min(1 << 20, reste + 1) : 1 << 16);
    const n = await new Promise<number>((ok, ko) =>
      read(fd, b, 0, b.length, null, (e, lu) => (e ? ko(e) : ok(lu))),
    );
    if (n === 0) return;
    reste -= n;
    yield b.subarray(0, n);
  }
}

/** `entry.is_dir()` d'`os.walk` : toute erreur vaut faux. */
function versDossier(p: string): boolean {
  return bestEffort("[backup] stat entry", () => statSync(p).isDirectory(), estErreurOs) ?? false;
}

function estLien(p: string): boolean {
  return bestEffort("[backup] lstat entry", () => lstatSync(p).isSymbolicLink(), estErreurOs) ?? false;
}

/** `str(Path(p).relative_to(racine))` pour un chemin construit sous `racine`. */
function relatif(racine: string, p: string): string {
  return p.slice(racine.length + 1);
}

/** `_snapshot_sqlite` : API de sauvegarde de SQLite d'un seul pas vers `dst` (déjà créé 0600), puis `journal_mode=DELETE`. */
async function instantaneSqlite(src: string, dst: string): Promise<void> {
  const source = new Database(src, { timeout: 30_000 });
  try {
    await source.backup(dst, { progress: () => 0x7fffffff });
    const cible = new Database(dst);
    try {
      cible.pragma("journal_mode = DELETE");
    } finally {
      cible.close();
    }
  } finally {
    source.close();
  }
}

/** `_comptes_des_sandboxes` : dossier de sandbox → compte ; vide si la base des comptes est illisible. */
export async function comptesDesSandboxes(base: Base, journal?: Journal): Promise<Map<string, number>> {
  try {
    const lignes = await base.valeurs<[unknown, unknown]>(
      "SELECT id, username FROM users ORDER BY username ASC",
    );
    return new Map(
      lignes.map(([id, nom]) => [safeSandboxName(nom === null ? null : String(nom)), Number(id)]),
    );
  } catch (e) {
    journal?.warn({ err: e }, "[backup] comptes illisibles : aucun /work par l'agent");
    return new Map();
  }
}

/** Fichiers et dossiers temporaires des sauvegardes en cours (archive, instantané de la base), pour un arrêt par signal. */
const temporaires = new Set<string>();

/** Removes the temporaries of in-progress backups (Ctrl+C of `./elpis backup`). */
export function nettoyerTemporaires(): void {
  for (const t of temporaires) rmSync(t, { recursive: true, force: true });
  temporaires.clear();
}

/** Where a backup is built, archive and database snapshot: `$TMPDIR` when set, else `/var/tmp`, on disk; `/tmp` may be memory (tmpfs), charged to the service. */
export function dossierConstruction(): string {
  return process.env["TMPDIR"] || "/var/tmp";
}

/** How far a backup has got: the part being saved, members written, source bytes read. */
export interface ProgresSauvegarde {
  readonly step: string;
  readonly files: number;
  readonly bytes: number;
}

interface OptionsSauvegarde {
  /** Dossier de construction (défaut : `dossierConstruction()`) ; l'archive y est supprimée en cas d'échec. */
  readonly dossier?: string;
  /** Stops the build between two chunks; the archive is removed and the abort reason thrown. */
  readonly signal?: AbortSignal;
  /** Called at each part and each chunk read. */
  readonly progression?: (p: ProgresSauvegarde) => void;
  readonly journal?: Journal;
  /** Horloge en secondes (tests). */
  readonly maintenant?: () => number;
  /** Journal de sécurité archivé avec la sauvegarde complète (défaut : `backup.include_audit`, vrai). */
  readonly inclureAudit?: boolean;
}

/** `_make_backup_zip` : construit l'archive de `scope` ; rend son chemin (0600) et son nom de téléchargement. */
export async function makeBackupZip(
  base: Base,
  scope: Portee,
  options: OptionsSauvegarde = {},
): Promise<{ chemin: string; nom: string }> {
  const chemin = creerTemporaire(options.dossier ?? dossierConstruction(), ".zip");
  temporaires.add(chemin);
  try {
    return await construire(base, scope, chemin, options);
  } catch (e) {
    rmSync(chemin, { force: true });
    throw e;
  } finally {
    temporaires.delete(chemin);
  }
}

async function construire(
  base: Base,
  scope: Portee,
  chemin: string,
  options: OptionsSauvegarde,
): Promise<{ chemin: string; nom: string }> {
  const maintenant = options.maintenant ?? (() => Date.now() / 1000);
  const journal = options.journal;
  const ts = Math.trunc(maintenant());
  const skipped: string[] = [];
  const travauxManques: string[] = [];
  let dbOk = false;
  let etape = "";
  const signal = options.signal;
  const progres = (): void =>
    options.progression?.({ step: etape, files: zip.noms.length, bytes: zip.octetsLus });
  const zip: EcrivainZip = await EcrivainZip.ouvrir(chemin, {
    ...(signal ? { signal } : {}),
    progres,
  });
  /** Next part of the archive: checks the abort, then reports it. */
  const partie = (nom: string): void => {
    signal?.throwIfAborted();
    etape = nom;
    progres();
  };

  const critiques: string[] = [];
  let critiqueManquee = false;
  const consigner = (lieu: string, texte: string, critique = true): void => {
    skipped.push(`${lieu} — ${texte}`);
    if (critique && critiques.some((r) => lieu === r || lieu.startsWith(`${r}/`) || lieu.startsWith(`${r} `)))
      critiqueManquee = true;
  };
  const signaler = (lieu: string, e: unknown): void => {
    if ((e as { code?: unknown }).code === "ENOENT") return;
    consigner(lieu, errorLine(e));
  };

  /** `_safe_write` : `zf.write` du fichier (lien suivi ; sansLien : ouvert en O_NOFOLLOW, un lien consigné et jamais lu) ; fichier spécial, lien mort ou illisible consigné. */
  const ecrireFichier = async (abs: string, arcname: string, sansLien = false): Promise<void> => {
    let st: BigIntStats | null;
    let fd: number;
    let dateHeure: DateHeureZip;
    if (sansLien) {
      try {
        fd = openSync(abs, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      } catch (e) {
        if (!estErreurOs(e)) throw e;
        if ((e as { code?: unknown }).code === "ELOOP")
          consigner(
            abs,
            statIfPresent(abs) === undefined ? "fichier spécial ou lien mort" : "lien symbolique, non suivi",
            false,
          );
        else signaler(abs, e);
        return;
      }
      st = fstatSync(fd, { bigint: true });
      if (!st.isFile()) {
        closeSync(fd);
        skipped.push(`${abs} — fichier spécial ou lien mort`);
        return;
      }
      try {
        dateHeure = dateStricte(st);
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
        signaler(abs, e);
        return;
      }
      if (st === null) {
        skipped.push(`${abs} — fichier spécial ou lien mort`);
        return;
      }
      dateHeure = dateStricte(st);
      try {
        fd = openSync(abs, "r");
      } catch (e) {
        if (!estErreurOs(e)) throw e;
        signaler(abs, e);
        return;
      }
    }
    try {
      await zip.ajouterFlux(
        {
          nom: arcname,
          dateHeure,
          attributsExternes: Number(st.mode & 0xffffn) * 0x10000,
          tailleAnnoncee: Number(st.size),
        },
        morceaux(fd, Number(st.size)),
      );
    } catch (e) {
      if (!estErreurOs(e)) throw e;
      signaler(abs, e);
    } finally {
      closeSync(fd);
    }
  };

  /** A single file, or a walked tree: links to folders are not entered; `sansLien`: links to files are not followed; `take`: the entries wanted, by path under `p`. */
  const ajouterChemin = async (
    p: string,
    arcroot: string,
    exclus: ReadonlySet<string> | null = null,
    take: ((rel: string, folder: boolean) => boolean) | null = null,
    sansLien = false,
  ): Promise<void> => {
    const found = statIfPresent(p);
    if (found === undefined) return;
    if (found.isFile()) {
      await ecrireFichier(p, `${arcroot}/${path.basename(p)}`);
      return;
    }
    const pile = [p];
    while (pile.length) {
      const top = pile.pop() as string;
      let entrees;
      try {
        entrees = lireDossierBrut(top);
      } catch (e) {
        if (!estErreurOs(e)) throw e;
        signaler(top, e);
        continue;
      }
      const dossiers: string[] = [];
      const fichiers: { nom: string; lien: boolean }[] = [];
      for (const e of entrees) {
        const dossier = e.lien ? versDossier(`${top}/${e.name}`) : e.dossier;
        if (take && !take(relatif(p, `${top}/${e.name}`), dossier)) continue;
        if (dossier) dossiers.push(e.name);
        else fichiers.push({ nom: e.name, lien: e.lien });
      }
      let reelTop: string | null = null;
      for (const f of fichiers) {
        const abs = `${top}/${f.nom}`;
        // Real path of a plain file: its folder's, resolved once, plus its name; a link is resolved on its own.
        const reel = (): string =>
          f.lien ? realpathLenient(abs) : `${(reelTop ??= realpathLenient(top))}/${f.nom}`;
        if (exclus && exclus.has(reel())) continue;
        await ecrireFichier(abs, `${arcroot}/${relatif(p, abs)}`, sansLien);
      }
      for (const d of dossiers.toReversed())
        if (!estLien(`${top}/${d}`) && !exclus?.has(`${(reelTop ??= realpathLenient(top))}/${d}`))
          pile.push(`${top}/${d}`);
    }
  };

  /** Folder `dir` of the instance archived as `user_db/<name>/`; a link in its usual place, which the services write, is never followed, set before the settings resolved it or since. */
  const addMovable = async (dir: string, name: string, userDb: string): Promise<void> => {
    const usual = path.posix.join(userDb, name);
    const inPlace = dir === path.posix.join(realpathLenient(userDb), name);
    if (estLien(usual) && (inPlace || realpathLenient(usual) === dir)) {
      consigner(usual, "lien symbolique, non suivi");
      return;
    }
    if (!inPlace && statIfPresent(usual) !== undefined)
      skipped.push(`${usual} — ancien dossier, remplacé par ${dir} : non sauvegardé`);
    critiques.push(dir);
    await ajouterChemin(dir, `user_db/${name}`, null, name === MOVABLE_DIRS.memory ? isMemory : null, true);
  };

  /** `_zip_copy` : fichier ouvert copié en flux, date bornée, mode conservé. */
  const copierOuvert = async (arcname: string, fd: number): Promise<void> => {
    const st = fstatSync(fd, { bigint: true });
    await zip.ajouterFlux(
      {
        nom: arcname,
        dateHeure: dateZip(Number(st.mtimeNs) / 1e9),
        attributsExternes: Number(st.mode & 0xffffn) * 0x10000,
        forceZip64: Number(st.size) >= ZIP64_LIMIT,
      },
      morceaux(fd, Number(st.size)),
    );
  };

  /** `_add_sandboxes` : partie de l'hôte lue par descripteurs sans suivre de lien, /work de chaque compte par l'hôte d'outils. */
  const ajouterSandboxes = async (p: string, arcroot: string): Promise<void> => {
    if (!statIfPresent(p)?.isDirectory()) return;
    const travaux: string[] = [];
    try {
      for (const d of parcourirSous(p)) {
        if (!d.relDir) d.dossiers = d.dossiers.filter((x) => !HORS_SAUVEGARDE.has(x));
        if (d.relDir && !d.relDir.includes("/")) {
          for (const x of [WORK_SUBDIR, AGENT_RUN_DIR]) {
            const i = d.dossiers.indexOf(x);
            if (i < 0) continue;
            d.dossiers.splice(i, 1);
            if (x === WORK_SUBDIR) travaux.push(d.relDir);
          }
        }
        for (const nom of d.fichiers) {
          const rel = d.relDir ? `${d.relDir}/${nom}` : nom;
          try {
            const fd = ouvrirFeuille(d.fd, nom);
            try {
              await copierOuvert(`${arcroot}/${rel}`, fd);
            } finally {
              closeSync(fd);
            }
          } catch (e) {
            if (!estErreurOs(e) && !(e instanceof ErreurCheminBac)) throw e;
            signaler(path.posix.join(p, rel), e);
          }
        }
      }
    } catch (e) {
      if (!estErreurOs(e) && !(e instanceof ErreurCheminBac)) throw e;
      signaler(p, e);
    }
    const comptes = travaux.length ? await comptesDesSandboxes(base, journal) : new Map<string, number>();
    if (travaux.length && comptes.size === 0) travauxManques.push(...travaux);
    for (const nom of travaux) {
      partie(`/work de ${nom}`);
      const uid = comptes.get(nom);
      if (uid === undefined) {
        skipped.push(`${path.posix.join(p, nom, WORK_SUBDIR)} — compte inconnu : /work non sauvegardé`);
      } else if (!(await travail.sauvegarder(uid, `${arcroot}/${nom}/${WORK_SUBDIR}`, zip, skipped))) {
        signal?.throwIfAborted();
        travauxManques.push(nom);
      }
    }
  };

  try {
    if (scope === "full" || scope === "db") {
      partie("base de données");
      const dbFile = config.DB_PATH;
      const nomBase = path.basename(dbFile);
      if (config.DB_BACKEND !== "sqlite") {
        const snapdir = mkdtempSync(path.join(dossierConstruction(), "tmp"));
        temporaires.add(snapdir);
        const snap = path.join(snapdir, nomBase);
        try {
          const rep = await transferer(
            cibleActive(),
            { backend: "sqlite", path: snap },
            journal ? { journal } : {},
          );
          if (rep["ok"] !== true) {
            const ecarts = Array.isArray(rep["mismatches"]) ? rep["mismatches"].map(String) : [];
            throw new Error(ecarts.join("; ") || "vérification");
          }
          await ecrireFichier(snap, `db/${nomBase}`);
          dbOk = zip.noms.includes(`db/${nomBase}`);
        } catch (e) {
          skipped.push(`base ${config.DB_BACKEND} — instantané impossible : ${errorText(e)}`);
        } finally {
          rmSync(snapdir, { recursive: true, force: true });
          temporaires.delete(snapdir);
        }
      } else if (statIfPresent(dbFile) !== undefined) {
        const snap = creerTemporaire(dossierConstruction(), ".db");
        for (const s of ["", ...DB_ANNEXES]) temporaires.add(snap + s);
        try {
          await instantaneSqlite(dbFile, snap);
          await ecrireFichier(snap, `db/${nomBase}`);
          dbOk = zip.noms.includes(`db/${nomBase}`);
        } catch (e) {
          if (!(e instanceof Database.SqliteError)) throw e;
          skipped.push(`${dbFile} — instantané impossible : ${e.message}`);
        } finally {
          for (const s of ["", ...DB_ANNEXES]) {
            rmSync(snap + s, { force: true });
            temporaires.delete(snap + s);
          }
        }
      }
      const userDb = path.posix.join(config.PROJECT_ROOT, "user_db");
      if (statIfPresent(userDb) !== undefined) {
        const reel = realpathLenient(dbFile);
        const parent = path.dirname(reel);
        const exclus = new Set<string>(["", ...DB_ANNEXES].map((s) => reel + s));
        const userDbReel = realpathLenient(userDb);
        for (const n of HOST_ONLY) exclus.add(path.posix.join(userDbReel, n));
        const movable = [
          [config.MEMORY_DIR, MOVABLE_DIRS.memory],
          [config.SKILLS_DIR, MOVABLE_DIRS.globalSkills],
        ] as const;
        for (const [dir, name] of movable)
          exclus.add(path.posix.join(userDbReel, name)).add(realpathLenient(dir));
        if (statIfPresent(parent) !== undefined) {
          const voisins =
            bestEffort("[backup] list sibling folders", () => readdirSync(parent), estErreurOs) ?? [];
          const nom = path.basename(reel);
          for (const v of voisins)
            if (v.startsWith(`${nom}.bak-`) || v.startsWith(`${nom}.new-`))
              exclus.add(realpathLenient(path.posix.join(parent, v)));
        }
        // user_db/ est écrit par les services : un lien vers un fichier n'y est jamais suivi (il ferait entrer dans l'archive un fichier hors de user_db).
        critiques.push(userDb);
        partie("user_db");
        const kept = (rel: string, folder: boolean): boolean =>
          !(folder && (RUNTIME_DIRS as readonly string[]).includes(rel));
        await ajouterChemin(userDb, "user_db", exclus, kept, true);
        for (const [dir, name] of movable) await addMovable(dir, name, userDb);
      }
      const images = racineImages();
      const dansUserDb =
        bestEffort(
          "[backup] resolve images folder",
          () => {
            const r = realpathLenient(images);
            const u = realpathLenient(userDb);
            return r === u || r.startsWith(`${u}/`);
          },
          estErreurOs,
        ) ?? false;
      if (statIfPresent(images)?.isDirectory() && !dansUserDb) {
        partie("images générées");
        await ajouterChemin(images, "generated_images");
      }
    }
    if (scope === "full" || scope === "sandboxes") {
      partie("bacs");
      await ajouterSandboxes(config.SANDBOX_DIR, "sandboxes");
    }
    if (scope === "full" || scope === "mcp") {
      partie("serveurs MCP");
      await ajouterChemin(config.MCP_SERVERS_DIR, "mcp_custom_servers");
    }
    if (scope === "full") {
      partie("apparences");
      await ajouterChemin(config.SKINS_DIR, "user_skins");
      partie("compétences");
      await ajouterChemin(config.USER_SKILLS_DIR, "user_skills");
      // Journal de sécurité archivé avec la sauvegarde complète, jamais restauré par-dessus le journal en place.
      if (options.inclureAudit ?? configFile().backup.include_audit) {
        const dossierAudit = etatEcritureAudit().dossier;
        partie("journal de sécurité");
        try {
          critiques.push(dossierAudit);
          if (statIfPresent(dossierAudit) !== undefined) readdirSync(dossierAudit);
          await ajouterChemin(dossierAudit, "audit");
        } catch (e) {
          signal?.throwIfAborted();
          signaler(`${dossierAudit} (journal de sécurité)`, e);
        }
      }
    }
    partie("fin de l'archive");
    if (skipped.length) {
      journal?.warn(
        `[backup] ${skipped.length} entrée(s) ignorée(s) (voir backup-warnings.txt dans l'archive)`,
      );
      await zip.ecrireTexte(
        "backup-warnings.txt",
        `Fichiers ignorés (illisibles depuis l'hôte) :\n${skipped.join("\n")}\n`,
        dateZip(maintenant()),
      );
    }
  } catch (e) {
    await zip.abandonner();
    throw e;
  }
  await zip.fermer();

  const libelle = LIBELLES[scope] ?? scope;
  if ((scope === "full" || scope === "db") && !dbOk) return { chemin, nom: `backup_${libelle}_${ts}.zip` };
  if (travauxManques.length || critiqueManquee) {
    if (travauxManques.length)
      journal?.warn(
        `[backup] /work non sauvegardé pour ${travauxManques.length} compte(s) : ${travauxManques.slice(0, 20).join(", ")}`,
      );
    if (critiqueManquee)
      journal?.warn(
        "[backup] des fichiers de user_db ou du journal de sécurité n'ont pas pu être lus : archive incomplète",
      );
    logMetric("backup_incomplete", 1, { scope, accounts: travauxManques.length });
    return { chemin, nom: `backup_${libelle}_${ts}${BACKUP_INCOMPLETE_SUFFIX}.zip` };
  }
  logMetric("backup_created", 1, { scope, skipped: skipped.length, bytes: statSync(chemin).size });
  return { chemin, nom: `backup_${libelle}_${ts}.zip` };
}
