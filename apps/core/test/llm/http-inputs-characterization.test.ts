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

const PARSE_ERROR = (text: string) => [400, { detail: `Corps JSON invalide : ${text}` }];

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
      absent: PARSE_ERROR("Expecting value: line 1 column 1 (char 0)"),
      empty: PARSE_ERROR("Expecting value: line 1 column 1 (char 0)"),
      null: [500, "Internal Server Error"],
      list: [500, "Internal Server Error"],
      truncated: PARSE_ERROR("Expecting value: line 1 column 6 (char 5)"),
      notUtf8: [500, "Internal Server Error"],
      nan: [400, { detail: expect.stringContaining("provider_type invalide") }],
      utf16: 200,
      loneSurrogate: [
        503,
        {
          detail:
            "Stockage du connecteur impossible : 'utf-8' codec can't encode character '\\ud800' in position 0: surrogates not allowed",
        },
      ],
      providerAbsent: [400, { detail: expect.stringContaining("provider_type invalide") }],
      providerNull: [400, { detail: expect.stringContaining("provider_type invalide") }],
      providerNumber: [400, { detail: expect.stringContaining("provider_type invalide") }],
      providerUnknown: [400, { detail: expect.stringContaining("provider_type invalide") }],
      keyAbsent: [400, { detail: "Clé API requise pour un connecteur cloud" }],
      keyBlank: [400, { detail: "Clé API requise pour un connecteur cloud" }],
      keyNumber: [500, "Internal Server Error"],
      labelNumber: 200,
      labelNull: 200,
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
      absent: PARSE_ERROR("Expecting value: line 1 column 1 (char 0)"),
      empty: PARSE_ERROR("Expecting value: line 1 column 1 (char 0)"),
      null: [500, "Internal Server Error"],
      list: [500, "Internal Server Error"],
      truncated: PARSE_ERROR("Expecting value: line 1 column 6 (char 5)"),
      notUtf8: [500, "Internal Server Error"],
      nan: [404, { detail: "Connecteur introuvable ou rien à modifier" }],
      emptyObject: [404, { detail: "Connecteur introuvable ou rien à modifier" }],
      labelNumber: [200, { ok: true }],
      enabledZero: [200, { ok: true }],
      enabledText: [200, { ok: true }],
      keyNumber: [500, "Internal Server Error"],
    });
    const row = await core.base.get<{ label: string; enabled: number }>(
      "SELECT label, enabled FROM llm_connectors WHERE id=?",
      [id],
    );
    expect(row).toEqual({ label: "5", enabled: 1 });
    expect(
      await send("PUT", url, JSON.stringify({ label: " L ", default_model: " m ", api_key: " sk-new " })),
    ).toEqual([200, { ok: true }]);
    expect((await getSecretForUser(core.base, uid, id))?.["api_key"]).toBe("sk-new");
    const paths: Record<string, number> = {};
    for (const form of [" 1", "%2B1", "1.0", "1_0", "abc", "9007199254740993"])
      paths[form] = (await send("DELETE", `/api/llm/connectors/${form}`))[0];
    expect(paths).toEqual({
      " 1": 200,
      "%2B1": 404,
      "1.0": 404,
      "1_0": 404,
      abc: 422,
      "9007199254740993": 400,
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
      absent: PARSE_ERROR("Expecting value: line 1 column 1 (char 0)"),
      empty: PARSE_ERROR("Expecting value: line 1 column 1 (char 0)"),
      null: [500, "Internal Server Error"],
      list: [500, "Internal Server Error"],
      truncated: PARSE_ERROR("Expecting value: line 1 column 6 (char 5)"),
      notUtf8: [500, "Internal Server Error"],
      nan: [400, { detail: "model_path requis" }],
      pathAbsent: [400, { detail: "model_path requis" }],
      pathBlank: [400, { detail: "model_path requis" }],
      pathNumber: [500, "Internal Server Error"],
      engineUnknown: [404, { detail: "Serveur introuvable" }],
      engineNumber: [404, { detail: "Serveur introuvable" }],
    });
    expect(
      await outcomes("POST", "/api/llm/models/unload", {
        idAbsent: "{}",
        idNumber: '{"model_id":5}',
        engineUnknown: '{"model_id":"m","engine":"nope","force":"yes"}',
      }),
    ).toEqual({
      idAbsent: [400, { detail: "model_id requis" }],
      idNumber: [500, "Internal Server Error"],
      engineUnknown: [404, { detail: "Serveur introuvable" }],
    });
    expect(
      await outcomes("POST", "/api/llm/infill", {
        absent: undefined,
        bothEmpty: '{"input_prefix":"","input_suffix":""}',
        none: "{}",
        modelNumber: '{"input_prefix":"a","model":5}',
      }),
    ).toEqual({
      absent: PARSE_ERROR("Expecting value: line 1 column 1 (char 0)"),
      bothEmpty: [400, { detail: "input_prefix ou input_suffix requis" }],
      none: [400, { detail: "input_prefix ou input_suffix requis" }],
      modelNumber: [500, "Internal Server Error"],
    });
  });

  it("query parameters: booleans read as 1 or true only, texts as sent, checked after the engine", async () => {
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
      "/api/llm/connectors/999/models?fresh=abc": 404,
      "/api/llm/connectors/999/models?fresh=yes": 404,
      "/api/llm/models?engine=nope": 404,
      "/api/llm/models?engine=nope&fresh=abc": 404,
      "/api/llm/models/x/effective-params?task=bogus": 400,
      "/api/llm/models/x/effective-params?task=chat&degraded=abc&engine=nope": 404,
      "/api/llm/models/x/props?engine=nope": 404,
      "/api/llm/models/x/other": 404,
      "/api/llm/models/load-progress": 400,
      "/api/llm/models/load-progress?model_id=%20": 400,
      "/api/llm/models/load-progress?model_id=m&engine=nope": 404,
      "POST /api/llm/connectors/999/test?sonde=abc": 404,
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
