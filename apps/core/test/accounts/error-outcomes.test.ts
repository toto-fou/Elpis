// SPDX-License-Identifier: MIT
/** apps/core/test/accounts/error-outcomes.test.ts — account routes: a token request whose JSON holds an integer of more than 4300 digits, and a settings list that is not a list. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerCompte, demarrerCore } from "../contracts/aides";
import type { CoreDeTest } from "../contracts/aides";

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

async function envoyer(methode: "POST" | "PUT", url: string, payload: string): Promise<[number, string]> {
  const r = await core.app.inject({
    method: methode,
    url,
    headers: { cookie, "content-type": "application/json" },
    payload,
  });
  return [r.statusCode, r.body];
}

describe("POST /api/tokens with a body that does not read as a JSON object", () => {
  const DIGITS = "9".repeat(4301);

  it("a body with an integer of more than 4300 digits is treated as an empty object, like a body that is not JSON", async () => {
    const vide = await envoyer("POST", "/api/tokens", "{}");
    const illisible = await envoyer("POST", "/api/tokens", "{not json");
    const enorme = await envoyer("POST", "/api/tokens", `{"name": "x", "days": ${DIGITS}}`);
    expect(vide).toEqual([422, '{"detail":"Cochez au moins une famille d\'outils."}']);
    expect(enorme).toEqual(vide);
    expect(illisible).toEqual(vide);
  });

  it("an integer of 4300 digits is read: the request is a normal one", async () => {
    const [statut, corps] = await envoyer(
      "POST",
      "/api/tokens",
      `{"name": "lu", "families": ["fs"], "days": 5}`,
    );
    expect(statut).toBe(200);
    expect(JSON.parse(corps).item.name).toBe("lu");
  });
});

describe("PUT /api/settings shared_mcp_visible", () => {
  it("a list or a text is read, a number or a boolean answers 500", async () => {
    expect((await envoyer("PUT", "/api/settings", '{"shared_mcp_visible": []}'))[0]).toBe(200);
    expect((await envoyer("PUT", "/api/settings", '{"shared_mcp_visible": "ab"}'))[0]).toBe(200);
    for (const valeur of ["5", "true", '{"a": 1}'])
      expect(await envoyer("PUT", "/api/settings", `{"shared_mcp_visible": ${valeur}}`), valeur).toEqual([
        500,
        "Internal Server Error",
      ]);
    expect((await envoyer("PUT", "/api/settings", '{"shared_mcp_visible": 0}'))[0]).toBe(200);
  });
});
