// SPDX-License-Identifier: MIT
/** packages/locks/src/distants.ts — dossiers de données sur un système de fichiers réseau, où O_EXCL et les verrous ne tiennent pas (verrou_fichier.systemes_distants, `./elpis doctor`). */
import { readFileSync } from "node:fs";

import { bestEffort, realpathLenient, trimEndChars } from "@elpis/common";

export const SYSTEMES_DISTANTS: ReadonlySet<string> = new Set([
  "nfs",
  "nfs4",
  "cifs",
  "smb3",
  "smbfs",
  "9p",
  "ceph",
  "glusterfs",
  "afs",
  "lustre",
  "gpfs",
  "vboxsf",
  "davfs",
  "fuse.sshfs",
  "fuse.glusterfs",
  "fuse.s3fs",
  "fuse.rclone",
  "fuse.davfs2",
  "fuse.vmhgfs-fuse",
  "fuse.ceph-fuse",
  "fuse.gcsfuse",
]);

/** `_decoder_montage` : échappements octaux de /proc/self/mounts (`\040` pour l'espace). */
function decoderMontage(champ: string): string {
  return champ.replace(/\\([0-7]{3})/gu, (_t, o: string) => String.fromCharCode(parseInt(o, 8)));
}

/** `systemes_distants` : `[chemin, type]` des chemins sur un système réseau ou contenant un montage réseau, triés ; `null` si la table des montages est illisible. */
export function systemesDistants(
  chemins: readonly string[],
  montagesTexte?: string,
  source = "/proc/self/mounts",
): [string, string][] | null {
  const texte =
    montagesTexte ?? bestEffort("locks: read of the mount table", () => readFileSync(source, "utf-8"));
  if (texte === undefined) return null;
  const points = texte
    .split("\n")
    .map((ligne) => ligne.split(/[ \t]+/u).filter((champ) => champ !== ""))
    .filter((m) => m.length > 2)
    .map((m) => [decoderMontage(m[1] as string), m[2] as string] as const)
    .map((p, i) => [p, i] as const)
    .sort((a, b) => [...b[0][0]].length - [...a[0][0]].length || a[1] - b[1])
    .map(([p]) => p);
  const out = new Map<string, [string, string]>();
  const ajouter = (c: string, fs: string): void => void out.set(`${c}\0${fs}`, [c, fs]);
  for (const c of chemins) {
    const reel = realpathLenient(c);
    for (const [point, fs] of points) {
      if (reel === point || reel.startsWith(`${trimEndChars(point, "/")}/`)) {
        if (SYSTEMES_DISTANTS.has(fs)) ajouter(c, fs);
        break;
      }
    }
    for (const [point, fs] of points)
      if (SYSTEMES_DISTANTS.has(fs) && point.startsWith(`${trimEndChars(reel, "/")}/`)) ajouter(point, fs);
  }
  return [...out.values()].sort((a, b) =>
    a[0] !== b[0] ? (a[0] < b[0] ? -1 : 1) : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0,
  );
}
