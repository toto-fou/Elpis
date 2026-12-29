// SPDX-License-Identifier: MIT
/** packages/locks/src/balayage.ts — stale `flock` lock files: removed after 24 h when nobody holds them any more, from `/proc/locks`. */
import { lstat, readdir, readFile, unlink } from "node:fs/promises";
import path from "node:path";

import { bestEffort, isErrno, warnThrottled } from "@elpis/common";

export const JOUR_S = 86_400;

const ABSENT = (e: unknown): boolean => isErrno(e, "ENOENT") || isErrno(e, "ENOTDIR");

/** Numéros d'inode portant un `flock` en ce moment (`/proc/locks`, détenteurs en attente compris) ; `null` si la table est illisible. */
export async function inodesVerrouilles(source = "/proc/locks"): Promise<Set<string> | null> {
  const texte = await bestEffort(
    "locks: read of the kernel lock table",
    async () => readFile(source, "utf8"),
    ABSENT,
  );
  if (texte === undefined) return null;
  const inodes = new Set<string>();
  for (const ligne of texte.split("\n")) {
    const m = /^\d+:\s+(?:->\s+)?FLOCK\s+\S+\s+\S+\s+\d+\s+[0-9a-f]+:[0-9a-f]+:(\d+)\s/u.exec(ligne);
    if (m?.[1] !== undefined) inodes.add(m[1]);
  }
  return inodes;
}

/** Removes the files of `dossier` older than `maxAgeS` whose `flock` is free; each is checked again (date, inode) just before. */
export async function retirerVerrousLibres(
  dossier: string,
  maxAgeS: number,
  verrouilles: ReadonlySet<string>,
  maintenant: number,
): Promise<number> {
  const noms = await bestEffort("locks: listing of the lock directory", async () => readdir(dossier), ABSENT);
  if (noms === undefined) return 0;
  let retires = 0;
  const limite = maintenant - maxAgeS;
  for (const nom of noms) {
    const fichier = path.join(dossier, nom);
    try {
      const st = await lstat(fichier, { bigint: true });
      if (!st.isFile() || Number(st.mtimeMs) / 1000 > limite || verrouilles.has(String(st.ino))) continue;
      const encore = await lstat(fichier, { bigint: true });
      if (encore.ino !== st.ino || Number(encore.mtimeMs) / 1000 > limite) continue;
      await unlink(fichier);
      retires += 1;
    } catch (e) {
      // un fichier retiré par un autre balayage entre-temps n'est pas une anomalie
      if (!isErrno(e, "ENOENT")) warnThrottled("locks: stale lock file not removed", e);
    }
  }
  return retires;
}

/** Fichiers-verrous de plus de `maxAgeS` dont le `flock` est libre, dans chacun des `dossiers` ; rien n'est supprimé si `/proc/locks` est illisible. */
export async function balayerVerrousPerimes(
  dossiers: readonly string[],
  maxAgeS = JOUR_S,
  maintenant = Date.now() / 1000,
): Promise<number> {
  const verrouilles = await inodesVerrouilles();
  if (verrouilles === null) return 0;
  let retires = 0;
  for (const dossier of dossiers)
    retires += await retirerVerrousLibres(dossier, maxAgeS, verrouilles, maintenant);
  return retires;
}
