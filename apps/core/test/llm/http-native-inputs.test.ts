// SPDX-License-Identifier: MIT
/** apps/core/test/llm/http-native-inputs.test.ts — the `/api/llm` routes on the native HTTP layer: every key a handler reads is in its contract schema, the interface's fields reach the handler, failures are the 422 list the interface decodes; no engine is reached. */
import {
  schemaCorpsChargementModele,
  schemaCorpsCreationConnecteurLlm,
  schemaCorpsDechargementModele,
  schemaCorpsInfill,
  schemaCorpsMajConnecteurLlm,
  schemaErreur422,
} from "@elpis/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getSecretForUser } from "../../src/llm/connecteurs";
import { creerCompte, demarrerCore } from "../contracts/aides";
import type { CoreDeTest } from "../contracts/aides";

let core: CoreDeTest;
let cookie = "";
let uid = 0;

beforeAll(async () => {
  core = await demarrerCore("main");
  uid = await creerCompte(core.base, "ada", "mdp-de-ada-1", 1);
  cookie = await core.connecter("ada", "mdp-de-ada-1");
});

afterAll(async () => {
  await core.fermer();
});

/** Every body key each handler and its callees read. */
const KEYS_READ: readonly [{ readonly shape: object }, readonly string[]][] = [
  [
    schemaCorpsCreationConnecteurLlm,
    ["provider_type", "api_key", "label", "base_url", "default_model", "models_json"],
  ],
  [schemaCorpsMajConnecteurLlm, ["label", "default_model", "models_json", "enabled", "api_key"]],
  [schemaCorpsChargementModele, ["model_path", "engine"]],
  [schemaCorpsDechargementModele, ["model_id", "engine", "force"]],
  [schemaCorpsInfill, ["input_prefix", "input_suffix", "model"]],
];

async function send(method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: string) {
  const r = await core.app.inject({
    method,
    url,
    headers: { cookie, ...(payload === undefined ? {} : { "content-type": "application/json" }) },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: r.statusCode, body: r.json<unknown>() };
}

type Row = { label: string; default_model: string; models_json: string; enabled: number };

async function row(id: number): Promise<Row | undefined> {
  return core.base.get<Row>(
    "SELECT label, default_model, models_json, enabled FROM llm_connectors WHERE id=?",
    [id],
  );
}

describe("/api/llm on the native HTTP layer", () => {
  it("consumer keys: every key a handler reads is in its contract schema", () => {
    for (const [schema, keys] of KEYS_READ)
      expect(Object.keys(schema.shape)).toEqual(expect.arrayContaining([...keys]));
  });

  it("creation and update: every field the interface sends reaches the connector; an unknown key is dropped", async () => {
    const created = await send(
      "POST",
      "/api/llm/connectors",
      JSON.stringify({
        provider_type: "openai",
        api_key: " sk-1 ",
        label: " Perso ",
        default_model: " m1 ",
        models_json: '["m1"]',
        extra: 1,
      }),
    );
    expect(created.status).toBe(200);
    const id = (created.body as { id: number }).id;
    expect(await row(id)).toEqual({ label: "Perso", default_model: "m1", models_json: '["m1"]', enabled: 1 });
    expect((await getSecretForUser(core.base, uid, id))?.["api_key"]).toBe("sk-1");
    const updated = await send(
      "PUT",
      `/api/llm/connectors/${id}`,
      JSON.stringify({
        label: "L2",
        default_model: "m2",
        models_json: '["m2"]',
        enabled: false,
        api_key: "sk-2",
        extra: 1,
      }),
    );
    expect(updated).toEqual({ status: 200, body: { ok: true } });
    expect(await row(id)).toEqual({ label: "L2", default_model: "m2", models_json: '["m2"]', enabled: 0 });
    expect((await getSecretForUser(core.base, uid, id))?.["api_key"]).toBe("sk-2");
  });

  it("model load, unload and infill read the engine of the body or of the query", async () => {
    const unknown = { status: 404, body: { detail: "Serveur introuvable" } };
    expect(await send("POST", "/api/llm/models/load", '{"model_path":"m","engine":"nope"}')).toEqual(unknown);
    expect(await send("POST", "/api/llm/models/load?engine=nope", '{"model_path":"m"}')).toEqual(unknown);
    expect(
      await send("POST", "/api/llm/models/unload", '{"model_id":"m","engine":"nope","force":true}'),
    ).toEqual(unknown);
    expect(
      await send("POST", "/api/llm/infill", '{"input_prefix":"","input_suffix":"","model":"x"}'),
    ).toEqual({
      status: 400,
      body: { detail: "input_prefix ou input_suffix requis" },
    });
  });

  it("a wrong-typed field is a 422 the interface decodes, with the French message and no input echoed", async () => {
    const r = await send("PUT", "/api/llm/connectors/1", '{"label":5,"api_key":"secret"}');
    expect(r.status).toBe(422);
    expect(schemaErreur422.safeParse(r.body).success).toBe(true);
    expect(r.body).toEqual({
      detail: [
        { type: "invalid_type", loc: ["body", "label"], msg: "type invalide (texte attendu)", input: null },
      ],
    });
  });

  it("an absent body is 'champ requis'; an unreadable one is the one 400", async () => {
    expect(await send("POST", "/api/llm/infill", "")).toEqual({
      status: 422,
      body: { detail: [{ type: "invalid_type", loc: ["body"], msg: "champ requis", input: null }] },
    });
    for (const unreadable of ['{"label":', '{"label":NaN}', '{"label":"\\ud800"}'])
      expect(await send("PUT", "/api/llm/connectors/1", unreadable)).toEqual({
        status: 400,
        body: { detail: "Corps JSON invalide." },
      });
  });

  it("path and query forms: ASCII digits, the boolean words, nothing around them", async () => {
    const path = (msg: string, type = "invalid_type") => ({
      status: 422,
      body: { detail: [{ type, loc: ["path", "cid"], msg, input: null }] },
    });
    const outcomes: Record<string, unknown> = {};
    for (const id of ["abc", "5.0", "%2B5", "9007199254740993"])
      outcomes[id] = await send("DELETE", `/api/llm/connectors/${id}`);
    expect(outcomes).toEqual({
      abc: path("type invalide (entier attendu)"),
      "5.0": path("type invalide (entier attendu)"),
      "%2B5": path("type invalide (entier attendu)"),
      "9007199254740993": path("hors bornes", "too_big"),
    });
    const statuses: Record<string, number> = {};
    for (const word of ["yes", "on", "0", "False", "%20true"])
      statuses[word] = (await send("GET", `/api/llm/connectors/999/models?fresh=${word}`)).status;
    expect(statuses).toEqual({ yes: 404, on: 404, "0": 404, False: 404, "%20true": 422 });
    expect((await send("GET", "/api/llm/connectors/999/models?fresh=%20true")).body).toEqual({
      detail: [
        {
          type: "invalid_type",
          loc: ["query", "fresh"],
          msg: "type invalide (booléen attendu)",
          input: null,
        },
      ],
    });
  });
});
