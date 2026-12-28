// SPDX-License-Identifier: MIT
/** apps/core/test/legacy/erreurs.test.ts — the Python-shaped errors a route may throw: the desktop zone's OverflowError (400), any other one (500). */
import { ErreurPython } from "@elpis/common/legacy";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";

import type { DefinitionRoute } from "../../src/routes";
import { appTest, lignesJournal } from "../aides";

const route = (methode: DefinitionRoute["methode"], chemin: string, traiter: DefinitionRoute["traiter"]) => ({
  methode,
  chemin,
  processus: ["main"] as const,
  acces: "public" as const,
  traiter,
});

let app: FastifyInstance;

beforeAll(async () => {
  app = await appTest({
    familles: [
      {
        nom: "essai",
        routes: [
          route("GET", "/hors-bornes", () => {
            throw new ErreurPython("OverflowError", "Python int too large to convert to SQLite INTEGER");
          }),
          route("GET", "/valeur-invalide", () => {
            throw new ErreurPython("ValueError", "invalid literal for int()");
          }),
        ],
      },
    ],
  });
});

afterAll(async () => {
  await app.close();
});

describe("Python-shaped errors", () => {
  it("OverflowError Python de n'importe quelle route : 400 « Paramètre hors bornes. », détail au journal seulement", async () => {
    const avant = lignesJournal.length;
    const r = await app.inject({ method: "GET", url: "/hors-bornes?token=secret-x" });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toEqual({ detail: "Parameter out of bounds." });
    const journal = lignesJournal.slice(avant).join("\n");
    expect(journal).toContain("[400] parameter out of bounds on /hors-bornes");
    expect(journal).toContain('OverflowError("Python int too large to convert to SQLite INTEGER")');
    expect(journal).not.toContain("secret-x");
  });

  it("une autre erreur Python reste une panne serveur 500", async () => {
    const r = await app.inject({ method: "GET", url: "/valeur-invalide" });
    expect(r.statusCode).toBe(500);
    expect(r.body).toBe("Internal Server Error");
  });
});
