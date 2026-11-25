// SPDX-License-Identifier: MIT
/** apps/core/test/characterization/routes-per-mode.test.ts — freezes the HTTP routes and their access level mounted per APP_MODE (main, admin); any difference is a behaviour change to justify. */
import { describe, expect, it } from "vitest";

import { demarrerCore } from "../contracts/aides";

describe("routes mounted per mode", () => {
  it.each(["main", "admin"] as const)("mode %s", async (mode) => {
    const core = await demarrerCore(mode);
    try {
      const routes = core.app.elpis.routes
        .flatMap((r) => r.methodes.map((m) => `${m} ${r.chemin} [${r.acces}]`))
        .sort();
      await expect(`${routes.join("\n")}\n`).toMatchFileSnapshot(`./routes-${mode}.txt`);
    } finally {
      await core.fermer();
    }
  });
});
