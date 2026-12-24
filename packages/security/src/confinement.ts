// SPDX-License-Identifier: MIT
/** packages/security/src/confinement.ts — paths of a sandbox: container form and relative paths on the text alone; walk and writes under a root without ever following a link, by descriptors and /proc/self/fd. */
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  futimesSync,
  lstatSync,
  mkdirSync,
  opendirSync,
  openSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { lstat, open, readdir, rmdir, unlink } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";

import { bestEffort, realpathLenient, trimChars } from "@elpis/common";

import { errnoIn } from "./trace";

/** Linux's `O_PATH`: takes an entry without opening it (the right to traverse is enough). */
export const O_PATH = 0o10000000;
/** Linux's `O_CLOEXEC` (absent from `fs.constants`, libuv already sets it). */
const O_CLOEXEC = 0o2000000;
const { O_RDONLY, O_DIRECTORY, O_NOFOLLOW, O_WRONLY, O_CREAT, O_EXCL } = constants;

/** A path that cannot be resolved safely under the root. */
export class SandboxPathError extends Error {
  override name = "SandboxPathError";
}

/** Path `/proc/self/fd/<fd>[/name]`: the entry seen through a folder descriptor, never by the path of the folder. */
export function viaFd(fd: number, name = ""): string {
  return name ? `/proc/self/fd/${fd}/${name}` : `/proc/self/fd/${fd}`;
}

/** Parts of a relative path, with no absolute form, `..` nor NUL. */
export function relParts(rel: string): string[] {
  if (rel.includes("\0")) throw new SandboxPathError("null byte in path");
  if (rel.startsWith("/")) throw new SandboxPathError(`absolute path refused: ${JSON.stringify(rel)}`);
  const parts = rel.split("/").filter((x) => x !== "" && x !== ".");
  if (parts.includes("..")) throw new SandboxPathError(`'..' component refused: ${JSON.stringify(rel)}`);
  return parts;
}

export interface RawEntry {
  readonly name: string;
  readonly dossier: boolean;
  readonly lien: boolean;
}

/** Entries in the order of the file system (`readdirSync` sorts them); an unknown type is read again by `lstat`. */
export function readRawFolder(filePath: string): RawEntry[] {
  const d = opendirSync(filePath);
  const out: RawEntry[] = [];
  try {
    for (let e = d.readSync(); e !== null; e = d.readSync()) {
      const known =
        e.isFile() ||
        e.isDirectory() ||
        e.isSymbolicLink() ||
        e.isFIFO() ||
        e.isSocket() ||
        e.isBlockDevice() ||
        e.isCharacterDevice();
      let st: { isDirectory(): boolean; isSymbolicLink(): boolean } = e;
      if (!known) {
        try {
          st = lstatSync(`${filePath}/${e.name}`);
        } catch {
          st = e;
        }
      }
      out.push({ name: e.name, dossier: st.isDirectory(), lien: st.isSymbolicLink() });
    }
  } finally {
    d.closeSync();
  }
  return out;
}

function code(e: unknown): string {
  return String((e as { code?: unknown }).code ?? "");
}

/** Folder `base/rel` opened part by part without following a link (`O_PATH`); `creer` makes the missing ones (in `modeDossier`, chmod again only when the umask reduced it: a setgid inherited from the parent stays); `lisible` opens the last one for reading (listing). */
export function openFolderUnder(
  base: string,
  rel = "",
  options: { creer?: boolean; modeDossier?: number; lisible?: boolean } = {},
): number {
  const parts = relParts(rel);
  const traverseFlags = O_PATH | O_DIRECTORY | O_CLOEXEC;
  const lastFlags = (options.lisible ? O_RDONLY : O_PATH) | O_DIRECTORY | O_CLOEXEC;
  let fd = openSync(realpathSync(base), parts.length ? traverseFlags : lastFlags);
  try {
    for (const [i, name] of parts.entries()) {
      const flags = (i === parts.length - 1 ? lastFlags : traverseFlags) | O_NOFOLLOW;
      let next: number;
      try {
        next = openSync(viaFd(fd, name), flags);
      } catch (e) {
        if (code(e) !== "ENOENT" || !options.creer) throw e;
        const mode = options.modeDossier;
        let created = false;
        try {
          mkdirSync(viaFd(fd, name), mode ?? 0o777);
          created = true;
        } catch (x) {
          if (code(x) !== "EEXIST") throw x;
        }
        next = openSync(viaFd(fd, name), flags);
        const target = viaFd(next);
        if (created && mode !== undefined && (fstatSync(next).mode & 0o777) !== (mode & 0o777))
          bestEffort(
            "confinement: chmod of a created directory",
            () => chmodSync(target, mode),
            errnoIn("EPERM"),
          );
      }
      closeSync(fd);
      fd = next;
    }
  } catch (e) {
    closeSync(fd);
    if (["ELOOP", "ENOTDIR", "EMLINK"].includes(code(e)))
      throw new SandboxPathError(`symlink or non-directory on the path: ${JSON.stringify(parts.join("/"))}`);
    throw e;
  }
  return fd;
}

