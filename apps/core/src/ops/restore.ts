// SPDX-License-Identifier: MIT
/** apps/core/src/ops/restore.ts — restore of a console backup: database through SQLite's backup API, paths proven under their folder, sandboxes without following a link, memory into the instance's folder. */
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { Stats } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  ecrireSecret,
  isErrno,
  UnresolvablePathError,
  Utf8EncodeError,
  groupeDonnees,
  modePartage,
  decimalFromText,
  realpathLenient,
} from "@elpis/common";
import { config, inUserDb, writeTextAtomic } from "@elpis/config";
import { initialiserBase, prendreVerrouSchema } from "@elpis/db";
import type { Base } from "@elpis/db";
import { AGENT_RUN_DIR, BROWSER_STATES_DIR, WORK_SUBDIR } from "@elpis/sandbox/shared";
import Database from "better-sqlite3";

import { MIGRATIONS_DU_CORE } from "../base";
import type { Journal } from "../journal";
import { LEGACY_MEMORY_SUBDIR, MEMORY_SUBDIR } from "../memory/portee";
import { portsMigrationsDuCore } from "../secrets/reprise";
import { errorText, estErreurOs } from "./erreurs-os";
import {
  accountsOfSandboxes,
  DB_ANNEXES,
  dbKeyFiles,
  TOOL_HOST_DIRS,
  machineFile,
  MOVABLE_DIRS,
  getWorkPort,
  RUNTIME_DIRS,
} from "./backup";
import type { BackupScope } from "./backup";
import {
  ecrireSous,
  ErreurCheminBac,
  etatCleCoffre,
  REPLI_CLE_COFFRE,
  validerCleCoffre,
} from "@elpis/security";
import { avecVerrou, cheminVerrou } from "@elpis/locks";
import { LecteurZip } from "./zip-disque";

export interface RestoreFolders {
  readonly dbPath: string;
  readonly userDbDir: string;
  readonly sandboxDir: string;
  readonly memoryDir: string;
  readonly globalSkillsDir: string;
  readonly skinsDir: string;
  readonly skillsDir: string;
}

/** Folders of the instance, read again at each call. */
export function instanceFolders(): RestoreFolders {
  return {
    dbPath: config.DB_PATH,
    userDbDir: inUserDb(),
    sandboxDir: config.SANDBOX_DIR,
    memoryDir: config.MEMORY_DIR,
    globalSkillsDir: config.SKILLS_DIR,
    skinsDir: config.SKINS_DIR,
    skillsDir: config.USER_SKILLS_DIR,
  };
}

/** An entry of a backup that must not be restored: it leaves its target folder, or the database copy is corrupt. */
class RestoreRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RestoreRefusedError";
  }
}

/** Destination of member `rel` once links are resolved, an absolute name taken as written: refused unless strictly under `base`. */
function targetUnder(base: string, rel: string): string {
  const root = realpathLenient(base);
  const target = realpathLenient(rel.startsWith("/") ? rel : `${root}/${rel}`);
  const under = root === "/" ? target !== "/" : target.startsWith(`${root}/`);
  if (target === root || !under) throw new RestoreRefusedError("chemin hors du dossier cible");
  return target;
}

/** Member `rel` named from inside the folder (`.` and `..` folded, an absolute name under one of `roots` made relative to it), for what a restore leaves in place whatever the spelling. */
function placeIn(roots: readonly string[], rel: string): string {
  const p = path.posix.normalize(rel);
  const root = roots.find((r) => p.startsWith(`${r}/`));
  return root === undefined ? p : p.slice(root.length + 1);
}

/** Bytes of `file`, `undefined` when it is missing. */
function bytesIfPresent(file: string): Buffer | undefined {
  try {
    return readFileSync(file);
  } catch (e) {
    if (isErrno(e, "ENOENT")) return undefined;
    throw e;
  }
}

/** Whether a key of the archive is the one in service: the vault's by its identifier, wherever the vault reads it; the encryption key's by the file the services read (`APP_ENCRYPTION_KEY_PATH`, set for a key handed by systemd, otherwise beside the database). */
function keyInService(name: string, live: string, data: Buffer): boolean {
  if (name === REPLI_CLE_COFFRE) {
    const key = validerCleCoffre(data.toString("latin1"));
    return "kid" in key && key.kid === etatCleCoffre().kid;
  }
  return bytesIfPresent(process.env["APP_ENCRYPTION_KEY_PATH"]?.trim() || live)?.equals(data) === true;
}

