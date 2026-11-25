// SPDX-License-Identifier: MIT
/** frontend/test/reglages/defauts-miroir.test.ts — le front miroite les défauts des réglages du serveur (modale.ts), le mode sombre « Système » lit la préférence de l'OS, et le défaut de l'interrupteur des outils est le même dans le chat. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "../../src");
const lire = (...p: string[]): string => readFileSync(join(SRC, ...p), "utf8");

describe("défauts des réglages côté front", () => {
  it("miroite le défaut du mode sombre automatique et suit le système", () => {
    expect(lire("features", "reglages", "modale.ts")).toContain("d.dark_mode_auto ??= false");
    const apparence = lire("features", "reglages", "apparence.ts");
    expect(apparence).toContain("prefers-color-scheme: dark");
    expect(apparence).toContain(
      "settings.value.dark_mode_auto ? prefereSombre.value : !!settings.value.dark_mode",
    );
  });

  it.each(["voice_input_enabled", "voice_reply_enabled", "voice_reply_tools_enabled"])(
    "« %s » a son défaut miroir",
    (cle) => {
      expect(lire("features", "reglages", "modale.ts")).toContain(`d.${cle} ??= false`);
    },
  );

  it("l'interrupteur des outils a le même défaut (actif) dans les réglages et dans le chat", () => {
    expect(lire("features", "reglages", "modale.ts")).toContain("d.enable_mcp ??= true;");
    expect(lire("features", "chat", "coeur", "generation.ts")).toContain(
      "const mcp = r.settings.value.enable_mcp !== false;",
    );
  });
});
