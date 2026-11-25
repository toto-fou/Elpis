// SPDX-License-Identifier: MIT
/** apps/core/test/caracterisation/routes-par-mode.test.ts — fige l'ensemble des routes HTTP montées par APP_MODE (main, admin) ; un écart est un changement de comportement à justifier. */
import { describe, expect, it } from "vitest";

import { demarrerCore } from "../contracts/aides";

describe("routes montées par mode", () => {
  it.each(["main", "admin"] as const)("mode %s", async (mode) => {
    const core = await demarrerCore(mode);
    try {
      const routes = core.app.elpis.routes.flatMap((r) => r.methodes.map((m) => `${m} ${r.chemin}`)).sort();
      await expect(`${routes.join("\n")}\n`).toMatchFileSnapshot(`./routes-${mode}.txt`);
    } finally {
      await core.fermer();
    }
  });
});
