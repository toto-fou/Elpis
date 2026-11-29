// SPDX-License-Identifier: MIT
/** apps/core/test/secrets/http-inputs-characterization.test.ts — request forms of the vault routes (`/api/secrets*`): body bytes, field types and path ids, each pinned to its status and `{detail, code}` reply. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerSecret } from "../../src/secrets/stockage";
import { creerCompte, demarrerCore } from "../contracts/aides";
import type { CoreDeTest } from "../contracts/aides";

let core: CoreDeTest;
let cookie = "";
let uid = 0;

const ACTOR = { userId: 0, username: "ada", ip: null };
const CREATE = {
  name: "intranet",
  kind: "web-login",
  scope: { origins: ["https://intranet.example.lan"] },
  value: "Valeur-42",
};

beforeAll(async () => {
  core = await demarrerCore("main");
  uid = await creerCompte(core.base, "ada", "mdp-de-ada-1");
  cookie = await core.connecter("ada", "mdp-de-ada-1");
});

afterAll(async () => {
  await core.fermer();
});

/** Status and decoded reply of one request with raw body bytes. */
async function send(
  method: "POST" | "PUT",
  url: string,
  payload: string | Buffer | undefined,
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

async function newSecretId(name: string): Promise<number> {
  const [status, reply] = await send("POST", "/api/secrets", JSON.stringify({ ...CREATE, name }));
  expect(status).toBe(200);
  return (reply as { secret: { id: number } }).secret.id;
}

const INVALID_JSON = { detail: "Invalid JSON body.", code: "secret_request_invalid" };
const INVALID_REQUEST = { detail: "Invalid request.", code: "secret_request_invalid" };
const field = (name: string) => ({
  detail: `Invalid request: field '${name}' is incorrect.`,
  code: "secret_request_invalid",
});

describe("vault routes: request forms", () => {
  it("body bytes of a rotation: status and reply per form", async () => {
    const id = await newSecretId("rotation-forms");
    const forms: Record<string, string | Buffer | undefined> = {
      absent: undefined,
      empty: "",
      null: "null",
      list: "[]",
      truncated: '{"value":',
      notUtf8: Buffer.from([0x7b, 0x22, 0x76, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]),
      utf16: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('{"value":"utf16"}', "utf16le")]),
      nan: '{"value":NaN}',
      loneSurrogate: '{"value":"\\ud800"}',
      extraKey: '{"value":"x","other":1}',
      number: '{"value":5}',
      ok: '{"value":"rotated"}',
    };
    const outcomes: Record<string, [number, unknown]> = {};
    for (const [name, payload] of Object.entries(forms))
      outcomes[name] = await send("POST", `/api/secrets/${id}/rotate`, payload);
    const textPlain = await send("POST", `/api/secrets/${id}/rotate`, '{"value":"plain"}', "text/plain");
    const versions = (v: [number, unknown]) => (v[1] as { secret?: { version: number } }).secret?.version;
    expect({
      ...Object.fromEntries(
        Object.entries(outcomes).map(([k, v]) => [k, v[0] === 200 ? [200, versions(v)] : v]),
      ),
      textPlain: [textPlain[0], versions(textPlain)],
    }).toEqual({
      absent: [400, INVALID_JSON],
      empty: [400, INVALID_JSON],
      null: [400, INVALID_REQUEST],
      list: [400, INVALID_REQUEST],
      truncated: [400, INVALID_JSON],
      notUtf8: [400, INVALID_JSON],
      utf16: [400, INVALID_JSON],
      nan: [400, INVALID_JSON],
      loneSurrogate: [400, INVALID_JSON],
      extraKey: [400, INVALID_REQUEST],
      number: [400, field("value")],
      ok: [200, 2],
      textPlain: [200, 3],
    });
  });

  it("creation and update fields: a wrong type names the field, never the value", async () => {
    const id = await newSecretId("update-forms");
    const rows: [string, "POST" | "PUT", string, unknown][] = [
      ["create name number", "POST", "/api/secrets", { ...CREATE, name: 5 }],
      ["create kind unknown", "POST", "/api/secrets", { ...CREATE, kind: "ftp" }],
      ["create value missing", "POST", "/api/secrets", { ...CREATE, value: undefined }],
      ["create scope wrong", "POST", "/api/secrets", { ...CREATE, name: "s2", scope: { host: "h" } }],
      ["update username number", "PUT", `/api/secrets/${id}`, { username: 5 }],
      ["update value null", "PUT", `/api/secrets/${id}`, { value: null }],
      ["update policy wrong", "PUT", `/api/secrets/${id}`, { policy: { tls: "loose" } }],
      ["update empty object", "PUT", `/api/secrets/${id}`, {}],
      ["chat ids text", "PUT", "/api/chats/c1/secrets", { ids: ["1"] }],
    ];
    const outcomes: Record<string, unknown> = {};
    for (const [name, method, url, body] of rows) {
      const [status, reply] = await send(method, url, JSON.stringify(body));
      outcomes[name] = status === 200 ? 200 : [status, reply];
    }
    expect(outcomes).toEqual({
      "create name number": [400, field("name")],
      "create kind unknown": [400, field("kind")],
      "create value missing": [400, field("value")],
      "create scope wrong": [400, field("scope.origins")],
      "update username number": [400, field("username")],
      "update value null": [400, field("value")],
      "update policy wrong": [400, field("policy.tls")],
      "update empty object": 200,
      "chat ids text": [400, field("ids.0")],
    });
  });

  it("path ids: any form other than plain digits without a leading zero is an unknown secret", async () => {
    const id = await newSecretId("path-forms");
    const outcomes: Record<string, number> = {};
    for (const form of [String(id), `0${id}`, "abc", "0", `${id}.0`, `%2B${id}`, "9007199254740993", ""])
      outcomes[form] = (await send("PUT", `/api/secrets/${form}`, "{}"))[0];
    expect(outcomes).toEqual({
      [String(id)]: 200,
      [`0${id}`]: 404,
      abc: 404,
      "0": 404,
      [`${id}.0`]: 404,
      [`%2B${id}`]: 404,
      "9007199254740993": 404,
      "": 404, // D5: a trailing slash is a plain 404, no 307
    });
  });

  it("an MCP server secret: the update route refuses a new value, as rotation does; other fields still change", async () => {
    const mcp = await creerSecret(
      core.base,
      uid,
      { name: "mcp-srv", kind: "mcp", scope: { server: "srv-1" }, value: '{"auth":"x"}' },
      { ...ACTOR, userId: uid },
    );
    expect(await send("PUT", `/api/secrets/${mcp.id}`, JSON.stringify({ value: "nue" }))).toEqual([
      409,
      {
        detail:
          "This secret holds the credentials of an MCP server: change or delete them with the server (MCP servers; Administration › Models and services › MCP for a shared server). A new value would replace them with a single value.",
        code: "secret_managed",
      },
    ]);
    const [status, reply] = await send(
      "PUT",
      `/api/secrets/${mcp.id}`,
      JSON.stringify({ value: "", username: "svc" }),
    );
    expect([status, (reply as { secret?: { version: number; username: string } }).secret]).toEqual([
      200,
      expect.objectContaining({ version: 1, username: "svc" }),
    ]);
  });
});
