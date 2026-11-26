// SPDX-License-Identifier: MIT
/** apps/core/src/cli/commun.ts — ce que partagent les commandes d'exploitation de `./elpis` : sorties, base ouverte au premier usage, journal sur stderr. */
import type { Base } from "@elpis/db";
import { ouvrirBase, reglagesBase } from "@elpis/db";

import { Journal } from "../journal";
import type { Lecture } from "./arguments";

/** Sorties d'une commande (le processus, ou des tampons dans les tests). */
export interface Sorties {
  sortie(texte: string): void;
  erreur(texte: string): void;
}

export const sortiesProcessus: Sorties = {
  sortie: (t) => process.stdout.write(t),
  erreur: (t) => process.stderr.write(t),
};

/** Aide ou erreur d'argparse écrite telle quelle ; `null` si la ligne de commande est lue. */
export function sortieArguments(lu: Lecture, s: Sorties): number | null {
  if ("valeurs" in lu) return null;
  if (lu.stdout) s.sortie(lu.stdout);
  if (lu.stderr) s.erreur(lu.stderr);
  return lu.code;
}

/** Base de la configuration ouverte au premier usage, comme la connexion paresseuse de Python (rien n'est créé avant). */
export function baseALaDemande(ouvrir: () => Base = () => ouvrirBase(reglagesBase())): {
  readonly base: Base;
  fermer(): Promise<void>;
} {
  let reelle: Base | null = null;
  const base = new Proxy({} as Base, {
    get(_cible, cle) {
      reelle ??= ouvrir();
      const v = Reflect.get(reelle, cle, reelle) as unknown;
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(reelle) : v;
    },
  });
  return {
    base,
    async fermer() {
      if (reelle !== null) await reelle.fermer();
    },
  };
}

/** Journal muet : en ligne de commande, le Python verse ses journaux au seul bus SSE (rien sur la console). */
export function journalCli(): Journal {
  return new Journal({ niveau: "silent" });
}
