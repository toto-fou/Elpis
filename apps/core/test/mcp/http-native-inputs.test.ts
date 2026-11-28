// SPDX-License-Identifier: MIT
/** apps/core/test/mcp/http-native-inputs.test.ts — the `/api/mcp` routes on the native HTTP layer: the keys the handlers read are in the contract schemas, the console's fields reach the shared library, failures are the 422 list the interface decodes; no MCP server is reached. */
import { schemaCorpsServeurPartage, schemaCorpsTestMcp, schemaErreur422 } from "@elpis/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerCompte, demarrerCore } from "../contracts/aides";
import type { CoreDeTest } from "../contracts/aides";

let core: CoreDeTest;
let cookie = "";

beforeAll(async () => {
  core = await demarrerCore("main");
  await creerCompte(core.base, "ada", "mdp-de-ada-1", 1);
  cookie = await core.connecter("ada", "mdp-de-ada-1");
});

afterAll(async () => {
  await core.fermer();
});

async function send(method: "POST" | "PUT", url: string, payload: string) {
  const r = await core.app.inject({
    method,
    url,
    headers: { cookie, "content-type": "application/json" },
    payload,
  });
  return { status: r.statusCode, body: r.json<unknown>() };
}

describe("/api/mcp on the native HTTP layer", () => {
  it("consumer keys: every key the handlers read is in the contract schemas", () => {
    expect(Object.keys(schemaCorpsServeurPartage.shape)).toEqual(
      expect.arrayContaining([
        "name",
        "type",
        "url",
        "command",
        "auth_mode",
        "auth_user",
        "auth_secret",
        "headers",
        "env",
        "enabled",
      ]),
    );
    expect(Object.keys(schemaCorpsTestMcp.shape)).toEqual(expect.arrayContaining(["id", "shared", "type"]));
  });

  it("publication: every field the console sends reaches the library; an unknown key is dropped", async () => {
    const r = await send(
      "POST",
      "/api/mcp/shared-servers",
      JSON.stringify({
        name: " Docs ",
        type: "http",
        url: " http://intra.lan:9000/mcp ",
        command: " outil ",
        auth_mode: "basic",
        auth_user: " moi ",
        auth_secret: "pw",
        headers: [{ name: "X-A", value: "v" }],
        env: [],
        enabled: false,
        extra: 1,
      }),
    );
    expect(r.status).toBe(200);
    expect((r.body as { server: unknown }).server).toMatchObject({
      name: "Docs",
      type: "http",
      url: "http://intra.lan:9000/mcp",
      command: "outil",
      auth_mode: "basic",
      auth_user: "moi",
      has_auth: true,
      enabled: false,
      headers: [{ name: "X-A", value: "", has_value: true }],
    });
    expect(r.body).not.toHaveProperty("server.extra");
  });

  it("a wrong-typed field is a 422 the interface decodes, with the French message and no input echoed", async () => {
    const r = await send("POST", "/api/mcp/shared-servers", '{"name":"N","url":"u","auth_secret":5}');
    expect(r.status).toBe(422);
    expect(schemaErreur422.safeParse(r.body).success).toBe(true);
    expect(r.body).toEqual({
      detail: [
        {
          type: "invalid_type",
          loc: ["body", "auth_secret"],
          msg: "type invalide (texte attendu)",
          input: null,
        },
      ],
    });
  });

  it("unreadable bodies are the one 400, on the library and on the test button", async () => {
    for (const url of ["/api/mcp/shared-servers", "/api/mcp/test"])
      for (const unreadable of ['{"name":', '{"name":NaN}', '{"name":"\\ud800"}'])
        expect(await send("POST", url, unreadable)).toEqual({
          status: 400,
          body: { detail: "Corps JSON invalide." },
        });
  });
});
