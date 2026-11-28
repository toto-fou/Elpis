// SPDX-License-Identifier: MIT
/** apps/core/test/mcp/http-inputs-characterization.test.ts — request forms of the `/api/mcp` routes (shared library bodies, test drafts, path names), each pinned to its status and reply; no MCP server is reached. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerCompte, demarrerCore } from "../contracts/aides";
import type { CoreDeTest } from "../contracts/aides";

let core: CoreDeTest;
let admin = "";
let bob = "";

beforeAll(async () => {
  core = await demarrerCore("main");
  await creerCompte(core.base, "ada", "mdp-de-ada-1", 1);
  await creerCompte(core.base, "bob", "mdp-de-bob-1");
  admin = await core.connecter("ada", "mdp-de-ada-1");
  bob = await core.connecter("bob", "mdp-de-bob-1");
});

afterAll(async () => {
  await core.fermer();
});

type Method = "GET" | "POST" | "PUT" | "DELETE";

/** Status and decoded reply of one request with raw body bytes. */
async function send(
  cookie: string,
  method: Method,
  url: string,
  payload?: string | Buffer,
): Promise<[number, unknown]> {
  const r = await core.app.inject({
    method,
    url,
    headers: { cookie, ...(payload === undefined ? {} : { "content-type": "application/json" }) },
    ...(payload === undefined ? {} : { payload }),
  });
  const type = String(r.headers["content-type"] ?? "");
  return [r.statusCode, type.includes("json") ? r.json() : r.body];
}

async function outcomes(
  cookie: string,
  method: Method,
  url: string,
  forms: Record<string, string | Buffer | undefined>,
): Promise<Record<string, [number, unknown]>> {
  const out: Record<string, [number, unknown]> = {};
  for (const [name, payload] of Object.entries(forms)) out[name] = await send(cookie, method, url, payload);
  return out;
}

const BODY_FORMS = {
  absent: undefined,
  empty: "",
  null: "null",
  list: "[1]",
  truncated: '{"a":',
  notUtf8: Buffer.from([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]),
  nan: '{"name":"n","type":"sse","url":"http://intra.lan/mcp","enabled":NaN}',
} as const;
const PARSE_ERROR = (text: string) => [400, { detail: `Corps JSON invalide : ${text}` }];
const NOT_OBJECT = [400, { detail: "Le payload doit être un objet JSON." }];
const STDIO =
  "Serveur MCP de type commande locale : non pris en charge. Utilisez une adresse HTTP (streamable) ou SSE.";

