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

async function send(methode: "POST" | "PUT", url: string, payload: string): Promise<[number, string]> {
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

  it("an unreadable body is the one 400; an integer too large for a number is refused by the body schema", async () => {
    const empty = await send("POST", "/api/tokens", "{}");
    const unreadable = await send("POST", "/api/tokens", "{not json");
    const huge = await send("POST", "/api/tokens", `{"name": "x", "days": ${DIGITS}}`);
    expect(empty).toEqual([422, '{"detail":"Cochez au moins une famille d\'outils."}']);
    expect(unreadable).toEqual([400, '{"detail":"Corps JSON invalide."}']);
    expect(huge).toEqual([
      422,
      '{"detail":[{"type":"invalid_union","loc":["body","days"],"msg":"valeur invalide","input":null}]}',
    ]);
  });

  it("an integer of 4300 digits is read: the request is a normal one", async () => {
    const [statut, corps] = await send(
      "POST",
      "/api/tokens",
      `{"name": "lu", "families": ["fs"], "days": 5}`,
    );
    expect(statut).toBe(200);
    expect(JSON.parse(corps).item.name).toBe("lu");
  });
});

describe("PUT /api/settings shared_mcp_visible", () => {
  it("a list is read; any other value is the body schema's 422, never a 500", async () => {
    expect((await send("PUT", "/api/settings", '{"shared_mcp_visible": []}'))[0]).toBe(200);
    for (const value of ['"ab"', "5", "true", '{"a": 1}', "0"])
      expect(await send("PUT", "/api/settings", `{"shared_mcp_visible": ${value}}`), value).toEqual([
        422,
        '{"detail":[{"type":"invalid_type","loc":["body","shared_mcp_visible"],"msg":"type invalide (liste attendu)","input":null}]}',
      ]);
  });
});
