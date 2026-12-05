// SPDX-License-Identifier: MIT
/** packages/security/test/aides.ts — recorded vectors, class of the errors thrown and captured log. */
import { readFileSync } from "node:fs";

import { parseConfigFile } from "@elpis/config";
import type { UNREADABLE } from "@elpis/config";

import { brancherJournal } from "../src/ports";
import type { Journal } from "../src/ports";

export type Resultat<T = unknown> = { sortie?: T; erreur?: string };
export type Cas<E, T = unknown> = { entree: E } & Resultat<T>;
type Dict = Record<string, unknown>;

export interface Vecteurs {
  maintenant: number;
  base64: Cas<string, string>[];
  fernet: {
    cles: Record<string, string>;
    jetons: {
      cle: string;
      iv: string;
      heure: string;
      clair_hex: string;
      clair: string | null;
      jeton: string;
    }[];
    alteres: ({
      nom: string;
      cle: string;
      jeton: string;
    } & Resultat<string>)[];
    ttl: ({
      nom: string;
      cle: string;
      jeton: string;
      ttl: string;
      maintenant: string;
    } & Resultat<string>)[];
    derivation: Cas<string, string>[];
    coercition: (Cas<string, string> & { effective: string | null })[];
  };
  chemins_cle: Cas<string, string>[];
  source_cle: {
    nom: string;
    env: string | null;
    config: unknown;
    fichier: string | null;
    fichier_octets: boolean;
    cle: string | null;
  }[];
  mots_de_passe: ({ mot_de_passe: string; sel: string } & Resultat<string>)[];
  hex: Cas<string, string>[];
  compare_digest: ({ a: string | { hex: string }; b: string | { hex: string } } & Resultat<boolean>)[];
  empreintes_jetons: Cas<string, string>[];
  pwhash_threads: { entree: string | null; sortie: number }[];
  identite: {
    signatures: {
      identite: Dict;
      cle: string;
      /** A finite time, or the text of a non-finite one ("NaN", "Infinity", "-Infinity"). */
      now: number | string;
      /** Whether the TypeScript signer writes this identity at this time (it refuses a non-finite time and an ill-formed name). */
      signe: boolean;
      entete: string;
      verifications: { ecart: number; skew?: number; sortie: Dict | null }[];
    }[];
    signatures_refusees: ({ identite?: Dict; revendications?: Dict; cle: string } & Resultat<string>)[];
    verifications: ({ nom: string; entete: string; cle: string } & Resultat<Dict | null>)[];
    revendications: {
      nom?: string;
      revendications?: Dict;
      cle?: string;
      aud: string;
      now?: number;
      entete: string;
      verifications?: { ecart: number; aud: string; skew: number | null; sortie: Dict | null }[];
      verify?: Dict | null;
      sortie?: Dict | null;
    }[];
    depuis_dict: Cas<Dict, Dict | null>[];
    depuis_meta: Cas<unknown, Dict | null>[];
    registre: {
      plage: [number, number];
      suite: Dict[];
      ids: number[];
      noms: string[];
      courant: Dict;
      hors_contexte: Requetes;
      dans_le_contexte: Requetes;
      apres_contexte: Requetes;
    };
  };
}

export interface Requetes {
  usernames: Resultat[];
  utilisateurs: Resultat[];
  profils: Resultat[];
  imposes: Resultat[];
}

export const vecteurs = JSON.parse(
  readFileSync(new URL("./vecteurs/securite.json", import.meta.url), "utf-8"),
) as Vecteurs;

/** `app.encryption_key` as the config.json schema reads a raw value of the file. */
export function keyFromConfig(raw: unknown): string | typeof UNREADABLE {
  return parseConfigFile({ app: { encryption_key: raw } }).file.app.encryption_key;
}

export function categorie(e: unknown): string {
  return e instanceof Error ? e.constructor.name : typeof e;
}

/** `{sortie}` or `{erreur: class name}`, the form of a recorded result. */
export function essai<T>(fn: () => T): Resultat<T> {
  try {
    return { sortie: fn() };
  } catch (e) {
    return { erreur: categorie(e) };
  }
}

export async function essaiAsync<T>(fn: () => Promise<T>): Promise<Resultat<T>> {
  try {
    return { sortie: await fn() };
  } catch (e) {
    return { erreur: categorie(e) };
  }
}

/** The recorded result, reduced to the keys present (`sortie` may be `null`). */
export function attendu<T>(r: Resultat<T>): Resultat<T> {
  return r.erreur !== undefined ? { erreur: r.erreur } : { sortie: r.sortie as T };
}

const NIVEAUX = { debug: "DEBUG", info: "INFO", warn: "WARNING", error: "ERROR", fatal: "CRITICAL" } as const;

/** Branche un journal qui note `[niveau, "[domaine] message"]`, as `[level, "[domain] message"]`. */
export function capturerJournal(): string[][] {
  const lignes: string[][] = [];
  brancherJournal((domaine) => {
    const noter =
      (niveau: keyof typeof NIVEAUX) =>
      (...args: unknown[]): void => {
        lignes.push([NIVEAUX[niveau], `[${domaine}] ${args.map(String).join(" ")}`]);
      };
    const journal: Journal = {
      debug: noter("debug"),
      info: noter("info"),
      warn: noter("warn"),
      error: noter("error"),
      fatal: noter("fatal"),
    };
    return journal;
  });
  return lignes;
}
