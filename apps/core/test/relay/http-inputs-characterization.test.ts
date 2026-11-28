// SPDX-License-Identifier: MIT
/** apps/core/test/relay/http-inputs-characterization.test.ts — request forms of the tool host's internal routes (`/api/internal/*` of the relay family): bodies, query parameters and the signed account, each pinned to its status and reply. */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUser, creerGardes, dependancesParDefaut, installerAuth } from "@elpis/auth";
import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configurerCoffre, creerIdentite, IDENTITY_HEADER, sign } from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerFamilleInterneToolhost } from "../../src/relay/http-routes";
import { appTest, journalMuet } from "../aides";

const SERVICE = "jeton-de-service-de-test-relais";
let t: BaseDeTest;
let app: FastifyInstance;
let restore: () => void;
let envelope = "";
let vault = "";

beforeAll(async () => {
  vault = mkdtempSync(join(tmpdir(), "elpis-relay-inputs-"));
  configurerCoffre({
    cleEnv: randomBytes(32).toString("base64"),
    systeme: join(vault, "absente.key"),
    repli: join(vault, ".vault.key"),
  });
  restore = surchargerConfig({ LOCAL_MCP_TOKEN: SERVICE });
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  const uid = await createUser(t.base, "bob", "mdp-de-bob-1");
  envelope = sign(creerIdentite({ user_id: uid, username: "bob" }), SERVICE);
  const auth = { ...dependancesParDefaut(t.base, () => SERVICE) };
  app = await appTest({
    familles: [creerFamilleInterneToolhost({ auth, journal: journalMuet })],
    gardes: creerGardes(auth),
    extensions: [(a) => installerAuth(a, auth)],
  });
});

afterAll(async () => {
  await app.close();
  await t.fermer();
  restore();
  rmSync(vault, { recursive: true, force: true });
});

