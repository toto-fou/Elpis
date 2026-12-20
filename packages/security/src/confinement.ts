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
export class ErreurCheminBac extends Error {
  override name = "SandboxPathError";
}

/** Path `/proc/self/fd/<fd>[/name]`: the entry seen through a folder descriptor, never by the path of the folder. */
export function viaFd(fd: number, nom = ""): string {
  return nom ? `/proc/self/fd/${fd}/${nom}` : `/proc/self/fd/${fd}`;
}

/** Parts of a relative path, with no absolute form, `..` nor NUL. */
export function relParts(rel: string): string[] {
  if (rel.includes("\0")) throw new ErreurCheminBac("null byte in path");
  if (rel.startsWith("/")) throw new ErreurCheminBac(`absolute path refused: ${JSON.stringify(rel)}`);
  const parts = rel.split("/").filter((x) => x !== "" && x !== ".");
  if (parts.includes("..")) throw new ErreurCheminBac(`'..' component refused: ${JSON.stringify(rel)}`);
  return parts;
}

export interface EntreeBrute {
  readonly name: string;
  readonly dossier: boolean;
  readonly lien: boolean;
}

/** Entries in the order of the file system (`readdirSync` sorts them); an unknown type is read again by `lstat`. */
export function lireDossierBrut(chemin: string): EntreeBrute[] {
  const d = opendirSync(chemin);
  const out: EntreeBrute[] = [];
  try {
    for (let e = d.readSync(); e !== null; e = d.readSync()) {
      const connu =
        e.isFile() ||
        e.isDirectory() ||
        e.isSymbolicLink() ||
        e.isFIFO() ||
        e.isSocket() ||
        e.isBlockDevice() ||
        e.isCharacterDevice();
      let st: { isDirectory(): boolean; isSymbolicLink(): boolean } = e;
      if (!connu) {
        try {
          st = lstatSync(`${chemin}/${e.name}`);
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
export function ouvrirDossierSous(
  base: string,
  rel = "",
  options: { creer?: boolean; modeDossier?: number; lisible?: boolean } = {},
): number {
  const parts = relParts(rel);
  const traverser = O_PATH | O_DIRECTORY | O_CLOEXEC;
  const dernier = (options.lisible ? O_RDONLY : O_PATH) | O_DIRECTORY | O_CLOEXEC;
  let fd = openSync(realpathSync(base), parts.length ? traverser : dernier);
  try {
    for (const [i, nom] of parts.entries()) {
      const drapeaux = (i === parts.length - 1 ? dernier : traverser) | O_NOFOLLOW;
      let suivant: number;
      try {
        suivant = openSync(viaFd(fd, nom), drapeaux);
      } catch (e) {
        if (code(e) !== "ENOENT" || !options.creer) throw e;
        const mode = options.modeDossier;
        let cree = false;
        try {
          mkdirSync(viaFd(fd, nom), mode ?? 0o777);
          cree = true;
        } catch (x) {
          if (code(x) !== "EEXIST") throw x;
        }
        suivant = openSync(viaFd(fd, nom), drapeaux);
        const cible = viaFd(suivant);
        if (cree && mode !== undefined && (fstatSync(suivant).mode & 0o777) !== (mode & 0o777))
          bestEffort(
            "confinement: chmod of a created directory",
            () => chmodSync(cible, mode),
            errnoIn("EPERM"),
          );
      }
      closeSync(fd);
      fd = suivant;
    }
  } catch (e) {
    closeSync(fd);
    if (["ELOOP", "ENOTDIR", "EMLINK"].includes(code(e)))
      throw new ErreurCheminBac(`symlink or non-directory on the path: ${JSON.stringify(parts.join("/"))}`);
    throw e;
  }
  return fd;
}

/** `O_PATH` descriptor of the entry itself (a link is taken, never followed). */
export function saisirEntree(dossierFd: number, nom: string): number {
  return openSync(viaFd(dossierFd, nom), O_PATH | O_NOFOLLOW | O_CLOEXEC);
}

/** `O_PATH` descriptor of a socket, taken without following a link; `ENOTSOCK` for any other entry, or for the socket of another account than `uid`. */
export function saisirSocket(chemin: string, uid?: number): number {
  const fd = openSync(chemin, O_PATH | O_NOFOLLOW | O_CLOEXEC);
  const st = fstatSync(fd);
  if (st.isSocket() && (uid === undefined || st.uid === uid)) return fd;
  closeSync(fd);
  throw Object.assign(new Error(`${chemin}: not a socket of the expected account`), { code: "ENOTSOCK" });
}

/** Opens the inode of an `O_PATH` descriptor again through /proc/self/fd. */
export function rouvrir(pfd: number, drapeaux: number = O_RDONLY): number {
  return openSync(viaFd(pfd), drapeaux | O_CLOEXEC);
}

/** Read descriptor of a regular file (or of a folder when `dossierPermis`); link, FIFO, socket or device refused without being opened. */
export function ouvrirFeuille(
  dossierFd: number,
  nom: string,
  options: { dossierPermis?: boolean } = {},
): number {
  const p = saisirEntree(dossierFd, nom);
  try {
    const st = fstatSync(p);
    if (st.isFile()) return rouvrir(p);
    if (st.isDirectory() && options.dossierPermis) return rouvrir(p, O_RDONLY | O_DIRECTORY);
    if (st.isDirectory())
      throw Object.assign(new Error(`is a directory: ${JSON.stringify(nom)}`), {
        code: "EISDIR",
        errno: -21,
        path: nom,
      });
    throw new ErreurCheminBac(`symlink or special file refused: ${JSON.stringify(nom)}`);
  } finally {
    closeSync(p);
  }
}

export interface DossierParcouru {
  readonly relDir: string;
  /** Real subfolders (never a link), to prune in place before going down. */
  dossiers: string[];
  /** Files, links and special files: to open with `ouvrirFeuille`. */
  readonly fichiers: string[];
  readonly fd: number;
}

/** Walk from top to bottom without following a link: a link to a folder is left out, a subfolder that cannot be read or became a link is skipped. */
export function* parcourirSous(base: string, rel = ""): Generator<DossierParcouru> {
  const racine = relParts(rel).join("/");
  const fd = ouvrirDossierSous(base, racine);
  try {
    yield* parcourirFd(fd, racine, true);
  } finally {
    closeSync(fd);
  }
}

function* parcourirFd(fd: number, relDir: string, racine = false): Generator<DossierParcouru> {
  let entrees;
  try {
    entrees = lireDossierBrut(viaFd(fd));
  } catch (e) {
    if (racine) throw e;
    return;
  }
  const dossiers: string[] = [];
  const fichiers: string[] = [];
  for (const e of entrees) {
    if (e.dossier) dossiers.push(e.name);
    else if (!e.lien) fichiers.push(e.name);
    else {
      let versDossier: boolean;
      try {
        versDossier = statSync(viaFd(fd, e.name)).isDirectory();
      } catch {
        versDossier = false;
      }
      if (!versDossier) fichiers.push(e.name);
    }
  }
  const d: DossierParcouru = { relDir, dossiers, fichiers, fd };
  yield d;
  for (const nom of d.dossiers) {
    let sous: number;
    try {
      sous = openSync(viaFd(fd, nom), O_PATH | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    } catch {
      continue;
    }
    try {
      yield* parcourirFd(sous, relDir ? `${relDir}/${nom}` : nom);
    } finally {
      closeSync(sous);
    }
  }
}

/** The error of an operation done through /proc/self/fd carries the real path. */
function avecChemin(e: unknown, chemin: string): unknown {
  if (e !== null && typeof e === "object" && typeof (e as { path?: unknown }).path === "string")
    (e as { path: string }).path = chemin;
  return e;
}

/** Entry of `dossier` through /proc/self/fd, name in bytes (a name that is not UTF-8 is deleted as it is). */
function entreeFd(fd: number, nom: Buffer): Buffer {
  return Buffer.concat([Buffer.from(`/proc/self/fd/${fd}/`), nom]);
}

async function viderDossierFd(fd: number, chemin: string): Promise<void> {
  let entrees;
  try {
    entrees = await readdir(viaFd(fd), { withFileTypes: true, encoding: "buffer" });
  } catch (e) {
    throw avecChemin(e, chemin);
  }
  for (const e of entrees) {
    const nom = `${chemin}/${e.name.toString()}`;
    let sous: FileHandle | null = null;
    if (e.isDirectory()) {
      try {
        sous = await open(entreeFd(fd, e.name), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
      } catch (err) {
        if (code(err) === "ENOENT") continue;
        if (code(err) !== "ELOOP" && code(err) !== "ENOTDIR") throw avecChemin(err, nom);
      }
    }
    if (sous !== null) {
      try {
        await viderDossierFd(sous.fd, nom);
      } finally {
        await sous.close();
      }
    }
    try {
      await (sous === null ? unlink : rmdir)(entreeFd(fd, e.name));
    } catch (err) {
      if (code(err) !== "ENOENT") throw avecChemin(err, nom);
    }
  }
}

/** Tree removed by descriptors: each folder is opened without following a link and emptied through /proc/self/fd, an entry swapped for a link meanwhile is never followed. */
export async function supprimerArbreSous(chemin: string): Promise<void> {
  let h: FileHandle;
  try {
    h = await open(chemin, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  } catch (e) {
    throw avecChemin(e, chemin);
  }
  try {
    await viderDossierFd(h.fd, chemin);
  } finally {
    await h.close();
  }
  await rmdir(chemin);
}

/** Entry removed without following a link: folder emptied by descriptors, link or file in its place deleted itself; false when it does not exist. */
export async function supprimerEntreeSous(chemin: string): Promise<boolean> {
  try {
    await supprimerArbreSous(chemin);
    return true;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return false;
    if ((code !== "ELOOP" && code !== "ENOTDIR") || (await lstat(chemin)).isDirectory()) throw e;
    await unlink(chemin);
    return true;
  }
}

/** Prefix of at most `max` UTF-8 bytes, never cutting a character. */
export function feuilleCourte(nom: string, max = 120): string {
  let out = "";
  let n = 0;
  for (const c of nom) {
    const l = Buffer.byteLength(c, "utf8");
    if (n + l > max) break;
    out += c;
    n += l;
  }
  return out;
}

export interface OptionsEcritureSous {
  modeFichier?: number;
  modeDefaut?: number;
  modeDossier?: number;
  creerParents?: boolean;
  mtimeNs?: bigint;
}

/** Exclusive temporary file in the final folder then rename, folders on the way included, no link followed; returns the bytes written. */
export function ecrireSous(
  base: string,
  rel: string,
  donnees: Uint8Array,
  options: OptionsEcritureSous = {},
): number {
  const parts = relParts(rel);
  if (!parts.length) throw new ErreurCheminBac("a file path is required, not the root");
  const feuille = parts.at(-1) as string;
  const dfd = ouvrirDossierSous(base, parts.slice(0, -1).join("/"), {
    creer: options.creerParents ?? true,
    ...(options.modeDossier === undefined ? {} : { modeDossier: options.modeDossier }),
  });
  try {
    let mode = options.modeFichier;
    if (mode === undefined) {
      try {
        const p = openSync(viaFd(dfd, feuille), O_PATH | O_NOFOLLOW | O_CLOEXEC);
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
    const tmp = `.${feuilleCourte(feuille)}.${randomBytes(6).toString("hex")}.tmp`;
    const fd = openSync(viaFd(dfd, tmp), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600);
    try {
      try {
        let fait = 0;
        while (fait < donnees.length) fait += writeSync(fd, donnees, fait, donnees.length - fait);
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
      renameSync(viaFd(dfd, tmp), viaFd(dfd, feuille));
    } catch (e) {
      bestEffort(
        "confinement: removal of a temporary file",
        () => unlinkSync(viaFd(dfd, tmp)),
        errnoIn("ENOENT"),
      );
      throw e;
    }
    return donnees.length;
  } finally {
    closeSync(dfd);
  }
}

export const CONTAINER_ROOT = "/work";

const WORK_PREFIXES = ["/work/", "./work/", "work/"] as const;
const WORK_ROOTS: ReadonlySet<string> = new Set(["/work", "./work", "work"]);

/** Container form (`/work`, `work`, `./work`, followed by a path or not) brought back to a relative path; the rest, trimmed. */
export function stripWorkPrefix(chemin: string | null | undefined): string {
  if (!chemin) return "";
  const p = chemin.trim();
  if (WORK_ROOTS.has(p)) return "";
  for (const prefixe of WORK_PREFIXES) if (p.startsWith(prefixe)) return p.slice(prefixe.length);
  return p;
}

/** `to_container` : `""`/`"."` → `/work`, `src/x` → `/work/src/x`. */
export function toContainer(rel: string | null | undefined): string {
  const r = trimChars((rel || "").trim(), "/");
  return r === "" || r === "." ? CONTAINER_ROOT : `${CONTAINER_ROOT}/${r}`;
}

export interface OptionsLexical {
  readonly allowRoot?: boolean;
  /** False for the editor, where `~` is a name. */
  readonly tilde?: boolean;
}

/** /work prefix removed, `.` and `..` resolved on the text, `~` = the root; a way out, a NUL or a refused root throws `ErreurCheminBac`. */
export function lexicalRel(
  base: string,
  cheminDonne: string | null | undefined,
  o: OptionsLexical = {},
): string {
  const brut = cheminDonne ?? "";
  if (brut.includes("\0")) throw new ErreurCheminBac("null byte in path");
  let s = stripWorkPrefix(brut);
  if ((o.tilde ?? true) && (s === "~" || s.startsWith("~/"))) s = s.slice(1).replace(/^\/+/u, "");
  if (s.startsWith("/")) {
    const b = [base, realpathLenient(base)].find((x) => s === x || s.startsWith(x + "/"));
    if (b === undefined) throw new ErreurCheminBac(`path outside the sandbox root: ${JSON.stringify(brut)}`);
    s = s.slice(b.length);
  }
  const parties: string[] = [];
  for (const c of s.split("/")) {
    if (c === "" || c === ".") continue;
    if (c !== "..") parties.push(c);
    else if (parties.length) parties.pop();
    else throw new ErreurCheminBac(`path outside the sandbox root: ${JSON.stringify(brut)}`);
  }
  if (!parties.length && !(o.allowRoot ?? true))
    throw new ErreurCheminBac("operation requires a path inside the sandbox, not its root");
  return parties.join("/");
}
