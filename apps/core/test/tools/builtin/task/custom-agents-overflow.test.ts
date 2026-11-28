// SPDX-License-Identifier: MIT
/** apps/core/test/tools/builtin/task/custom-agents-overflow.test.ts — a custom agent whose `max_iters` is infinite is saved with the default iteration budget; a refused list still answers its own 400. */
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
  it("is saved without a budget of its own (the default applies), the other fields kept", async () => {
    const r = await put(
      '{"custom_agents": [{"name": "agent-a", "prompt": "p", "read_only": true, "max_iters": Infinity}]}',
    );
    expect(r.statut).toBe(200);
    const lu = await core.app.inject({ method: "GET", url: "/api/settings", headers: { cookie } });
    const agents = (JSON.parse(lu.body) as { custom_agents: Record<string, unknown>[] }).custom_agents;
    expect(agents).toEqual([expect.objectContaining({ name: "agent-a", prompt: "p", read_only: true })]);
    expect(agents[0]).not.toHaveProperty("max_iters");
  });

  it("a refused list still answers its own sentence", async () => {
    expect(await put('{"custom_agents": "x"}')).toEqual({
      statut: 400,
      corps: '{"detail":"custom_agents doit être une liste."}',
    });
  });
});
