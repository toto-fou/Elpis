// SPDX-License-Identifier: MIT
/** apps/core/test/hygiene-temporaires.test.ts — les temporaires d'environnement des tests vivent sous le dossier du run et disparaissent avec lui. */
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import miseEnPlace from "../../../vitest.mise-en-place.mjs";
import { DOSSIER_MOTEUR } from "./moteur-environnement";

const AVANT = { tmp: process.env["VITEST_ELPIS_TMP"] };

afterEach(() => {
  if (AVANT.tmp === undefined) delete process.env["VITEST_ELPIS_TMP"];
  else process.env["VITEST_ELPIS_TMP"] = AVANT.tmp;
});

describe("temporaires d'environnement des tests", () => {
  it("le dossier du moteur de ce fichier est sous le dossier du run", () => {
    expect(AVANT.tmp).toBeTruthy();
    expect(DOSSIER_MOTEUR.startsWith(realpathSync(AVANT.tmp ?? "") + path.sep)).toBe(true);
    expect(existsSync(DOSSIER_MOTEUR)).toBe(true);
  });

  it("la fin du run supprime ce qu'un fichier arrêté avant son nettoyage a laissé", () => {
    const fin = miseEnPlace();
    const run = process.env["VITEST_ELPIS_TMP"] ?? "";
    const laisse = path.join(run, "elpis-moteur-test-oublie", "user_db");
    mkdirSync(laisse, { recursive: true });
    expect([existsSync(run), existsSync(laisse)]).toEqual([true, true]);
    fin();
    expect([existsSync(run), existsSync(laisse)]).toEqual([false, false]);
  });
});