/** Status and reply of one call as the tool host makes it; a 422 list keeps each item's type and location only. */
async function send(method: "GET" | "POST", url: string, payload?: string | Buffer): Promise<unknown> {
  const r = await app.inject({
    method,
    url,
    headers: {
      authorization: `Bearer ${SERVICE}`,
      [IDENTITY_HEADER]: envelope,
      ...(payload === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(payload === undefined ? {} : { payload }),
  });
  const type = String(r.headers["content-type"] ?? "");
  const reply: unknown = type.includes("json") ? r.json() : r.body;
  if (r.statusCode === 422 && typeof reply === "object" && reply !== null && "detail" in reply) {
    const items = (reply as { detail: { type: string; loc: (string | number)[] }[] }).detail;
    return [422, items.map((i) => [i.type, i.loc.join(".")])];
  }
  return [r.statusCode, reply];
}

async function outcomes(
  method: "GET" | "POST",
  url: string,
  forms: Record<string, string | Buffer | undefined>,
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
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
} as const;

describe("internal relay routes: request forms", () => {
  it("token introspection: body bytes and the token field", async () => {
    expect(
      await outcomes("POST", "/api/internal/tokens/introspect", {
        ...BODY_FORMS,
        tokenNumber: '{"token":5}',
        tokenNull: '{"token":null}',
        tokenBlank: '{"token":"  "}',
        tokenUnknown: '{"token":"ept_inconnu"}',
      }),
    ).toEqual({
      absent: [400, { detail: "token requis" }],
      empty: [400, { detail: "token requis" }],
      null: [400, { detail: "token requis" }],
      list: [500, "Internal Server Error"],
      truncated: [400, { detail: "token requis" }],
      notUtf8: [400, { detail: "token requis" }],
      tokenNumber: [200, { ok: false }],
      tokenNull: [400, { detail: "token requis" }],
      tokenBlank: [400, { detail: "token requis" }],
      tokenUnknown: [200, { ok: false }],
    });
  });

  it("notification: body bytes and fields (Pydantic model)", async () => {
    const ok = (o: Record<string, unknown>) => JSON.stringify({ title: "Fin", ...o });
    const got = await outcomes("POST", "/api/internal/notifications", {
      ...BODY_FORMS,
      nan: '{"title":NaN}',
      loneSurrogate: ok({ body: "\ud800" }),
      titleNumber: ok({ title: 5 }),
      titleEmpty: ok({ title: "" }),
      kindOther: ok({ kind: "security" }),
      extraKey: ok({ user_id: 1 }),
      minimal: ok({}),
    });
    const ids = Object.fromEntries(
      Object.entries(got).map(([k, v]) => {
        const [status, reply] = v as [number, unknown];
        return [k, status === 200 ? [200, (reply as { ok: boolean }).ok] : v];
      }),
    );
    expect(ids).toEqual({
      absent: [422, [["missing", "body"]]],
      empty: [422, [["missing", "body"]]],
      null: [422, [["missing", "body"]]],
      list: [422, [["model_attributes_type", "body"]]],
      truncated: [422, [["json_invalid", "body.5"]]],
      notUtf8: [400, { detail: "There was an error parsing the body" }],
      nan: [500, "Internal Server Error"],
      loneSurrogate: [500, "Internal Server Error"],
      titleNumber: [422, [["string_type", "body.title"]]],
      titleEmpty: [422, [["string_too_short", "body.title"]]],
      kindOther: [422, [["literal_error", "body.kind"]]],
      extraKey: [200, true],
      minimal: [200, true],
    });
  });

  it("pull request: fields (Pydantic model), a fallback once valid (no Git account)", async () => {
    const demand = {
      remote_url: "http://forge.lan/o/r.git",
      head: "agent/x",
      base: "main",
      title: "Ajoute X",
    };
    const body = (o: Record<string, unknown>) => JSON.stringify({ ...demand, ...o });
    const got = await outcomes("POST", "/api/internal/git/pr", {
      draftText: body({ draft: "true" }),
      draftOne: body({ draft: 1 }),
      titleEmpty: body({ title: "" }),
      headAbsent: JSON.stringify({ ...demand, head: undefined }),
      valid: body({ body: "corps", draft: false }),
    });
    const rule = [
      200,
      { ok: true, result: expect.objectContaining({ outcome: "fallback", host: "forge.lan" }) },
    ];
    expect(got).toEqual({
      draftText: rule,
      draftOne: rule,
      titleEmpty: [422, [["string_too_short", "body.title"]]],
      headAbsent: [422, [["missing", "body.head"]]],
      valid: rule,
    });
  });

  it("desktop anchors: body fields and query parameters", async () => {
    const anchor = { target: "vm1", query: "enregistrer", auto_id: "saveBtn" };
    const body = (o: Record<string, unknown>) => JSON.stringify({ ...anchor, ...o });
    expect(
      await outcomes("POST", "/api/internal/desktop/anchor", {
        absent: undefined,
        centerText: body({ center: "x" }),
        centerLong: body({ center: [1, 2, 3, 4, 5] }),
        roleNumber: body({ role: 5 }),
        autoIdEmpty: body({ auto_id: "" }),
        valid: body({ role: "button", center: [8.0, 5] }),
      }),
    ).toEqual({
      absent: [422, [["missing", "body"]]],
      centerText: [422, [["list_type", "body.center"]]],
      centerLong: [422, [["too_long", "body.center"]]],
      roleNumber: [422, [["string_type", "body.role"]]],
      autoIdEmpty: [422, [["string_too_short", "body.auto_id"]]],
      valid: [200, { ok: true }],
    });
    expect({
      found: await send("GET", "/api/internal/desktop/anchor?target=vm1&query=enregistrer"),
      queryAbsent: await send("GET", "/api/internal/desktop/anchor?target=vm1"),
      targetAbsent: await send("GET", "/api/internal/desktop/anchor?query=enregistrer"),
    }).toEqual({
      found: [200, { ok: true, anchor: { auto_id: "saveBtn", role: "button", center: [8, 5] } }],
      queryAbsent: [422, [["missing", "query.query"]]],
      targetAbsent: [422, [["missing", "query.target"]]],
    });
  });

  it("query parameters of the quota and the identity", async () => {
    const got: Record<string, unknown> = {};
    for (const url of [
      "/api/internal/sandbox/quota",
      "/api/internal/sandbox/quota?user_id=0",
      "/api/internal/sandbox/quota?user_id=1",
      "/api/internal/sandbox/quota?user_id=%2B1",
      "/api/internal/sandbox/quota?user_id=%201",
      "/api/internal/sandbox/quota?user_id=1.0",
      "/api/internal/sandbox/quota?user_id=abc",
      "/api/internal/sandbox/quota?user_id=9007199254740993",
      "/api/internal/identity?username=",
      "/api/internal/identity?username=bob",
      "/api/internal/identity?username=BOB&canonical=1",
    ])
      got[url] = ((await send("GET", url)) as [number, unknown])[0];
    expect(got).toEqual({
      "/api/internal/sandbox/quota": 400,
      "/api/internal/sandbox/quota?user_id=0": 400,
      "/api/internal/sandbox/quota?user_id=1": 200,
      "/api/internal/sandbox/quota?user_id=%2B1": 200,
      "/api/internal/sandbox/quota?user_id=%201": 200,
      "/api/internal/sandbox/quota?user_id=1.0": 200,
      "/api/internal/sandbox/quota?user_id=abc": 422,
      "/api/internal/sandbox/quota?user_id=9007199254740993": 400,
      "/api/internal/identity?username=": 400,
      "/api/internal/identity?username=bob": 200,
      "/api/internal/identity?username=BOB&canonical=1": 200,
    });
  });

  it("Git credential typed at a clone and old credential files: body bytes and fields", async () => {
    const saved = (o: Record<string, unknown>) =>
      JSON.stringify({
        target: "https://forge.lan/o/r.git",
        username: "bob",
        token: "jeton-saisi",
        provider_type: "gitea",
        origine: "editeur",
        ...o,
      });
    expect(
      await outcomes("POST", "/api/internal/git/credential", {
        ...BODY_FORMS,
        originOther: saved({ origine: "agent" }),
        targetNumber: saved({ target: 5 }),
        scopeNumber: saved({ scope: 5 }),
        valid: saved({}),
      }),
    ).toEqual({
      absent: [200, { ok: true, saved: false, connector_id: null, host: "", refus: "editor_only" }],
      empty: [200, { ok: true, saved: false, connector_id: null, host: "", refus: "editor_only" }],
      null: [200, { ok: true, saved: false, connector_id: null, host: "", refus: "editor_only" }],
      list: [200, { ok: true, saved: false, connector_id: null, host: "", refus: "editor_only" }],
      truncated: [200, { ok: true, saved: false, connector_id: null, host: "", refus: "editor_only" }],
      notUtf8: [200, { ok: true, saved: false, connector_id: null, host: "", refus: "editor_only" }],
      originOther: [200, { ok: true, saved: false, connector_id: null, host: "", refus: "editor_only" }],
      targetNumber: [200, { ok: true, saved: false, connector_id: null, host: "" }],
      scopeNumber: [200, { ok: true, saved: true, connector_id: 1, host: "forge.lan" }],
      valid: [200, { ok: true, saved: true, connector_id: 2, host: "forge.lan" }],
    });
    expect(
      await outcomes("POST", "/api/internal/git/legacy-credentials", {
        ...BODY_FORMS,
        dataNumber: '{"data_b64":5}',
        dataMalformed: '{"data_b64":"!!"}',
        dataEmpty: '{"data_b64":""}',
      }),
    ).toEqual({
      absent: [400, { detail: "data_b64 requis" }],
      empty: [400, { detail: "data_b64 requis" }],
      null: [400, { detail: "data_b64 requis" }],
      list: [400, { detail: "data_b64 requis" }],
      truncated: [400, { detail: "data_b64 requis" }],
      notUtf8: [400, { detail: "data_b64 requis" }],
      dataNumber: [400, { detail: "data_b64 requis" }],
      dataMalformed: [400, { detail: "data_b64 requis" }],
      dataEmpty: [200, { ok: true, created: 0 }],
    });
  });
});
