// SPDX-License-Identifier: MIT
/** apps/core/test/contracts/divers.test.ts — contract of the routine webhook replayed against the real core. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CONTRATS_REST } from "@elpis/contracts";
import { cle, creerCompte, demarrerCore, verifierReponse } from "./aides";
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

describe("contrats REST : webhook (core réel)", () => {
  it("webhook : toujours 202, filtre appliqué après authentification par jeton", async () => {
    await core.appeler("POST", "/api/routines", { cookie, corps: { name: "R", cron_expr: "0 8 * * *" } });
    const rot = (await core.appeler("POST", "/api/routines/1/webhook/rotate", { cookie })) as {
      secret: string;
    };
    await core.appeler("POST", "/api/routines/1/enable", { cookie });
    await core.appeler("POST", "/api/routines/1/webhook/filter", { cookie, corps: { events: ["push"] } });
    const poster = async (url: string, entetes: Record<string, string>): Promise<unknown> => {
      const r = await core.app.inject({ method: "POST", url, headers: entetes, payload: { x: 1 } });
      return verifierReponse("POST", url, r.statusCode, r.body, core.couvertes);
    };
    expect(await poster("/api/webhooks/routines/99", {})).toEqual({ ok: true });
    expect(await poster("/api/webhooks/routines/1", { "x-webhook-token": "mauvais" })).toEqual({ ok: true });
    expect(
      await poster("/api/webhooks/routines/1", { "x-webhook-token": rot.secret, "x-github-event": "issues" }),
    ).toMatchObject({ ok: true, filtered: true });
  });

  it("toutes les routes des domaines interrogées", () => {
    const manquantes = CONTRATS_REST.filter(
      (r) => ["opencode", "webhooks"].includes(r.domaine) && !core.couvertes.has(cle(r)),
    );
    expect(manquantes.map(cle)).toEqual([]);
  });
});
