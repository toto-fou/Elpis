// SPDX-License-Identifier: MIT
/** apps/core/src/interface/feuille-css.ts — `css/style.css` servi d'un seul tenant : ses `@import` de parties développés en mémoire, version = celle des parties. */
import { existsSync, readFileSync, statSync } from "node:fs";
import type { Stats } from "node:fs";
import { join } from "node:path";

import { compresser } from "./compression";
import type { Encodage } from "./compression";

/** Feuille principale (relative à `frontend/`) : une liste ordonnée d'`@import` de parties du même dossier. */
export const FEUILLE_PRINCIPALE = "css/style.css";

const IMPORT = /^@import "([a-z][a-z0-9-]*\.css)";$/gm;

/** Parties de la feuille principale, dans l'ordre de la cascade ; un `@import` d'une autre forme n'est pas une partie. */
export function partiesFeuille(frontend: string): string[] {
  const chemin = join(frontend, FEUILLE_PRINCIPALE);
  if (!existsSync(chemin)) return [];
  const texte = readFileSync(chemin, "utf8");
  return [...texte.matchAll(IMPORT)].map((m) => `css/${m[1] ?? ""}`);
}

/** Vrai si la feuille principale est une liste de parties (sinon c'est une feuille ordinaire, servie telle quelle). */
export function estDeveloppee(frontend: string): boolean {
  return partiesFeuille(frontend).length > 0;
}

/** Fichiers dont dépend le contenu servi pour `rel` : la feuille principale et ses parties, sinon le fichier seul. */
export function sourcesServies(frontend: string, rel: string): string[] {
  return rel === FEUILLE_PRINCIPALE ? [rel, ...partiesFeuille(frontend)] : [rel];
}

/** Date et taille servies pour `rel` : celles du fichier, ou pour la feuille principale la plus récente date et la somme des tailles de ses parties. */
export function statServi(frontend: string, rel: string): Pick<Stats, "mtimeMs" | "size"> {
  const fichiers = rel === FEUILLE_PRINCIPALE ? [rel, ...partiesFeuille(frontend)] : [rel];
  let mtimeMs = 0;
  let size = 0;
  for (const f of fichiers) {
    const st = statSync(join(frontend, f));
    mtimeMs = Math.max(mtimeMs, st.mtimeMs);
    size += st.size;
  }
  return { mtimeMs, size };
}

interface Entree {
  cle: string;
  corps: Buffer;
  variantes: Partial<Record<Encodage, Promise<Buffer>>>;
}

/** Corps de la feuille principale (les parties à la suite, octet pour octet) et ses variantes compressées, recalculés quand une partie change. */
export class FeuilleDeveloppee {
  private entree: Entree | null = null;

  private readonly frontend: string;

  constructor(frontend: string) {
    this.frontend = frontend;
  }

  obtenir(encodage: Encodage | null): { version: Pick<Stats, "mtimeMs" | "size">; corps: Promise<Buffer> } {
    const version = statServi(this.frontend, FEUILLE_PRINCIPALE);
    const cle = `${version.mtimeMs}:${version.size}`;
    if (this.entree?.cle !== cle) {
      const corps = Buffer.concat(
        partiesFeuille(this.frontend).map((p) => readFileSync(join(this.frontend, p))),
      );
      this.entree = { cle, corps, variantes: {} };
    }
    const e = this.entree;
    if (encodage === null) return { version, corps: Promise.resolve(e.corps) };
    return { version, corps: (e.variantes[encodage] ??= compresser(e.corps, encodage, false)) };
  }
}
