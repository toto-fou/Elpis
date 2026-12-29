// SPDX-License-Identifier: MIT
/** apps/core/src/relay/tar.ts — tar archive of a skills folder for its mirror on the tool host: ordinary files only, sorted by path. */
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { finishTarArchive, tarMember } from "@elpis/common";

/** Ordinary files under a folder: links are left out and a linked folder is never entered (`readdir` with `recursive` enters it). */
function filesUnder(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((e) => {
    const path = join(folder, e.name);
    if (e.isDirectory()) return filesUnder(path);
    return e.isFile() ? [path] : [];
  });
}

/** Anything under a `__pycache__` is left out. */
export function archiverDossier(racine: string): Buffer {
  const paths = filesUnder(racine).filter((p) => !p.split(sep).includes("__pycache__"));
  const names = paths.map((p) => relative(racine, p)).sort();
  const members = names.flatMap((name) => {
    const path = join(racine, name);
    const { mode, mtimeMs } = lstatSync(path);
    const mtime = Math.trunc(mtimeMs / 1000);
    return tarMember({ name, type: "0", mode: mode & 0o7777, mtime, content: readFileSync(path) });
  });
  return finishTarArchive(members);
}