/** `integrity_check` of the copy, then SQLite's backup API into the live database (SQLite locks respected, WAL kept). */
async function restoreDatabase(source: string, dbPath: string): Promise<void> {
  const src = new Database(source);
  try {
    const verdict = src.prepare("PRAGMA integrity_check").raw().get() as unknown[] | undefined;
    if (!verdict || verdict[0] !== "ok")
      throw new RestoreRefusedError(
        `base de la sauvegarde corrompue : ${verdict ? String(verdict[0]) : "?"}`,
      );
    try {
      await src.backup(dbPath, { progress: () => 0x7fffffff });
    } catch (e) {
      if (estErreurOs(e)) throw new Database.SqliteError("unable to open database file", "SQLITE_CANTOPEN");
      throw e;
    }
  } finally {
    src.close();
  }
}

/** Schema and migrations applied again under the schema lock to the restored database (backup of an older version), before any query; a failure is returned as text. */
async function bringUpToDate(base: Base, journal?: Journal): Promise<string | null> {
  const lock = await prendreVerrouSchema();
  try {
    const report = await initialiserBase(base, {
      migrations: MIGRATIONS_DU_CORE,
      ports: portsMigrationsDuCore(),
    });
    return report.echec ? `${report.echec.name}: ${report.echec.message}` : null;
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    journal?.error(`restauration : mise à jour du schéma impossible (${text})`);
    return text;
  } finally {
    await lock?.rendre();
  }
}

/** Accounts' memory and instance skills, under `user_db/` in the archive. */
const MEMORY_PREFIX = `${MOVABLE_DIRS.memory}/`;
const GLOBAL_SKILLS_PREFIX = `${MOVABLE_DIRS.globalSkills}/`;
/** Snapshots of the sandboxes, under `sandboxes/` in the archive. */
const SNAPSHOTS = "_snapshots";
/** Uploaded MCP servers, in archives up to 0.4.5: nothing runs them any more (drop it once no such archive is restored). */
const FORMER_MCP_PREFIX = "mcp_custom_servers/";

/** Members of the scope read again (CRC) before any write: a damaged archive is refused whole, live database included. */
const PREFIXES: Readonly<Record<BackupScope, readonly string[]>> = {
  full: ["db/", "user_db/", "generated_images/", "sandboxes/", "user_skins/", "user_skills/"],
  db: ["db/", "user_db/", "generated_images/"],
  sandboxes: ["sandboxes/"],
};

interface RestoreResult {
  restored: string[];
  errors: string[];
  dbReplaced: boolean;
}

/** File restored through a new one, renamed: 0600, or open to the data group when `shared`; a folder, or a private file of another account, is refused like a write in place (EISDIR, EACCES). */
function writePrivate(target: string, data: Buffer, shared: boolean): void {
  let st: Stats | undefined;
  try {
    st = lstatSync(target);
  } catch (e) {
    if ((e as { code?: unknown }).code !== "ENOENT") throw e;
  }
  if (st !== undefined && (st.isDirectory() || (!shared && st.uid !== process.geteuid?.()))) {
    const [code, errno, text] = st.isDirectory()
      ? ["EISDIR", -21, "illegal operation on a directory"]
      : ["EACCES", -13, "permission denied"];
    throw Object.assign(new Error(`${code}: ${text}, open '${target}'`), {
      code,
      errno,
      syscall: "open",
      path: target,
    });
  }
  ecrireSecret(target, data, shared ? modePartage(0o600) : 0o600);
}

function isWriteRefusal(e: unknown): boolean {
  return (
    estErreurOs(e) ||
    e instanceof ErreurCheminBac ||
    e instanceof RestoreRefusedError ||
    e instanceof UnresolvablePathError
  );
}

