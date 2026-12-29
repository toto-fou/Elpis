// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/skill-run/archive.ts — folder of a skill sent to the container: its size, then its files, folders, pipes and links (kept as links) as a tar archive. */
import { constants } from "node:fs";
import { lstat, readdir, readFile, readlink, stat } from "node:fs/promises";

import { errorMessage, finishTarArchive, isAbsent, isErrno, tarMember } from "@elpis/common";
import { rglob } from "@elpis/skills";

/** A failure while staging a skill folder, with the text of the error behind it. */
export class ErreurArchive extends Error {}

/** Size of the files of a folder (links followed, linked folders not walked); 0 on any error but an absent file. */
export async function tailleDossier(dossier: string): Promise<number> {
  let total = 0;
  for (const p of await rglob(dossier, () => true)) {
    try {
      const s = await stat(p);
      if (s.isFile()) total += s.size;
    } catch (e) {
      if (!isAbsent(e) && !isErrno(e, "ELOOP")) return 0;
    }
  }
  return total;
}

/** Members of `path` and of what it holds, in the order of names: a file is never read through a link, its second name is a hard link to the first; sockets and devices are left out. */
async function add(path: string, name: string, first: Map<string, string>, parts: Buffer[]): Promise<void> {
  const s = await lstat(path, { bigint: true });
  // Whole seconds and fraction apart: a date in nanoseconds does not fit in a number.
  const mtime = Number(s.mtimeNs / 1_000_000_000n) + Number(s.mtimeNs % 1_000_000_000n) * 1e-9;
  const base = { name, mode: Number(s.mode & 0o7777n), uid: Number(s.uid), gid: Number(s.gid), mtime };
  if (s.isFile()) {
    const id = `${s.dev}:${s.ino}`;
    const link = s.nlink > 1n ? first.get(id) : undefined;
    if (link !== undefined) parts.push(...tarMember({ ...base, type: "1", link }));
    else {
      first.set(id, name);
      const content = await readFile(path, { flag: constants.O_RDONLY | constants.O_NOFOLLOW });
      parts.push(...tarMember({ ...base, type: "0", content }));
    }
  } else if (s.isSymbolicLink()) {
    parts.push(...tarMember({ ...base, type: "2", link: await readlink(path) }));
  } else if (s.isFIFO()) {
    parts.push(...tarMember({ ...base, type: "6" }));
  } else if (s.isDirectory()) {
    parts.push(...tarMember({ ...base, name: `${name}/`, type: "5" }));
    for (const f of (await readdir(path)).sort()) await add(`${path}/${f}`, `${name}/${f}`, first, parts);
  }
}

/** The folder archived as `.`; a failure comes out as `ErreurArchive` carrying the error's text. */
export async function archiverDossier(dossier: string): Promise<Buffer> {
  const parts: Buffer[] = [];
  try {
    await add(dossier, ".", new Map(), parts);
  } catch (e) {
    throw new ErreurArchive(errorMessage(e), { cause: e });
  }
  return finishTarArchive(parts);
}
