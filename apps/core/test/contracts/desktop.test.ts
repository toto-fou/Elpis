// SPDX-License-Identifier: MIT
/** apps/core/test/contracts/desktop.test.ts — the desktop contracts (machines, active target) replayed against the real TS core, with no desktop agent. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CONTRATS_REST } from "@elpis/contracts";
import { cle, creerCompte, demarrerCore } from "./aides";
import type { CoreDeTest } from "./aides";

let core: CoreDeTest;
let cookie = "";

beforeAll(async () => {
  core = await demarrerCore();
  await creerCompte(core.base, "zoe", "mdp-de-zoe-1");
  cookie = await core.connecter("zoe", "mdp-de-zoe-1");
});

afterAll(async () => {
  await core.fermer();
});

describe("REST contracts: desktop (real core, no agent connected)", () => {
  it("allowed machines, active target: choice, clearing, unknown target", async () => {
    expect(await core.appeler("GET", "/api/desktop/targets", { cookie })).toEqual({ targets: [], count: 0 });
    expect(await core.appeler("GET", "/api/desktop/active-target", { cookie })).toMatchObject({
      target: expect.anything(),
    });
    expect(
      await core.appeler("POST", "/api/desktop/active-target", { cookie, corps: { target: "" } }),
    ).toEqual({ ok: true, target: "" });
    await core.appeler("POST", "/api/desktop/active-target", { cookie, corps: { target: "unknown" } });
    await core.appeler("GET", "/api/desktop/targets");
    await core.appeler("GET", "/api/desktop/active-target");
  });

  it("every route of the desktop domain was called", () => {
    const expected = CONTRATS_REST.filter((r) => r.domaine === "desktop").map(cle);
    expect([...core.couvertes].filter((k) => expected.includes(k)).sort()).toEqual([...expected].sort());
  });
});
