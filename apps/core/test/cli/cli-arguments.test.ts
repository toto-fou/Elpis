// SPDX-License-Identifier: MIT
/** apps/core/test/cli/cli-arguments.test.ts — lignes de commande de ./elpis backup et db lues comme argparse : vecteurs du Python 3.13 rejoués. */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { lireArguments } from "../../src/cli/arguments";
import type { Commande } from "../../src/cli/arguments";
import { COMMANDE_BASE } from "../../src/cli/base";
import { COMMANDE_SAUVEGARDE } from "../../src/cli/sauvegarde";

interface Cas {
  argv: string[];
  valeurs?: Record<string, unknown>;
  code?: number;
  stdout?: string;
  stderr?: string;
}

const V = JSON.parse(
  readFileSync(new URL("../vecteurs/cli-arguments.json", import.meta.url), "utf-8"),
) as Record<string, Cas[]>;

function rejouer(nom: string, commande: Commande): void {
  describe(`./elpis ${nom}`, () => {
    for (const cas of V[nom] ?? [])
      it(JSON.stringify(cas.argv), () => {
        const lu = lireArguments(commande, cas.argv);
        if (cas.valeurs) expect(lu).toEqual({ valeurs: cas.valeurs });
        else expect(lu).toEqual({ code: cas.code, stdout: cas.stdout, stderr: cas.stderr });
      });
  });
}

describe("vecteurs", () => {
  it("chaque commande a ses cas", () => {
    expect(Object.keys(V).sort()).toEqual(["backup", "db"]);
    for (const cas of Object.values(V)) expect(cas.length).toBeGreaterThan(20);
  });
});

rejouer("backup", COMMANDE_SAUVEGARDE);
rejouer("db", COMMANDE_BASE);
