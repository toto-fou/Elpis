// SPDX-License-Identifier: MIT
/** apps/core/test/tools/builtin/task/custom-agents-overflow.test.ts — a custom agent whose `max_iters` is infinite leaves the Settings write as the out-of-bounds 400, not as the refused-list 400. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerCompte, demarrerCore } from "../../../contracts/aides";
import type { CoreDeTest } from "../../../contracts/aides";

let core: CoreDeTest;
let cookie = "";

beforeAll(async () => {
  core = await demarrerCore("main");
  await creerCompte(core.base, "zoe", "mdp-de-zoe-1", 0);
  cookie = await core.connecter("zoe", "mdp-de-zoe-1");
});

afterAll(async () => {
  await core.fermer();
});

async function put(payload: string): Promise<{ statut: number; corps: string }> {
  const r = await core.app.inject({
    method: "PUT",
    url: "/api/settings",
    headers: { cookie, "content-type": "application/json" },
    payload,
  });
  return { statut: r.statusCode, corps: r.body };
}

describe("custom_agents with an infinite max_iters (decoded from the text Infinity)", () => {
  it("answers 400 with the out-of-bounds sentence", async () => {
    expect(
      await put('{"custom_agents": [{"name": "agent-a", "prompt": "p", "max_iters": Infinity}]}'),
    ).toEqual({ statut: 400, corps: '{"detail":"Paramètre hors bornes."}' });
  });

  it("a refused list still answers its own sentence", async () => {
    expect(await put('{"custom_agents": "x"}')).toEqual({
      statut: 400,
      corps: '{"detail":"custom_agents doit être une liste."}',
    });
  });
});
