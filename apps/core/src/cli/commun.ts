// SPDX-License-Identifier: MIT
/** apps/core/src/cli/commun.ts — ce que partagent les commandes d'exploitation de `./elpis` : sorties, base ouverte au premier usage, journal sur stderr. */
import type { Base } from "@elpis/db";
import { ouvrirBase, reglagesBase } from "@elpis/db";

import { Journal } from "../journal";
import type { Exit } from "./arguments";

/** Sorties d'une commande (le processus, ou des tampons dans les tests). */
export interface Sorties {
  sortie(texte: string): void;
  erreur(texte: string): void;
}

export const sortiesProcessus: Sorties = {
  sortie: (t) => process.stdout.write(t),
  erreur: (t) => process.stderr.write(t),
};

/** Help or usage error written as is; returns its exit code. */
export function sortieArguments(lu: Exit, s: Sorties): number {
  if (lu.stdout) s.sortie(lu.stdout);
  if (lu.stderr) s.erreur(lu.stderr);
  return lu.code;
}

/** Configuration database opened on first use (nothing is created before). */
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

/** Silent journal: on the command line, logs go to the SSE bus only (nothing on the console). */
export function journalCli(): Journal {
  return new Journal({ niveau: "silent" });
}