/** `O_PATH` descriptor of the entry itself (a link is taken, never followed). */
export function grabEntry(dirFd: number, name: string): number {
  return openSync(viaFd(dirFd, name), O_PATH | O_NOFOLLOW | O_CLOEXEC);
}

/** `O_PATH` descriptor of a socket, taken without following a link; `ENOTSOCK` for any other entry, or for the socket of another account than `uid`. */
export function grabSocket(filePath: string, uid?: number): number {
  const fd = openSync(filePath, O_PATH | O_NOFOLLOW | O_CLOEXEC);
  const st = fstatSync(fd);
  if (st.isSocket() && (uid === undefined || st.uid === uid)) return fd;
  closeSync(fd);
  throw Object.assign(new Error(`${filePath}: not a socket of the expected account`), { code: "ENOTSOCK" });
}

/** Opens the inode of an `O_PATH` descriptor again through /proc/self/fd. */
export function reopen(pfd: number, flags: number = O_RDONLY): number {
  return openSync(viaFd(pfd), flags | O_CLOEXEC);
}

/** Read descriptor of a regular file (or of a folder when `dossierPermis`); link, FIFO, socket or device refused without being opened. */
export function openLeaf(dirFd: number, name: string, options: { dossierPermis?: boolean } = {}): number {
  const p = grabEntry(dirFd, name);
  try {
    const st = fstatSync(p);
    if (st.isFile()) return reopen(p);
    if (st.isDirectory() && options.dossierPermis) return reopen(p, O_RDONLY | O_DIRECTORY);
    if (st.isDirectory())
      throw Object.assign(new Error(`is a directory: ${JSON.stringify(name)}`), {
        code: "EISDIR",
        errno: -21,
        path: name,
      });
    throw new SandboxPathError(`symlink or special file refused: ${JSON.stringify(name)}`);
  } finally {
    closeSync(p);
  }
}

export interface WalkedFolder {
  readonly relDir: string;
  /** Real subfolders (never a link), to prune in place before going down. */
  dossiers: string[];
  /** Files, links and special files: to open with `openLeaf`. */
  readonly fichiers: string[];
  readonly fd: number;
}

/** Walk from top to bottom without following a link: a link to a folder is left out, a subfolder that cannot be read or became a link is skipped. */
export function* walkUnder(base: string, rel = ""): Generator<WalkedFolder> {
  const root = relParts(rel).join("/");
  const fd = openFolderUnder(base, root);
  try {
    yield* walkFd(fd, root, true);
  } finally {
    closeSync(fd);
  }
}