describe("/api/mcp request forms", () => {
  it("shared server publication: body bytes and fields", async () => {
    const valid = { name: "Docs", type: "sse", url: "http://intra.lan:9000/mcp" };
    const body = (o: Record<string, unknown>) => JSON.stringify({ ...valid, ...o });
    const got = await outcomes(admin, "POST", "/api/mcp/shared-servers", {
      ...BODY_FORMS,
      nameAbsent: JSON.stringify({ type: "sse", url: "http://intra.lan/mcp" }),
      nameNumber: body({ name: 12 }),
      typeUpper: body({ type: " HTTP " }),
      typeNull: body({ type: null }),
      typeStdio: body({ type: "stdio", command: "npx srv" }),
      authModeUpper: body({ auth_mode: "Bearer", auth_secret: "jeton" }),
      headersObject: body({ headers: { a: 1 } }),
      headersText: body({ headers: "texte" }),
      pairNotObject: body({ headers: ["x"] }),
      enabledZero: body({ enabled: 0 }),
      secretNumber: body({ auth_secret: 5 }),
    });
    const summary = (r: [number, unknown]): unknown => {
      if (r[0] !== 200) return r;
      const s = (r[1] as { server: Record<string, unknown> }).server;
      return [200, s["name"], s["type"], s["enabled"], s["auth_mode"] ?? null];
    };
    expect(Object.fromEntries(Object.entries(got).map(([k, v]) => [k, summary(v)]))).toEqual({
      absent: PARSE_ERROR("Expecting value: line 1 column 1 (char 0)"),
      empty: PARSE_ERROR("Expecting value: line 1 column 1 (char 0)"),
      null: NOT_OBJECT,
      list: NOT_OBJECT,
      truncated: PARSE_ERROR("Expecting value: line 1 column 6 (char 5)"),
      notUtf8: [500, "Internal Server Error"],
      nan: [200, "n", "sse", true, ""],
      nameAbsent: [400, { detail: "Nom requis" }],
      nameNumber: [200, "12", "sse", true, ""],
      typeUpper: [200, "Docs", "http", true, ""],
      typeNull: [200, "Docs", "sse", true, ""],
      typeStdio: [400, { detail: STDIO }],
      authModeUpper: [200, "Docs", "sse", true, "bearer"],
      headersObject: [500, "Internal Server Error"],
      headersText: [200, "Docs", "sse", true, ""],
      pairNotObject: [200, "Docs", "sse", true, ""],
      enabledZero: [200, "Docs", "sse", false, ""],
      secretNumber: [200, "Docs", "sse", true, ""],
    });
  });

  it("shared server update and removal: path forms", async () => {
    const statuses: Record<string, number> = {};
    const body = JSON.stringify({ name: "N", type: "http", url: "http://intra.lan/mcp" });
    for (const id of ["shared:999", "shared:abc", "999", "shared:%2B1", "shared:1.0"]) {
      statuses[`PUT ${id}`] = (await send(admin, "PUT", `/api/mcp/shared-servers/${id}`, body))[0];
      statuses[`DELETE ${id}`] = (await send(admin, "DELETE", `/api/mcp/shared-servers/${id}`))[0];
    }
    statuses["DELETE custom ../x"] = (await send(admin, "DELETE", "/api/mcp/custom-servers/..%2Fx"))[0];
    statuses["DELETE custom absent"] = (await send(admin, "DELETE", "/api/mcp/custom-servers/absent"))[0];
    expect(statuses).toEqual({
      "PUT shared:999": 404,
      "DELETE shared:999": 404,
      "PUT shared:abc": 400,
      "DELETE shared:abc": 400,
      "PUT 999": 400,
      "DELETE 999": 400,
      "PUT shared:%2B1": 200,
      "DELETE shared:%2B1": 200,
      "PUT shared:1.0": 400,
      "DELETE shared:1.0": 400,
      "DELETE custom ../x": 404,
      "DELETE custom absent": 404,
    });
  });

  it("connection test drafts: body bytes and the fields checked before any connection", async () => {
    expect(
      await outcomes(bob, "POST", "/api/mcp/test", {
        ...BODY_FORMS,
        nan: '{"type":"stdio","command":"x","enabled":NaN}',
        sharedTrue: '{"shared":true,"type":"sse","url":"http://intra.lan/mcp"}',
        sharedText: '{"shared":"yes","type":"sse","url":"http://intra.lan/mcp"}',
        sharedId: '{"id":"shared:1","type":"sse","url":"http://intra.lan/mcp"}',
        stdio: '{"type":"stdio","command":"npx srv"}',
        stdioUpper: '{"type":" STDIO ","command":"npx srv"}',
        headersObject: '{"type":"sse","url":"http://intra.lan/mcp","headers":{"a":1}}',
        envNumber: '{"type":"stdio","command":"x","env":5}',
        idNumber: '{"id":5,"type":"stdio","command":"x"}',
      }),
    ).toEqual({
      absent: PARSE_ERROR("Expecting value: line 1 column 1 (char 0)"),
      empty: PARSE_ERROR("Expecting value: line 1 column 1 (char 0)"),
      null: NOT_OBJECT,
      list: NOT_OBJECT,
      truncated: PARSE_ERROR("Expecting value: line 1 column 6 (char 5)"),
      notUtf8: [500, "Internal Server Error"],
      nan: [400, { detail: STDIO }],
      sharedTrue: [403, { detail: "Admin required" }],
      sharedText: [403, { detail: "Admin required" }],
      sharedId: [403, { detail: "Admin required" }],
      stdio: [400, { detail: STDIO }],
      stdioUpper: [400, { detail: STDIO }],
      headersObject: [400, { detail: "Le champ « headers » doit être une liste de paires {name, value}." }],
      envNumber: [400, { detail: STDIO }],
      idNumber: [400, { detail: STDIO }],
    });
    expect(
      await outcomes(admin, "POST", "/api/mcp/test", {
        sharedBadType: '{"shared":true,"type":"ftp","url":"u"}',
        sharedHeadersObject: '{"shared":true,"type":"sse","url":"u","headers":{"a":1}}',
      }),
    ).toEqual({
      sharedBadType: [400, { detail: "type doit être 'sse' ou 'http'" }],
      sharedHeadersObject: [
        400,
        { detail: "Le champ « headers » doit être une liste de paires {name, value}." },
      ],
    });
  });
});
