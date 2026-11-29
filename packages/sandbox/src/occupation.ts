// SPDX-License-Identifier: MIT
/** packages/sandbox/src/occupation.ts — taille d'un bac (`du -sb`) et occupation en cache par compte (`_sandbox_size_bytes`, `sandbox_usage_bytes`, `bump`, `invalidate`), sans appel Docker (feuille partagée). */
import { execFile } from "node:child_process";
import { lstat, readdir, stat } from "node:fs/promises";
import { join } from "node:path";

import { warnThrottled, integerFromText } from "@elpis/common";

import { warnUnlessAbsent } from "./absence";
import { which } from "./outils-hote";

const USAGE_TTL_S = 30;
/** Au-delà de ce remplissage, un chemin qui fait respecter le quota recalcule au lieu de croire le cache. */
const USAGE_EXACT_ABOVE_PCT = 0.9;
const DU_DELAI_MS = 15_000;
async function estDossierSuivi(chemin: string): Promise<boolean> {
  try {
    return (await stat(chemin)).isDirectory();
  } catch (e) {
    warnUnlessAbsent("[sandbox] usage path unreadable", e);
    return false;
  }
}

/** Repli de `du` : `os.walk` sans suivre les liens, taille `lstat` de chaque fichier. */
async function parcourir(dossier: string): Promise<number> {
  let total = 0;
  let entrees;
  try {
    entrees = await readdir(dossier, { withFileTypes: true });
  } catch (e) {
    warnUnlessAbsent("[sandbox] usage directory unreadable", e);
    return 0;
  }
  for (const e of entrees) {
    const chemin = join(dossier, e.name);
    if (e.isDirectory()) total += await parcourir(chemin);
    else if (!(e.isSymbolicLink() && (await estDossierSuivi(chemin)))) {
      try {
        total += (await lstat(chemin)).size;
      } catch (e) {
        warnUnlessAbsent("[sandbox] usage entry unreadable", e);
        continue;
      }
    }
  }
  return total;
}

function du(racine: string): Promise<number | null> {
  if (which("du") === null) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile("du", ["-sb", racine], { timeout: DU_DELAI_MS, encoding: "utf8" }, (erreur, sortie) => {
      const premier = !erreur && sortie.trim() ? sortie.split(/\s+/u)[0] : undefined;
      resolve(integerFromText(premier ?? "", { trim: false, sign: "none", unbounded: true }) ?? null);
    });
  });
}

/** `_sandbox_size_bytes` : `du -sb`, sinon somme des tailles des fichiers (liens non suivis). */
export async function tailleBac(racine: string): Promise<number> {
  return (await du(racine)) ?? (await parcourir(racine));
}

const cache = new Map<string, { t: number; octets: number; uid: number }>();
const enCours = new Map<string, Promise<number>>();

const maintenantS = (): number => performance.now() / 1000;

/** `sandbox_usage_bytes` : occupation gardée `maxAgeS` par (compte, racine), un seul calcul à la fois ; `quotaBytes` : recalculée près de la limite. */
export async function sandboxUsageBytes(
  uid: number,
  racine: string,
  o: { maxAgeS?: number; quotaBytes?: number } = {},
): Promise<number> {
  const maxAgeS = o.maxAgeS ?? USAGE_TTL_S;
  const quota = o.quotaBytes ?? 0;
  const cle = `${uid}\0${racine}`;
  const valide = (): number | null => {
    const hit = cache.get(cle);
    if (hit === undefined || maxAgeS <= 0 || maintenantS() - hit.t > maxAgeS) return null;
    return quota > 0 && hit.octets >= quota * USAGE_EXACT_ABOVE_PCT ? null : hit.octets;
  };
  let v = valide();
  if (v !== null) return v;
  for (let vol = enCours.get(cle); vol !== undefined; vol = enCours.get(cle)) {
    await vol.catch((e: unknown) => warnThrottled("[sandbox] concurrent usage measurement failed", e));
    v = valide();
    if (v !== null) return v;
  }
  const calcul = tailleBac(racine).then((octets) => {
    cache.set(cle, { t: maintenantS(), octets, uid });
    return octets;
  });
  enCours.set(cle, calcul);
  try {
    return await calcul;
  } finally {
    enCours.delete(cle);
  }
}

/** `bump_sandbox_usage` : delta d'une écriture connue appliqué à toutes les racines du compte, sans relancer `du` ni rajeunir la mesure. */
export function bumpSandboxUsage(uid: number, delta: number): void {
  for (const [cle, hit] of cache)
    if (hit.uid === uid) cache.set(cle, { ...hit, octets: Math.max(0, hit.octets + delta) });
}

/** `invalidate_sandbox_usage` : recalcul au prochain accès, pour toutes les racines du compte. */
export function invalidateSandboxUsage(uid: number): void {
  for (const [cle, hit] of [...cache]) if (hit.uid === uid) cache.delete(cle);
}

/** `reset_sandbox_usage_cache` (tests). */
export function oublierOccupations(): void {
  cache.clear();
}