function* walkFd(fd: number, relDir: string, root = false): Generator<WalkedFolder> {
  let entries;
  try {
    entries = readRawFolder(viaFd(fd));
  } catch (e) {
    if (root) throw e;
    return;
  }
  const dirs: string[] = [];
  const files: string[] = [];
  for (const e of entries) {
    if (e.dossier) dirs.push(e.name);
    else if (!e.lien) files.push(e.name);
    else {
      let toDir: boolean;
      try {
        toDir = statSync(viaFd(fd, e.name)).isDirectory();
      } catch {
        toDir = false;
      }
      if (!toDir) files.push(e.name);
    }
  }
  const d: WalkedFolder = { relDir, dossiers: dirs, fichiers: files, fd };
  yield d;
  for (const name of d.dossiers) {
    let sub: number;
    try {
      sub = openSync(viaFd(fd, name), O_PATH | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    } catch {
      continue;
    }
    try {
      yield* walkFd(sub, relDir ? `${relDir}/${name}` : name);
    } finally {
      closeSync(sub);
    }
  }
}

/** The error of an operation done through /proc/self/fd carries the real path. */
function withPath(e: unknown, filePath: string): unknown {
  if (e !== null && typeof e === "object" && typeof (e as { path?: unknown }).path === "string")
    (e as { path: string }).path = filePath;
  return e;
}

/** Entry of `dossier` through /proc/self/fd, name in bytes (a name that is not UTF-8 is deleted as it is). */
function fdEntry(fd: number, name: Buffer): Buffer {
  return Buffer.concat([Buffer.from(`/proc/self/fd/${fd}/`), name]);
}

async function emptyDirFd(fd: number, filePath: string): Promise<void> {
  let entries;
  try {
    entries = await readdir(viaFd(fd), { withFileTypes: true, encoding: "buffer" });
  } catch (e) {
    throw withPath(e, filePath);
  }
  for (const e of entries) {
    const name = `${filePath}/${e.name.toString()}`;
    let sub: FileHandle | null = null;
    if (e.isDirectory()) {
      try {
        sub = await open(fdEntry(fd, e.name), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
      } catch (err) {
        if (code(err) === "ENOENT") continue;
        if (code(err) !== "ELOOP" && code(err) !== "ENOTDIR") throw withPath(err, name);
      }
    }
    if (sub !== null) {
      try {
        await emptyDirFd(sub.fd, name);
      } finally {
        await sub.close();
      }
    }
    try {
      await (sub === null ? unlink : rmdir)(fdEntry(fd, e.name));
    } catch (err) {
      if (code(err) !== "ENOENT") throw withPath(err, name);
    }
  }
}

/** Tree removed by descriptors: each folder is opened without following a link and emptied through /proc/self/fd, an entry swapped for a link meanwhile is never followed. */
export async function deleteTreeUnder(filePath: string): Promise<void> {
  let h: FileHandle;
  try {
    h = await open(filePath, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  } catch (e) {
    throw withPath(e, filePath);
  }
  try {
    await emptyDirFd(h.fd, filePath);
  } finally {
    await h.close();
  }
  await rmdir(filePath);
}

/** Entry removed without following a link: folder emptied by descriptors, link or file in its place deleted itself; false when it does not exist. */
export async function deleteEntryUnder(filePath: string): Promise<boolean> {
  try {
    await deleteTreeUnder(filePath);
    return true;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return false;
    if ((code !== "ELOOP" && code !== "ENOTDIR") || (await lstat(filePath)).isDirectory()) throw e;
    await unlink(filePath);
    return true;
  }
}

/** Prefix of at most `max` UTF-8 bytes, never cutting a character. */
export function shortLeaf(name: string, max = 120): string {
  let out = "";
  let n = 0;
  for (const c of name) {
    const l = Buffer.byteLength(c, "utf8");
    if (n + l > max) break;
    out += c;
    n += l;
  }
  return out;
}

export interface WriteUnderOptions {
  modeFichier?: number;
  modeDefaut?: number;
  modeDossier?: number;
  creerParents?: boolean;
  mtimeNs?: bigint;
}

/** Exclusive temporary file in the final folder then rename, folders on the way included, no link followed; returns the bytes written. */
export function writeUnder(
  base: string,
  rel: string,
  data: Uint8Array,
  options: WriteUnderOptions = {},
): number {
  const parts = relParts(rel);
  if (!parts.length) throw new SandboxPathError("a file path is required, not the root");
  const leaf = parts.at(-1) as string;
  const dfd = openFolderUnder(base, parts.slice(0, -1).join("/"), {
    creer: options.creerParents ?? true,
    ...(options.modeDossier === undefined ? {} : { modeDossier: options.modeDossier }),
  });
  try {
    let mode = options.modeFichier;
    if (mode === undefined) {
      try {
        const p = openSync(viaFd(dfd, leaf), O_PATH | O_NOFOLLOW | O_CLOEXEC);
        try {
          const st = fstatSync(p);
          if (st.isFile()) mode = st.mode & 0o777;
        } finally {
          closeSync(p);
        }
      } catch (e) {
        if (code(e) !== "ENOENT") throw e;
      }
    }
    mode ??= options.modeDefaut ?? 0o644;
    const tmp = `.${shortLeaf(leaf)}.${randomBytes(6).toString("hex")}.tmp`;
    const fd = openSync(viaFd(dfd, tmp), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600);
    try {
      try {
        let written = 0;
        while (written < data.length) written += writeSync(fd, data, written, data.length - written);
        fchmodSync(fd, mode & 0o777);
        if (options.mtimeNs !== undefined) {
          const s = Number(options.mtimeNs) / 1e9;
          futimesSync(fd, s, s);
        }
        bestEffort(
          "confinement: fsync of a written file",
          () => fsyncSync(fd),
          errnoIn("EINVAL", "ENOSYS", "ENOTSUP"),
        );
      } finally {
        closeSync(fd);
      }
      renameSync(viaFd(dfd, tmp), viaFd(dfd, leaf));
    } catch (e) {
      bestEffort(
        "confinement: removal of a temporary file",
        () => unlinkSync(viaFd(dfd, tmp)),
        errnoIn("ENOENT"),
      );
      throw e;
    }
    return data.length;
  } finally {
    closeSync(dfd);
  }
}

export const CONTAINER_ROOT = "/work";

const WORK_PREFIXES = ["/work/", "./work/", "work/"] as const;
const WORK_ROOTS: ReadonlySet<string> = new Set(["/work", "./work", "work"]);

/** Container form (`/work`, `work`, `./work`, followed by a path or not) brought back to a relative path; the rest, trimmed. */
export function stripWorkPrefix(filePath: string | null | undefined): string {
  if (!filePath) return "";
  const p = filePath.trim();
  if (WORK_ROOTS.has(p)) return "";
  for (const prefix of WORK_PREFIXES) if (p.startsWith(prefix)) return p.slice(prefix.length);
  return p;
}

/** `to_container` : `""`/`"."` → `/work`, `src/x` → `/work/src/x`. */
export function toContainer(rel: string | null | undefined): string {
  const r = trimChars((rel || "").trim(), "/");
  return r === "" || r === "." ? CONTAINER_ROOT : `${CONTAINER_ROOT}/${r}`;
}

export interface LexicalOptions {
  readonly allowRoot?: boolean;
  /** False for the editor, where `~` is a name. */
  readonly tilde?: boolean;
}

/** /work prefix removed, `.` and `..` resolved on the text, `~` = the root; a way out, a NUL or a refused root throws `SandboxPathError`. */
export function lexicalRel(base: string, given: string | null | undefined, o: LexicalOptions = {}): string {
  const raw = given ?? "";
  if (raw.includes("\0")) throw new SandboxPathError("null byte in path");
  let s = stripWorkPrefix(raw);
  if ((o.tilde ?? true) && (s === "~" || s.startsWith("~/"))) s = s.slice(1).replace(/^\/+/u, "");
  if (s.startsWith("/")) {
    const b = [base, realpathLenient(base)].find((x) => s === x || s.startsWith(x + "/"));
    if (b === undefined) throw new SandboxPathError(`path outside the sandbox root: ${JSON.stringify(raw)}`);
    s = s.slice(b.length);
  }
  const parts: string[] = [];
  for (const c of s.split("/")) {
    if (c === "" || c === ".") continue;
    if (c !== "..") parts.push(c);
    else if (parts.length) parts.pop();
    else throw new SandboxPathError(`path outside the sandbox root: ${JSON.stringify(raw)}`);
  }
  if (!parts.length && !(o.allowRoot ?? true))
    throw new SandboxPathError("operation requires a path inside the sandbox, not its root");
  return parts.join("/");
}
