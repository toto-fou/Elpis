// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/restore-marker.test.ts — the server's « restore interrupted » marker has a consumer in the editor: read, exported, relayed to the template, dismissible from the banner. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "../../src");
const lire = (...p: string[]): string => readFileSync(join(SRC, ...p), "utf8");

describe("interrupted restore marker", () => {
  it("the files module reads it, lets it be dismissed and exports it", () => {
    const js = lire("features", "editor", "fichiers.ts");
    expect(js).toContain("last_restore_incomplete");
    expect(js).toContain("restore-marker");
    const surface = js.split("// -- Public surface").at(-1) ?? "";
    for (const nom of ["restoreIncomplete", "dismissRestoreIncomplete", "restoreIncompleteWhen"]) {
      expect(js, `${nom} missing from the module`).toMatch(new RegExp(`\\b${nom}\\b`));
      expect(surface, `${nom} not exported`).toContain(nom);
    }
  });

  it("the editor relays it to the template", () => {
    const js = lire("features", "editor", "editeur.ts");
    expect(js.split("restoreIncomplete").length - 1).toBeGreaterThanOrEqual(2);
    expect(js).toContain("dismissRestoreIncomplete");
  });

  it("the template shows a dismissible banner", () => {
    const html = lire("components", "editor", "MenuEditeur.vue");
    expect(html).toContain('v-if="ed.restoreIncomplete"');
    expect(html).toContain("ed.dismissRestoreIncomplete()");
  });
});
