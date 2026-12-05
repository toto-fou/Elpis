// SPDX-License-Identifier: MIT
/** apps/core/test/routines/vecteurs.test.ts — fonctions pures des routines validateCron, store normalisations and row reading, replayed against the recording. */
import { readFileSync } from "node:fs";

import { HttpError } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { validateCron } from "../../src/routines/cron";
import { MCP_SECRET_KEYS, routineNotificationTitle, stripMcpSecrets } from "../../src/routines/magasin";
import {
  KEEP_MAX,
  normKeep,
  normNotifyOn,
  NOTIFY_ON_VALUES,
  readRoutine,
  sanitizeRunFiles,
  sanitizeSkills,
} from "../../src/routines/rows-schema";

type Cas<E, S> = { entree: E; sortie: S };

const V = JSON.parse(readFileSync(new URL("../vecteurs/routines.json", import.meta.url), "utf-8")) as {
  constantes: {
    keep_max: number;
    notify_on: string[];
    fichiers_max: number;
    chemin_max: number;
    cles_secretes: string[];
  };
  cron: { expr: string; ok?: string; statut?: number; detail?: string }[];
  skills: Cas<unknown, string[]>[];
  keep: Cas<unknown, number>[];
  notify_on: Cas<unknown, string>[];
  titres: Cas<[string | null, number, boolean], string>[];
  fichiers: Cas<unknown, string[]>[];
  serveurs: Cas<unknown, unknown>[];
  lignes: ({ entree: Record<string, unknown> } & ({ sortie: unknown } | { erreur: string }))[];
};

describe("routines : constantes", () => {
  it("bornes et clés secrètes (référence au coffre et drapeau de la migration 0029 comprises)", () => {
    expect([KEEP_MAX, [...NOTIFY_ON_VALUES], [...MCP_SECRET_KEYS]]).toEqual([
      V.constantes.keep_max,
      V.constantes.notify_on,
      V.constantes.cles_secretes,
    ]);
  });
});

describe("validateCron", () => {
  it(`${V.cron.length} expressions : normalisation ou 400 et son message`, () => {
    const obtenu = V.cron.map(({ expr }) => {
      try {
        return { expr, ok: validateCron(expr) };
      } catch (e) {
        if (!(e instanceof HttpError)) throw e;
        return { expr, statut: e.statusCode, detail: e.detail };
      }
    });
    expect(obtenu).toEqual(V.cron);
  });
});

describe("normalisations du magasin", () => {
  it("skills, compteurs, politique de notification, titres", () => {
    expect(V.skills.map((c) => sanitizeSkills(c.entree))).toEqual(V.skills.map((c) => c.sortie));
    expect(V.keep.map((c) => normKeep(c.entree))).toEqual(V.keep.map((c) => c.sortie));
    expect(V.notify_on.map((c) => normNotifyOn(c.entree))).toEqual(V.notify_on.map((c) => c.sortie));
    expect(V.titres.map((c) => routineNotificationTitle(c.entree[0], c.entree[1], c.entree[2]))).toEqual(
      V.titres.map((c) => c.sortie),
    );
  });

  it("fichiers produits et secrets MCP retirés", () => {
    expect(V.fichiers.map((c) => sanitizeRunFiles(c.entree))).toEqual(V.fichiers.map((c) => c.sortie));
    expect(V.serveurs.map((c) => JSON.stringify(stripMcpSecrets(c.entree)))).toEqual(
      V.serveurs.map((c) => JSON.stringify(c.sortie)),
    );
  });

  it("lignes lues par readRoutine : ordre des clés, secret chiffré, ligne illisible", () => {
    for (const [i, c] of V.lignes.entries()) {
      if ("erreur" in c) expect(() => readRoutine(c.entree), `ligne ${i}`).toThrow(c.erreur);
      else expect(JSON.stringify(readRoutine(c.entree)), `ligne ${i}`).toBe(JSON.stringify(c.sortie));
    }
  });
});
