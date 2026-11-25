// SPDX-License-Identifier: MIT
/** frontend/test/editor/marqueur-restauration.test.ts — le marqueur « restauration interrompue » du serveur a un consommateur côté éditeur : lu, exporté, relayé au gabarit, acquittable depuis le bandeau. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "../../src");
const lire = (...p: string[]): string => readFileSync(join(SRC, ...p), "utf8");

describe("marqueur de restauration interrompue", () => {
  it("le module des fichiers le lit, permet de l'acquitter et l'exporte", () => {
    const js = lire("features", "editor", "fichiers.ts");
    expect(js).toContain("last_restore_incomplete");
    expect(js).toContain("restore-marker");
    const publique = js.split("// -- Public surface").at(-1) ?? "";
    for (const nom of ["restoreIncomplete", "dismissRestoreIncomplete", "restoreIncompleteWhen"]) {
      expect(js, `${nom} absent du module`).toMatch(new RegExp(`\\b${nom}\\b`));
      expect(publique, `${nom} non exporté`).toContain(nom);
    }
  });

  it("l'éditeur le relaie au gabarit", () => {
    const js = lire("features", "editor", "editeur.ts");
    expect(js.split("restoreIncomplete").length - 1).toBeGreaterThanOrEqual(2);
    expect(js).toContain("dismissRestoreIncomplete");
  });

  it("le gabarit affiche un bandeau acquittable", () => {
    const html = lire("components", "editor", "MenuEditeur.vue");
    expect(html).toContain('v-if="ed.restoreIncomplete"');
    expect(html).toContain("ed.dismissRestoreIncomplete()");
  });
});
