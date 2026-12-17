// SPDX-License-Identifier: MIT
/** apps/frontend/test/tools/vocabulary.test.ts — vocabulaire français des pages outils : aucun libellé anglais ou jargon retiré ne revient dans les gabarits. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "../../src/components");
const lire = (f: string): string => readFileSync(join(SRC, f), "utf8");

const INTERDITS: Array<[string, string[]]> = [
  ["routines/RoutineForm.vue", ["Générer un token", ">Token ", "System prompt", "pendant le run"]],
];

describe("vocabulaire des pages outils", () => {
  it.each(INTERDITS)("%s ne contient plus les libellés retirés", (fichier, mots) => {
    const source = lire(fichier);
    for (const m of mots) expect(source, m).not.toContain(m);
  });
});
