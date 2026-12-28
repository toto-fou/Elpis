// SPDX-License-Identifier: MIT
/** apps/core/test/contracts/config.test.ts — contract of the public configuration, replayed against the real core. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CONTRATS_REST } from "@elpis/contracts";
import { cle, demarrerCore } from "./aides";
import type { CoreDeTest } from "./aides";

let core: CoreDeTest;

beforeAll(async () => {
  core = await demarrerCore();
});

afterAll(async () => {
  await core.fermer();
});

describe("contrats REST : configuration (core réel)", () => {
  it("configuration publique, lisible sans session", async () => {
    expect(await core.appeler("GET", "/api/public-config")).toMatchObject({
      app_mode: "main",
      features: { office_preview: true },
    });
  });

  it("toutes les routes du domaine config ont été interrogées", () => {
    const attendues = CONTRATS_REST.filter((r) => r.domaine === "config").map(cle);
    expect([...core.couvertes].filter((k) => attendues.includes(k)).sort()).toEqual([...attendues].sort());
  });
});
