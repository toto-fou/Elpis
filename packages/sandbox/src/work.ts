// SPDX-License-Identifier: MIT
/** packages/sandbox/src/work.ts — work root `P/work` mounted on `/work`, and one-time move of the former flat layout. */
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
/** What the account's rules close to the assistant (`closed.ts`). */
export const CLOSED_MARKER = ".work-closed";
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
  CLOSED_MARKER,
  WORK_MARKER,
  WORK_LOCK,
  ...PERMS_MARKER_LEGACY,
]);

/** Marker of `P` read without following a link nor waiting (regular file, its first MiB); `null` when it is missing or is not one. */
export function readMarker(file: string): Buffer | null {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (e) {
    if (!isErrno(e, "ENOENT") && !isErrno(e, "ELOOP") && !isErrno(e, "ENOTDIR"))
      warnThrottled("[sandbox] marker not readable", e);
    return null;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return null;
    const buffer = Buffer.alloc(Math.min(1 << 20, st.size));
    return buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, 0));
  } finally {
    closeSync(fd);
  }
}

/** Marker of `P` written without following a link: a link or a special file in its place makes the write fail. */
export function writeMarker(file: string, text: string): void {
  const fd = openSync(
    file,
    constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    0o666,
  );
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file}: not a regular file`);
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
}

function isFolder(file: string): boolean {
  try {
    return statSync(file).isDirectory();
  } catch (e) {
    warnUnlessAbsent("[sandbox] work path unreadable", e);
    return false;
  }
}

/** `ensure_work_subdir`: returns `P/work`; migrates once, under `P/.work-migrating.lock` (elpis.verrou.v1.1), the marker written last. */
export async function ensureWorkSubdir(perUserDir: string): Promise<string> {
  const work = path.posix.join(perUserDir, WORK_SUBDIR);
  const marker = path.posix.join(perUserDir, WORK_MARKER);
  if (readMarker(marker) !== null) {
    mkdirSync(work, { recursive: true });
    return work;
  }
  mkdirSync(perUserDir, { recursive: true });
  const lock = new VerrouFichier(path.posix.join(perUserDir, WORK_LOCK), { battement: true });
  await lock.acquerir();
  const log = journalDe("sandbox");
  try {
    if (readMarker(marker) !== null) {
      mkdirSync(work, { recursive: true });
      return work;
    }
    if (existsSync(work) && !isFolder(work)) {
      log.error(`[sandbox] ${work} exists and is not a directory — skipping work-subdir migration`);
      return work;
    }
    mkdirSync(work, { recursive: true });
    for (const name of readdirSync(perUserDir)) {
      if (WORK_RESERVED.has(name) || name.startsWith(WORK_LOCK + ".")) continue;
      const source = path.posix.join(perUserDir, name);
      const dest = path.posix.join(work, name);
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
      writeMarker(marker, "1");
    } catch (e) {
      log.warn(`[sandbox] work-subdir: marker write failed (${marker}): ${(e as Error).message}`);
    }
    return work;
  } finally {
    await lock.rendre();
  }
}
