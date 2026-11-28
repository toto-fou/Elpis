// SPDX-License-Identifier: MIT
/** apps/core/test/relay/http-native-inputs.test.ts — the internal relay routes on the native HTTP layer: the keys each handler reads are in its MESSAGE schema, the tool host's fields reach the handler, failures are the 422 list with no input echoed. */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUser, creerGardes, dependancesParDefaut, installerAuth } from "@elpis/auth";
import { schemaErreur422 } from "@elpis/contracts";
import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configurerCoffre, creerIdentite, IDENTITY_HEADER, sign } from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerFamilleInterneToolhost } from "../../src/relay/http-routes";
import {
  anchorRequestSchema,
  introspectRequestSchema,
  legacyCredentialsRequestSchema,
  notificationRequestSchema,
  pullRequestRequestSchema,
  typedCredentialRequestSchema,
} from "../../src/relay/internal-requests-schema";
import { appTest, journalMuet } from "../aides";

const SERVICE = "jeton-de-service-de-test-relais";
let t: BaseDeTest;
let app: FastifyInstance;
let restore: () => void;
let envelope = "";
let vault = "";
let uid = 0;

beforeAll(async () => {
  vault = mkdtempSync(join(tmpdir(), "elpis-relay-native-"));
  configurerCoffre({
    cleEnv: randomBytes(32).toString("base64"),
    systeme: join(vault, "absente.key"),
    repli: join(vault, ".vault.key"),
  });
  restore = surchargerConfig({ LOCAL_MCP_TOKEN: SERVICE });
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  uid = await createUser(t.base, "bob", "mdp-de-bob-1");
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

async function send(method: "GET" | "POST", url: string, body?: unknown) {
  const r = await app.inject({
    method,
    url,
    headers: {
      authorization: `Bearer ${SERVICE}`,
      [IDENTITY_HEADER]: envelope,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { payload: typeof body === "string" ? body : JSON.stringify(body) }),
  });
  return { status: r.statusCode, body: r.json<unknown>() };
}

describe("internal relay routes on the native HTTP layer", () => {
  it("consumer keys: every key a handler reads is in its schema", () => {
    const keys = (schema: { readonly shape: object }) => Object.keys(schema.shape);
    expect(keys(introspectRequestSchema)).toEqual(["token"]);
    expect(keys(notificationRequestSchema)).toEqual(["title", "body", "kind", "ref_type"]);
    expect(keys(pullRequestRequestSchema)).toEqual(["remote_url", "head", "base", "title", "body", "draft"]);
    expect(keys(anchorRequestSchema)).toEqual(["target", "query", "auto_id", "role", "center"]);
    expect(keys(typedCredentialRequestSchema)).toEqual([
      "origine",
      "target",
      "username",
      "token",
      "provider_type",
      "scope",
    ]);
    expect(keys(legacyCredentialsRequestSchema)).toEqual(["data_b64"]);
  });

  it("the tool host's fields reach the handlers; an unknown key is dropped", async () => {
    const notification = await send("POST", "/api/internal/notifications", {
      title: "Fin",
      body: "vm1 : OK",
      user_id: 999,
    });
    expect(notification.status).toBe(200);
    expect(
      await t.base.get("SELECT owner_user_id, kind, title, body, ref_type FROM notifications WHERE id=?", [
        (notification.body as { id: number }).id,
      ]),
    ).toEqual({
      owner_user_id: uid,
      kind: "automation",
      title: "Fin",
      body: "vm1 : OK",
      ref_type: "automation",
    });
    expect(
      await send("POST", "/api/internal/desktop/anchor", {
        target: "vm1",
        query: "Enregistrer",
        auto_id: "saveBtn",
        role: "button",
        center: [3, 4],
      }),
    ).toEqual({ status: 200, body: { ok: true } });
    expect(await send("GET", "/api/internal/desktop/anchor?target=vm1&query=enregistrer")).toEqual({
      status: 200,
      body: { ok: true, anchor: { auto_id: "saveBtn", role: "button", center: [3, 4] } },
    });
    const saved = await send("POST", "/api/internal/git/credential", {
      target: "https://forge.lan/o/r.git",
      username: " alice ",
      token: "jeton",
      provider_type: " gitlab ",
      origine: "editeur",
      scope: "",
    });
    expect(saved).toEqual({
      status: 200,
      body: { ok: true, saved: true, connector_id: expect.any(Number), host: "forge.lan" },
    });
    expect(
      await t.base.get("SELECT provider_type, username, path FROM git_connectors WHERE id=?", [
        (saved.body as { connector_id: number }).connector_id,
      ]),
    ).toEqual({ provider_type: "gitlab", username: "alice", path: "" });
    expect(await send("POST", "/api/internal/tokens/introspect", { token: " ept_inconnu " })).toEqual({
      status: 200,
      body: { ok: false },
    });
  });

  it("a wrong-typed field is a 422 the tool host reads as a refusal, with no input echoed", async () => {
    const r = await send("POST", "/api/internal/tokens/introspect", { token: 5 });
    expect(r.status).toBe(422);
    expect(schemaErreur422.safeParse(r.body).success).toBe(true);
    expect(r.body).toEqual({
      detail: [
        { type: "invalid_type", loc: ["body", "token"], msg: "type invalide (texte attendu)", input: null },
      ],
    });
    for (const unreadable of ['{"title":', '{"title":NaN}', '{"title":"\\ud800"}'])
      expect(await send("POST", "/api/internal/notifications", unreadable)).toEqual({
        status: 400,
        body: { detail: "Corps JSON invalide." },
      });
  });

  it("query forms: ASCII digits only, an unsafe integer is out of bounds", async () => {
    const quota = (form: string) => send("GET", `/api/internal/sandbox/quota?user_id=${form}`);
    expect(await quota(String(uid))).toEqual({ status: 200, body: { ok: true, quota_mb: null } });
    for (const form of ["abc", "1.0", "%2B1", "%201"])
      expect(await quota(form)).toEqual({
        status: 422,
        body: {
          detail: [
            {
              type: "invalid_type",
              loc: ["query", "user_id"],
              msg: "type invalide (entier attendu)",
              input: null,
            },
          ],
        },
      });
    expect((await quota("9007199254740993")).body).toEqual({
      detail: [{ type: "too_big", loc: ["query", "user_id"], msg: "hors bornes", input: null }],
    });
  });
});
