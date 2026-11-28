// SPDX-License-Identifier: MIT
/** apps/core/test/llm/http-inputs-characterization.test.ts — request forms of the `/api/llm` routes (bodies, path and query parameters), each pinned to its status and reply; no engine is reached. */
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

type Method = "GET" | "POST" | "PUT" | "DELETE";

/** Status and decoded reply of one request with raw body bytes. */
async function send(
  method: Method,
  url: string,
  payload?: string | Buffer,
  contentType = "application/json",
): Promise<[number, unknown]> {
  const r = await core.app.inject({
    method,
    url,
    headers: { cookie, ...(payload === undefined ? {} : { "content-type": contentType }) },
    ...(payload === undefined ? {} : { payload }),
  });
  const type = String(r.headers["content-type"] ?? "");
  return [r.statusCode, type.includes("json") ? r.json() : r.body];
}

async function outcomes(
  method: Method,
  url: string,
  forms: Record<string, string | Buffer | undefined>,
): Promise<Record<string, [number, unknown]>> {
  const out: Record<string, [number, unknown]> = {};
  for (const [name, payload] of Object.entries(forms)) out[name] = await send(method, url, payload);
  return out;
}

const BODY_FORMS = {
  absent: undefined,
  empty: "",
  null: "null",
  list: "[1]",
  truncated: '{"a":',
  notUtf8: Buffer.from([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]),
  nan: '{"a":NaN}',
} as const;

async function newConnector(label: string): Promise<number> {
  const [status, reply] = await send(
    "POST",
    "/api/llm/connectors",
    JSON.stringify({ provider_type: "openai", api_key: "sk-test", label }),
  );
  expect(status).toBe(200);
  return (reply as { id: number }).id;
}

const UNREADABLE = [400, { detail: "Corps JSON invalide." }];
const invalid = (loc: readonly (string | number)[], msg: string) => [
  422,
  { detail: [{ type: "invalid_type", loc: ["body", ...loc], msg, input: null }] },
];
const REQUIRED_BODY = invalid([], "champ requis");
const NOT_OBJECT = invalid([], "type invalide (objet attendu)");
const TEXT = (field: string) => invalid([field], "type invalide (texte attendu)");
const BOOLEAN = (field: string) => invalid([field], "type invalide (booléen attendu)");