const asObject = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Every session opened before `ts` (seconds) is refused (`security.session.global_min_ts` of the config.json `file`, under its lock, never lowered); unreadable JSON: an error. */
export async function closeAllSessions(file: string, ts: number = Date.now() / 1000): Promise<void> {
  await avecVerrou(cheminVerrou(file), {}, async () => {
    let text = "";
    try {
      text = await readFile(file, "utf-8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    const cfg = asObject(JSON.parse(text.trim() || "{}"));
    const security = asObject(cfg["security"]);
    const session = asObject(security["session"]);
    const stored = session["global_min_ts"];
    const parsed = typeof stored === "string" ? decimalFromText(stored) : stored;
    const current = typeof parsed === "number" && Number.isFinite(parsed) ? parsed : 0;
    session["global_min_ts"] = Math.max(current, ts);
    security["session"] = session;
    cfg["security"] = security;
    writeTextAtomic(file, `${JSON.stringify(cfg, null, 2)}\n`);
  });
}

/** Restored entries, errors, and whether the database was replaced: if so every session is cut at once, before the rest (global cut in config.json); the accounts' memory goes to the instance's folder, whether it comes from `user_db/memoire` or `sandboxes/<account>/memory`; one account per service: of the sandboxes, only /work (through the tool host) and the memory, snapshots listed; an unreadable archive throws `ErreurZip`. */
export async function restoreFromZip(
  zipPath: string,
  scope: BackupScope,
  d: RestoreFolders,
  base: Base,
  journal?: Journal,
): Promise<RestoreResult> {
  const restored: string[] = [];
  const errors: string[] = [];
  let dbReplaced = false;
  const dbName = path.basename(d.dbPath);
  const dbFiles = new Set(["", ...DB_ANNEXES].map((s) => dbName + s));

  const write = (
    entry: string,
    root: string,
    rel: string,
    data: Buffer,
    options: { isPrivate?: boolean; under?: boolean; fileMode?: number } = {},
  ): void => {
    try {
      if (options.under) {
        mkdirSync(root, { recursive: true });
        ecrireSous(root, rel, data, options.fileMode === undefined ? {} : { modeFichier: options.fileMode });
      } else {
        const named = targetUnder(root, rel);
        const name = path.basename(named);
        const live = path.dirname(named) === realUserDb ? keyFiles.get(name) : undefined;
        if (live !== undefined && separate) {
          if (keyInService(name, live, data)) restored.push(entry);
          else
            leaveOut(
              `${entry} : clé différente de celle en service, non restaurée (un compte par service : la console ne change pas les clés, voir docs/operations/backup.md)`,
            );
          return;
        }
        const target = live ?? named;
        mkdirSync(path.dirname(target), { recursive: true });
        if (live !== undefined && live !== named) keepReplacedKey(live, data);
        // One account per service: what main keeps in the folders of user_db/ is shared; the files at its root are not.
        if (options.isPrivate || live)
          writePrivate(target, data, separate && !live && path.dirname(target) !== realUserDb);
        else writeFileSync(target, data);
      }
      restored.push(entry);
    } catch (e) {
      if (!isWriteRefusal(e)) throw e;
      errors.push(`${entry}: ${errorText(e)}`);
    }
  };

  /** Part of the archive left out on purpose: told to the administrator, and in the journal. */
  const leaveOut = (reason: string): void => {
    journal?.warn(`restauration : ${reason}`);
    errors.push(reason);
  };

  /** A key beside a database outside user_db/ that the archive replaces with other bytes (an archive made before 0.4.10 may hold a former key): kept as `<key>.before-restore`, and told. */
  const keepReplacedKey = (live: string, data: Buffer): void => {
    const current = bytesIfPresent(live);
    if (current === undefined || current.equals(data)) return;
    copyFileSync(live, `${live}.before-restore`);
    leaveOut(`${live} : clé remplacée par celle de l'archive, l'ancienne gardée dans ${live}.before-restore`);
  };

  const realUserDb = realpathLenient(d.userDbDir);
  const keyFiles = new Map(dbKeyFiles(d.dbPath));
  const separate = groupeDonnees() !== null;
  const memory = { under: true, fileMode: modePartage(0o600) };
  const zf = await LecteurZip.ouvrir(zipPath);
  try {
    const names = zf.noms().filter((n) => !n.endsWith("/"));
    const prefixes = PREFIXES[scope];
    for (const n of new Set(names)) if (prefixes.some((p) => n.startsWith(p))) await zf.lireNom(n);

    if (scope === "full" || scope === "db") {
      const sources = names.filter(
        (n) => n.startsWith("db/") && !n.slice(3).includes("/") && !DB_ANNEXES.some((s) => n.endsWith(s)),
      );
      if (sources.length && config.DB_BACKEND !== "sqlite") {
        errors.push(
          `${sources[0]}: base active sur ${config.DB_BACKEND} — restauration de la ` +
            "base refusée (revenir à SQLite, restaurer, puis migrer)",
        );
      } else if (sources.length) {
        const entry = sources.includes(`db/${dbName}`) ? `db/${dbName}` : (sources[0] as string);
        const folder = mkdtempSync(path.join(tmpdir(), "tmp"));
        try {
          const extracted = path.join(folder, "restore.db");
          writeFileSync(extracted, await zf.lireNom(entry));
          try {
            await restoreDatabase(extracted, d.dbPath);
            restored.push(entry);
            dbReplaced = true;
            await closeAllSessions(config.CONFIG_JSON_PATH);
            const failure = await bringUpToDate(base, journal);
            if (failure) errors.push(`${entry}: mise à jour du schéma impossible (${failure})`);
          } catch (e) {
            if (
              !(e instanceof Database.SqliteError) &&
              !(e instanceof RestoreRefusedError || e instanceof Utf8EncodeError)
            )
              throw e;
            errors.push(`${entry}: ${e.message}`);
          }
        } finally {
          rmSync(folder, { recursive: true, force: true });
        }
      }
      for (const entry of names) {
        if (!entry.startsWith("user_db/")) continue;
        const rel = entry.slice("user_db/".length);
        const place = placeIn([d.userDbDir, realUserDb], rel);
        if (
          dbFiles.has(place) ||
          machineFile(place) ||
          (RUNTIME_DIRS as readonly string[]).includes(place.split("/")[0] as string)
        )
          continue;
        if (rel.startsWith(MEMORY_PREFIX))
          write(entry, d.memoryDir, rel.slice(MEMORY_PREFIX.length), await zf.lireNom(entry), memory);
        else if (rel.startsWith(GLOBAL_SKILLS_PREFIX))
          write(entry, d.globalSkillsDir, rel.slice(GLOBAL_SKILLS_PREFIX.length), await zf.lireNom(entry), {
            isPrivate: true,
          });
        else write(entry, d.userDbDir, rel, await zf.lireNom(entry), { isPrivate: true });
      }
      const images = `${path.posix.dirname(d.dbPath)}/generated_images`;
      for (const entry of names)
        if (entry.startsWith("generated_images/"))
          write(entry, images, entry.slice("generated_images/".length), await zf.lireNom(entry), {
            isPrivate: true,
          });
    }

    if (scope === "full" || scope === "sandboxes") {
      const accounts = await accountsOfSandboxes(base, journal);
      const workBatches = new Map<number, [string, string][]>();
      let snapshots = 0;
      let browserStates = 0;
      for (const entry of names) {
        if (!entry.startsWith("sandboxes/")) continue;
        const parts = entry
          .slice("sandboxes/".length)
          .split("/")
          .filter((c) => c !== "" && c !== ".");
        if (parts.includes("..") || !parts.length) {
          errors.push(`${entry}: nom non canonique, ignoré`);
          continue;
        }
        const [account, second] = [parts[0] as string, parts[1]];
        if (parts.length > 2 && second === WORK_SUBDIR) {
          const uid = accounts.get(account);
          if (uid === undefined) errors.push(`${entry}: compte inconnu, /work non restauré`);
          else {
            const batch = workBatches.get(uid) ?? [];
            batch.push([entry, parts.slice(2).join("/")]);
            workBatches.set(uid, batch);
          }
        } else if (
          parts.length > 2 &&
          (second === MEMORY_SUBDIR || second === LEGACY_MEMORY_SUBDIR) &&
          account !== SNAPSHOTS &&
          !account.startsWith(".")
        ) {
          write(entry, d.memoryDir, parts.join("/"), await zf.lireNom(entry), memory);
        } else if (separate) {
          if (account === SNAPSHOTS) snapshots += 1;
          else if (second === BROWSER_STATES_DIR) browserStates += 1;
        } else if (!((parts.length > 1 && second === AGENT_RUN_DIR) || TOOL_HOST_DIRS.has(account))) {
          write(entry, d.sandboxDir, parts.join("/"), await zf.lireNom(entry), { under: true });
        }
      }
      for (const [uid, batch] of workBatches)
        await getWorkPort().restore(uid, batch, (e) => zf.lireNom(e), restored, errors);
      if (snapshots)
        leaveOut(
          `sandboxes/${SNAPSHOTS}/: ${snapshots} fichier(s) d'instantanés non restaurés (un compte par service)`,
        );
      if (browserStates)
        leaveOut(
          `sandboxes/*/${BROWSER_STATES_DIR}/: ${browserStates} état(s) de session du navigateur non restauré(s) (un compte par service)`,
        );
    }

    if (scope === "full") {
      const uploaded = names.filter((n) => n.startsWith(FORMER_MCP_PREFIX)).length;
      if (uploaded)
        leaveOut(
          `${FORMER_MCP_PREFIX}: ${uploaded} fichier(s) non restaurés (les serveurs MCP déposés n'existent plus dans Elpis)`,
        );
      for (const [prefix, root] of [
        ["user_skins/", d.skinsDir],
        ["user_skills/", d.skillsDir],
      ] as const) {
        for (const entry of names)
          if (entry.startsWith(prefix))
            write(entry, root, entry.slice(prefix.length), await zf.lireNom(entry));
      }
    }
  } finally {
    await zf.fermer();
  }
  return { restored, errors, dbReplaced };
}
