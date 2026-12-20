// SPDX-License-Identifier: MIT
/** packages/sandbox/src/travail.ts — work root `P/work` mounted on `/work`, and one-time move of the former flat layout. */
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  statSync,
  writeSync,
} from "node:fs";
import path from "node:path";

import { isErrno, journalDe, warnThrottled } from "@elpis/common";
import { VerrouFichier } from "@elpis/locks";

import { warnUnlessAbsent } from "./absence";

export const WORK_SUBDIR = "work";
/** Folder shared with the container (`/run/elpis`): sockets, authority certificate, notices. */
export const AGENT_RUN_DIR = ".elpis-agent";
/** Saved states of the browser sessions, kept by the host: never mounted in the container. */
export const BROWSER_STATES_DIR = ".elpis-browser";
export const WORK_MARKER = ".work-migrated";
export const WORK_LOCK = ".work-migrating.lock";
/** Rights of /work given back to the container's UID; its content = the owner that was applied. */
export const MODES_MARKER = ".work-modes-v1";
export const PERMS_MARKER_LEGACY: readonly string[] = [
  ".perms-reconciled",
  ".perms-reconciled-v2",
  ".perms-reconciled-v3",
];
/** Entries kept in `P`, never moved to `P/work` nor visible from the container. */
export const WORK_RESERVED: ReadonlySet<string> = new Set([
  WORK_SUBDIR,
  "skills",
  ".skills-mirror.tmp",
  "memory",
  ".memory",
  ".sandboxd",
  AGENT_RUN_DIR,
  BROWSER_STATES_DIR,
  ".write_locks",
  MODES_MARKER,
  WORK_MARKER,
  WORK_LOCK,
  ...PERMS_MARKER_LEGACY,
]);

/** Marker of `P` read without following a link nor waiting (regular file, 4 KiB at most); `null` when it is missing or is not one. */
export function lireMarqueur(chemin: string): Buffer | null {
  let fd: number;
  try {
    fd = openSync(chemin, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (e) {
    if (!isErrno(e, "ENOENT") && !isErrno(e, "ELOOP") && !isErrno(e, "ENOTDIR"))
      warnThrottled("[sandbox] marker not readable", e);
    return null;
  }
  try {
    if (!fstatSync(fd).isFile()) return null;
    const tampon = Buffer.alloc(4096);
    return tampon.subarray(0, readSync(fd, tampon, 0, tampon.length, 0));
  } finally {
    closeSync(fd);
  }
}

/** Marker of `P` written without following a link: a link or a special file in its place makes the write fail. */
export function ecrireMarqueur(chemin: string, texte: string): void {
  const fd = openSync(
    chemin,
    constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    0o666,
  );
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${chemin} : pas un fichier ordinaire`);
    writeSync(fd, texte);
  } finally {
    closeSync(fd);
  }
}

function estDossier(chemin: string): boolean {
  try {
    return statSync(chemin).isDirectory();
  } catch (e) {
    warnUnlessAbsent("[sandbox] work path unreadable", e);
    return false;
  }
}

/** `ensure_work_subdir`: returns `P/work`; migrates once, under `P/.work-migrating.lock` (elpis.verrou.v1.1, shared with the Python services), the marker written last. */
export async function ensureWorkSubdir(perUserDir: string): Promise<string> {
  const work = path.posix.join(perUserDir, WORK_SUBDIR);
  const marqueur = path.posix.join(perUserDir, WORK_MARKER);
  if (lireMarqueur(marqueur) !== null) {
    mkdirSync(work, { recursive: true });
    return work;
  }
  mkdirSync(perUserDir, { recursive: true });
  const verrou = new VerrouFichier(path.posix.join(perUserDir, WORK_LOCK), { battement: true });
  await verrou.acquerir();
  const log = journalDe("sandbox");
  try {
    if (lireMarqueur(marqueur) !== null) {
      mkdirSync(work, { recursive: true });
      return work;
    }
    if (existsSync(work) && !estDossier(work)) {
      log.error(`[sandbox] ${work} exists and is not a directory — skipping work-subdir migration`);
      return work;
    }
    mkdirSync(work, { recursive: true });
    for (const nom of readdirSync(perUserDir)) {
      if (WORK_RESERVED.has(nom) || nom.startsWith(WORK_LOCK + ".")) continue;
      const source = path.posix.join(perUserDir, nom);
      const dest = path.posix.join(work, nom);
      if (existsSync(dest)) {
        log.warn(`[sandbox] work-subdir: destination exists, leaving ${source} in place`);
        continue;
      }
      try {
        renameSync(source, dest);
      } catch (e) {
        log.warn(`[sandbox] work-subdir: could not move ${source} → ${dest}: ${(e as Error).message}`);
      }
    }
    try {
      ecrireMarqueur(marqueur, "1");
    } catch (e) {
      log.warn(`[sandbox] work-subdir: marker write failed (${marqueur}): ${(e as Error).message}`);
    }
    return work;
  } finally {
    await verrou.rendre();
  }
}
