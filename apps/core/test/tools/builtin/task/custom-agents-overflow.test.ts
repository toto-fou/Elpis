// SPDX-License-Identifier: MIT
/** apps/core/test/tools/builtin/task/custom-agents-overflow.test.ts — a Settings body with an infinite `max_iters` (the text Infinity) is unreadable JSON: the one 400, not the refused-list answer. */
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

describe("custom_agents with an infinite max_iters (the text Infinity)", () => {
  it("answers the unreadable-body 400", async () => {
    expect(
      await put('{"custom_agents": [{"name": "agent-a", "prompt": "p", "max_iters": Infinity}]}'),
    ).toEqual({ statut: 400, corps: '{"detail":"Corps JSON invalide."}' });
  });

  it("a list that is not one is the body schema's 422", async () => {
    expect(await put('{"custom_agents": "x"}')).toEqual({
      statut: 422,
      corps:
        '{"detail":[{"type":"invalid_type","loc":["body","custom_agents"],"msg":"type invalide (liste attendu)","input":null}]}',
    });
  });
});
