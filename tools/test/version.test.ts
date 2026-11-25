// SPDX-License-Identifier: MIT
/** tools/test/version.test.ts — rangement des fragments `changes/` dans la section d'une version. */
import { describe, expect, it } from "vitest";
import { assembler } from "../version.mts";

describe("assembler", () => {
  it("crée les sous-titres dans l'ordre des types", () => {
    const out = assembler("", { fixed: ["- b"], added: ["- a1", "- a2"] });
    expect(out).toBe("\n\n### Added\n\n- a1\n- a2\n\n### Fixed\n\n- b\n");
  });

  it("garde le texte existant et complète un sous-titre présent", () => {
    const corps = "\n### Added\n\n- old\n\n### Fixed\n\n- f\n";
    const out = assembler(corps, { added: ["- new"], security: ["- s"] });
    expect(out).toBe("\n### Added\n\n- old\n- new\n\n### Fixed\n\n- f\n\n### Security\n\n- s\n");
  });

  it("sans fragment, rend le corps inchangé", () => {
    expect(assembler("\n- x\n", {})).toBe("\n- x\n");
  });
});
