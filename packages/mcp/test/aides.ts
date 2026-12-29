// SPDX-License-Identifier: MIT
/** packages/mcp/test/aides.ts — reading of the recorded vectors, replay of value/error, journal silencieux et coffre simulé des tests. */
import { readFileSync } from "node:fs";

import { brancherJournal } from "@elpis/common";
import { overrideConfig } from "@elpis/config";
import { expect } from "vitest";

import { setManifestEnvironment, SecretMcpIndisponible, secretsDeJson, secretsEnJson } from "../src";
import type { CoffreMcp, Journal, MotifSecretMcp, SecretsServeur } from "../src";

export function lireVecteurs<T>(nom: string): T {
  return JSON.parse(readFileSync(new URL(`./vecteurs/${nom}.json`, import.meta.url), "utf-8")) as T;
}

/** The manifest as an instance installed in `root` reads it, interpreters fixed; returns the function that puts everything back. */
export function instanceIn(root: string, python: string, node: string): () => void {
  const undo = [
    setManifestEnvironment({ python, node }),
    overrideConfig({ PROJECT_ROOT: root, DATA_DIR: root }),
  ];
  return () => undo.forEach((f) => f());
}

export type Issue = { valeur: unknown } | { erreur: string; message: string };

/** Erreurs du domaine : leur message, montré à l'utilisateur, est comparé à l'identique. */
const DOMAINE = new Set(["InvalidPair", "StdioRefused", "UrlNotAllowed"]);

function nomErreur(e: unknown): string {
  return e instanceof Error ? e.constructor.name : typeof e;
}

/** Replays `f` against `{valeur}` or `{erreur, message}`; the message is compared for the domain errors or when `avecMessage`. */
export async function rejouer(
  f: () => unknown,
  attendu: Issue,
  contexte: string,
  avecMessage = false,
): Promise<void> {
  let obtenu: Issue;
  try {
    obtenu = { valeur: await f() };
  } catch (e) {
    obtenu = { erreur: nomErreur(e), message: e instanceof Error ? e.message : String(e) };
  }
  if (!("erreur" in attendu)) {
    expect(obtenu, contexte).toEqual({ valeur: attendu.valeur });
    return;
  }
  expect("erreur" in obtenu ? obtenu.erreur : obtenu, contexte).toBe(attendu.erreur);
  if (avecMessage || DOMAINE.has(attendu.erreur))
    expect((obtenu as { message: string }).message, contexte).toBe(attendu.message);
}

export interface Ligne {
  niveau: string;
  domaine: string;
  message: string;
}

/** Journal capturé (et muet) : chaque ligne avec son niveau et son domaine. */
export function capturerJournal(): Ligne[] {
  const lignes: Ligne[] = [];
  brancherJournal((domaine: string): Journal => {
    const ecrire =
      (niveau: string) =>
      (...args: unknown[]): void => {
        lignes.push({
          niveau,
          domaine,
          message: args.map((a) => (a instanceof Error ? a.message : String(a))).join(" "),
        });
      };
    return { debug: ecrire("debug"), info: ecrire("info"), warn: ecrire("warn"), error: ecrire("error") };
  });
  return lignes;
}

export interface CoffreSimule {
  coffre: CoffreMcp;
  secrets: Map<number, { p: number | null; serveur: string; v: SecretsServeur; version: number }>;
  pannes: Map<number, MotifSecretMcp>;
}

/** Coffre en mémoire : un secret par id, propriétaire et serveur vérifiés, valeur relue par son JSON ; `pannes` force un motif de lecture. */
export function coffreSimule(): CoffreSimule {
  const secrets: CoffreSimule["secrets"] = new Map();
  const pannes = new Map<number, MotifSecretMcp>();
  let suivant = 1;
  const coffre: CoffreMcp = {
    lire: async (_b, p, id, serveur) => {
      const panne = pannes.get(id);
      if (panne) throw new SecretMcpIndisponible(panne, "simulé");
      const s = secrets.get(id);
      if (!s || s.p !== p || s.serveur !== serveur) throw new SecretMcpIndisponible("missing", "absent");
      return secretsDeJson(secretsEnJson(s.v));
    },
    ecrire: async (_b, p, serveur, v, id) => {
      const s = id === null ? undefined : secrets.get(id);
      if (s && s.p === p && s.serveur === serveur) {
        secrets.set(id as number, { ...s, v, version: s.version + 1 });
        pannes.delete(id as number);
        return id as number;
      }
      const nouveau = suivant++;
      secrets.set(nouveau, { p, serveur, v, version: 1 });
      return nouveau;
    },
    supprimer: async (_b, p, id, serveur) => {
      const s = secrets.get(id);
      if (s && s.p === p && s.serveur === serveur) secrets.delete(id);
    },
  };
  return { coffre, secrets, pannes };
}