describe("/api/llm request forms", () => {
  it("connector creation: body bytes and fields", async () => {
    const valid = { provider_type: "openai", api_key: "sk-test" };
    const body = (o: Record<string, unknown>) => JSON.stringify({ ...valid, ...o });
    const got = await outcomes("POST", "/api/llm/connectors", {
      ...BODY_FORMS,
      utf16: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(body({ label: "u16" }), "utf16le")]),
      loneSurrogate: body({ label: "\ud800" }),
      providerAbsent: JSON.stringify({ api_key: "sk" }),
      providerNull: body({ provider_type: null }),
      providerNumber: body({ provider_type: 5 }),
      providerUnknown: body({ provider_type: "inconnu" }),
      keyAbsent: JSON.stringify({ provider_type: "openai" }),
      keyBlank: body({ api_key: "  " }),
      keyNumber: body({ api_key: 5 }),
      labelNumber: body({ label: 5 }),
      labelNull: body({ label: null }),
    });
    const ids = (r: [number, unknown]): unknown => (r[0] === 200 ? 200 : r);
    expect(Object.fromEntries(Object.entries(got).map(([k, v]) => [k, ids(v)]))).toEqual({
      absent: REQUIRED_BODY,
      empty: REQUIRED_BODY,
      null: NOT_OBJECT,
      list: NOT_OBJECT,
      truncated: UNREADABLE,
      notUtf8: UNREADABLE,
      nan: UNREADABLE,
      utf16: UNREADABLE,
      loneSurrogate: UNREADABLE,
      providerAbsent: invalid(["provider_type"], "champ requis"),
      providerNull: TEXT("provider_type"),
      providerNumber: TEXT("provider_type"),
      providerUnknown: [400, { detail: expect.stringContaining("provider_type invalide") }],
      keyAbsent: invalid(["api_key"], "champ requis"),
      keyBlank: [400, { detail: "Clé API requise pour un connecteur cloud" }],
      keyNumber: TEXT("api_key"),
      labelNumber: TEXT("label"),
      labelNull: TEXT("label"),
    });
  });

  it("connector update: body bytes, fields read, path forms", async () => {
    const id = await newConnector("before");
    const url = `/api/llm/connectors/${id}`;
    const got = await outcomes("PUT", url, {
      ...BODY_FORMS,
      emptyObject: "{}",
      labelNumber: '{"label":5}',
      enabledZero: '{"enabled":0}',
      enabledText: '{"enabled":"false"}',
      keyNumber: '{"api_key":5}',
    });
    expect(got).toEqual({
      absent: REQUIRED_BODY,
      empty: REQUIRED_BODY,
      null: NOT_OBJECT,
      list: NOT_OBJECT,
      truncated: UNREADABLE,
      notUtf8: UNREADABLE,
      nan: UNREADABLE,
      emptyObject: [404, { detail: "Connecteur introuvable ou rien à modifier" }],
      labelNumber: TEXT("label"),
      enabledZero: BOOLEAN("enabled"),
      enabledText: BOOLEAN("enabled"),
      keyNumber: TEXT("api_key"),
    });
    const row = await core.base.get<{ label: string; enabled: number }>(
      "SELECT label, enabled FROM llm_connectors WHERE id=?",
      [id],
    );
    expect(row).toEqual({ label: "before", enabled: 1 });
    expect(
      await send("PUT", url, JSON.stringify({ label: " L ", default_model: " m ", api_key: " sk-new " })),
    ).toEqual([200, { ok: true }]);
    expect((await getSecretForUser(core.base, uid, id))?.["api_key"]).toBe("sk-new");
    const paths: Record<string, number> = {};
    for (const form of [" 1", "%2B1", "1.0", "1_0", "abc", "9007199254740993"])
      paths[form] = (await send("DELETE", `/api/llm/connectors/${form}`))[0];
    expect(paths).toEqual({
      " 1": 422,
      "%2B1": 422,
      "1.0": 422,
      "1_0": 422,
      abc: 422,
      "9007199254740993": 422,
    });
  });

  it("model load, unload and infill: body bytes and fields, before any engine call", async () => {
    expect(
      await outcomes("POST", "/api/llm/models/load", {
        ...BODY_FORMS,
        pathAbsent: "{}",
        pathBlank: '{"model_path":" "}',
        pathNumber: '{"model_path":5}',
        engineUnknown: '{"model_path":"m","engine":"nope"}',
        engineNumber: '{"model_path":"m","engine":5}',
      }),
    ).toEqual({
      absent: REQUIRED_BODY,
      empty: REQUIRED_BODY,
      null: NOT_OBJECT,
      list: NOT_OBJECT,
      truncated: UNREADABLE,
      notUtf8: UNREADABLE,
      nan: UNREADABLE,
      pathAbsent: invalid(["model_path"], "champ requis"),
      pathBlank: [400, { detail: "model_path requis" }],
      pathNumber: TEXT("model_path"),
      engineUnknown: [404, { detail: "Serveur introuvable" }],
      engineNumber: TEXT("engine"),
    });
    expect(
      await outcomes("POST", "/api/llm/models/unload", {
        idAbsent: "{}",
        idNumber: '{"model_id":5}',
        engineUnknown: '{"model_id":"m","engine":"nope","force":"yes"}',
      }),
    ).toEqual({
      idAbsent: invalid(["model_id"], "champ requis"),
      idNumber: TEXT("model_id"),
      engineUnknown: BOOLEAN("force"),
    });
    expect(
      await outcomes("POST", "/api/llm/infill", {
        absent: undefined,
        bothEmpty: '{"input_prefix":"","input_suffix":""}',
        none: "{}",
        modelNumber: '{"input_prefix":"a","model":5}',
      }),
    ).toEqual({
      absent: REQUIRED_BODY,
      bothEmpty: [400, { detail: "input_prefix ou input_suffix requis" }],
      none: [400, { detail: "input_prefix ou input_suffix requis" }],
      modelNumber: TEXT("model"),
    });
  });

  it("query parameters: boolean words, texts as sent, all parsed before the engine is looked up", async () => {
    const statuses: Record<string, number> = {};
    for (const url of [
      "/api/llm/connectors/999/models?fresh=abc",
      "/api/llm/connectors/999/models?fresh=yes",
      "/api/llm/models?engine=nope",
      "/api/llm/models?engine=nope&fresh=abc",
      "/api/llm/models/x/effective-params?task=bogus",
      "/api/llm/models/x/effective-params?task=chat&degraded=abc&engine=nope",
      "/api/llm/models/x/props?engine=nope",
      "/api/llm/models/x/other",
      "/api/llm/models/load-progress",
      "/api/llm/models/load-progress?model_id=%20",
      "/api/llm/models/load-progress?model_id=m&engine=nope",
    ])
      statuses[url] = (await send("GET", url))[0];
    statuses["POST /api/llm/connectors/999/test?sonde=abc"] = (
      await send("POST", "/api/llm/connectors/999/test?sonde=abc")
    )[0];
    expect(statuses).toEqual({
      "/api/llm/connectors/999/models?fresh=abc": 422,
      "/api/llm/connectors/999/models?fresh=yes": 404,
      "/api/llm/models?engine=nope": 404,
      "/api/llm/models?engine=nope&fresh=abc": 422,
      "/api/llm/models/x/effective-params?task=bogus": 400,
      "/api/llm/models/x/effective-params?task=chat&degraded=abc&engine=nope": 422,
      "/api/llm/models/x/props?engine=nope": 404,
      "/api/llm/models/x/other": 404,
      "/api/llm/models/load-progress": 400,
      "/api/llm/models/load-progress?model_id=%20": 400,
      "/api/llm/models/load-progress?model_id=m&engine=nope": 404,
      "POST /api/llm/connectors/999/test?sonde=abc": 422,
    });
  });

  it("queue status reply: compact JSON with a charset", async () => {
    const r = await core.app.inject({ method: "GET", url: "/api/llm/queue-status", headers: { cookie } });
    expect([r.statusCode, r.headers["content-type"], r.headers["cache-control"]]).toEqual([
      200,
      "application/json; charset=utf-8",
      "no-cache",
    ]);
    expect(r.body.replace(/"ts":[0-9.e+]+/u, '"ts":0')).toBe(
      '{"llm":{"in_flight":0,"waiting":0,"capacity":0,"saturation_ratio":0,"models":[]},"chat":{"active_estimate":0},"ts":0}',
    );
  });
});
