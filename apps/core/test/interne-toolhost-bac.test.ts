// SPDX-License-Identifier: MIT
/** apps/core/test/interne-toolhost-bac.test.ts — internal routes the tool host calls for a sandbox: quota of the account, git credential typed at the editor's clone for the account of the signed envelope, old `.git-credentials.json`. */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUser, creerGardes, dependancesParDefaut, installerAuth } from "@elpis/auth";
import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configurerCoffre, creerIdentite, sign } from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerFamilleInterneToolhost } from "../src/relay/http-routes";
import { createConnector } from "../src/git/connectors";
import type { Http } from "../src/git/providers";
import { COLONNES_SECRET, dechiffrerLigne } from "../src/secrets/stockage";
import type { LigneSecret } from "../src/secrets/stockage";
import { appTest, callsOfToolHost, journalMuet } from "./aides";

const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
const SVC = "jeton-de-service-bac";

/** Servers behind which a Gitea recognizes the credentials; the others answer nothing. */
const forges: Http = (url) =>
  Promise.resolve(
    /^https:\/\/forge\.lan(?::3000)?\/api\/v1\/user$/u.test(url)
      ? { ok: true, status: 200, body: { login: "u" } }
      : { ok: false, status: 404, error: "HTTP 404: Not Found" },
  );

describe.each(ENGINES)("internal routes of the sandbox (%s)", (engine) => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  let ids: number[] = [];
  let vaultFolder = "";
  const actor = { userId: null, username: null };

  /** Token of the git account read in the vault (secret linked by `secret_id`), `null` without a secret. */
  const vaultToken = async (cid: unknown): Promise<string | null> => {
    const columns = COLONNES_SECRET.split(", ")
      .map((c) => `v.${c}`)
      .join(", ");
    const s = await t.base.get<LigneSecret & Record<string, unknown>>(
      `SELECT ${columns} FROM git_connectors c JOIN vault_secrets v ON v.id = c.secret_id WHERE c.id = ?`,
      [Number(cid)],
    );
    return s ? dechiffrerLigne(s) : null;
  };

  beforeAll(async () => {
    vaultFolder = mkdtempSync(join(tmpdir(), "elpis-bac-coffre-"));
    configurerCoffre({
      cleEnv: randomBytes(32).toString("base64"),
      systeme: join(vaultFolder, "absente.key"),
      repli: join(vaultFolder, ".vault.key"),
    });
    t = ouvrirBaseDeTest(engine);
    await initialiserBase(t.base);
    ids = [];
    for (const name of ["alice", "bob", "carol"]) ids.push(await createUser(t.base, name, `mdp-${name}`));
    const auth = { ...dependancesParDefaut(t.base, () => SVC) };
    app = await appTest({
      familles: [creerFamilleInterneToolhost({ auth, journal: journalMuet, http: forges })],
      gardes: creerGardes(auth),
      extensions: [(a) => installerAuth(a, auth)],
    });
  });

  afterAll(async () => {
    await app?.close();
    await t?.fermer();
    rmSync(vaultFolder, { recursive: true, force: true });
  });

  const call = callsOfToolHost(() => app, SVC);
  const stranger = callsOfToolHost(() => app, "autre");

  /** Git POST (`credential` or `legacy-credentials`) in the name of `account`; the tool host always sends the user name of a typed credential, possibly empty. */
  const send = (
    body: object,
    account = { user_id: ids[1] ?? 0, username: "bob" },
    route: "credential" | "legacy-credentials" = "credential",
  ) =>
    call(
      "POST",
      `/api/internal/git/${route}`,
      sign(creerIdentite(account), SVC),
      route === "credential" ? { username: "", ...body } : body,
    );

  it("sandbox quota: a database failure is not `no override` (500, the host reads an unknown quota)", async () => {
    await t.base.run("ALTER TABLE users RENAME TO users_away");
    try {
      expect((await call("GET", "/api/internal/sandbox/quota?user_id=2", null)).statusCode).toBe(500);
    } finally {
      await t.base.run("ALTER TABLE users_away RENAME TO users");
    }
  });

  it("sandbox quota: the override of the account, else null; service token required", async () => {
    for (const [id, sandbox_quota_mb] of [
      [2, 250],
      [3, "x"],
    ])
      await t.base.run("UPDATE users SET settings_json=? WHERE id=?", [
        JSON.stringify({ sandbox_quota_mb }),
        id ?? null,
      ]);
    for (const [id, quota_mb] of [
      [2, 250],
      [1, null],
      [3, null],
      [99, null],
    ] as const)
      expect((await call("GET", `/api/internal/sandbox/quota?user_id=${id}`, null)).json(), `${id}`).toEqual({
        ok: true,
        quota_mb,
      });
    expect((await call("GET", "/api/internal/sandbox/quota", null)).statusCode).toBe(400);
    expect((await stranger("GET", "/api/internal/sandbox/quota?user_id=2", null)).statusCode).toBe(401);
  });

  it("credential typed at the editor's clone: saved for the whole server when it is free, else for the organization of the repository, and for the server only on request; old credentials imported; refusals", async () => {
    const restore = surchargerConfig({ LOCAL_MCP_TOKEN: SVC });
    try {
      let r = await send({
        origine: "editeur",
        target: "https://forge.lan/o/r.git",
        username: " u ",
        token: "secret",
        provider_type: "",
      });
      const saved = r.json() as { connector_id: number };
      expect(saved).toEqual({ ok: true, saved: true, connector_id: expect.any(Number), host: "forge.lan" });
      const l = await t.base.get<Record<string, unknown>>(
        "SELECT id, provider_type, host, username, token_enc, label FROM git_connectors WHERE owner_user_id=? AND host=?",
        [2, "forge.lan"],
      );
      expect(l).toMatchObject({
        provider_type: "gitea",
        host: "forge.lan",
        username: "u",
        token_enc: "",
        label: "auto",
      });
      expect(await vaultToken(l?.["id"])).toBe("secret");
      r = await send({ origine: "editeur", target: "https://Forge.LAN:3000/o/r.git", token: "autre" });
      const second = r.json() as { connector_id: number };
      expect(second).toEqual({
        ok: true,
        saved: true,
        connector_id: expect.any(Number),
        host: "forge.lan:3000",
      });
      expect(second.connector_id).not.toBe(saved.connector_id);
      // Another repository of the same server: the account of the whole server is not replaced, the credential goes to the organization.
      r = await send({ origine: "editeur", target: "https://Forge.lan/o/autre.git", token: "pour-o" });
      const organization = r.json() as { connector_id: number };
      expect(organization).toEqual({
        ok: true,
        saved: true,
        connector_id: expect.any(Number),
        host: "forge.lan",
      });
      expect(organization.connector_id).not.toBe(saved.connector_id);
      expect(
        await t.base.get("SELECT path FROM git_connectors WHERE id=?", [organization.connector_id]),
      ).toEqual({ path: "o" });
      expect(await vaultToken(saved.connector_id)).toBe("secret");
      expect(await vaultToken(organization.connector_id)).toBe("pour-o");
      // The whole server requested: its account is the one refreshed.
      r = await send({
        origine: "editeur",
        target: "https://Forge.lan/o/autre.git",
        token: "neuf",
        scope: "",
      });
      expect(r.json()).toEqual({
        ok: true,
        saved: true,
        connector_id: saved.connector_id,
        host: "forge.lan",
      });
      expect(await vaultToken(saved.connector_id)).toBe("neuf");
      expect(await vaultToken(organization.connector_id)).toBe("pour-o");
      for (const target of ["", "https://forge.lan/x@evil.example/o/r.git"])
        expect((await send({ origine: "editeur", target, token: "x" })).json(), target).toEqual({
          ok: true,
          saved: false,
          connector_id: null,
          host: "",
        });
      expect(
        await t.base.get("SELECT id FROM git_connectors WHERE owner_user_id=? AND host=?", [
          2,
          "evil.example",
        ]),
      ).toBeUndefined();
      expect(
        (await call("POST", "/api/internal/git/credential", null, { target: "h", token: "x" })).statusCode,
      ).toBe(401);
      expect(
        (
          await send(
            { origine: "editeur", target: "h", token: "x" },
            { user_id: ids[1] ?? 0, username: "carol" },
          )
        ).statusCode,
      ).toBe(403);
      r = await send({
        origine: "editeur",
        user_id: ids[2],
        target: "https://forge3.lan/o/r.git",
        token: "x",
      });
      expect(r.json()).toMatchObject({ ok: true, saved: true, host: "forge3.lan" });
      expect(
        await t.base.all("SELECT owner_user_id FROM git_connectors WHERE host=?", ["forge3.lan"]),
      ).toEqual([{ owner_user_id: ids[1] }]);
      const encoded = (file: object): string => Buffer.from(JSON.stringify(file)).toString("base64");
      const legacy = encoded({ gitlab: { token: "gl", url: "https://gl.lan/x" } });
      r = await send({ user_id: ids[2], data_b64: legacy }, undefined, "legacy-credentials");
      expect(r.json()).toEqual({ ok: true, created: 0, refused: 1 });
      expect(await t.base.get("SELECT id FROM git_connectors WHERE host=?", ["gl.lan"])).toBeUndefined();
      const zoe = await createUser(t.base, "zoe", "mdp-zoe", { isAdmin: 1 });
      for (const h of ["gl.lan", "forge2.lan"])
        await createConnector(t.base, zoe, "gitea", h, { token: "z" }, actor);
      r = await send({ user_id: ids[2], data_b64: legacy }, undefined, "legacy-credentials");
      expect(r.json()).toEqual({ ok: true, created: 1 });
      expect(
        await t.base.all(
          "SELECT owner_user_id, label FROM git_connectors WHERE host=? AND owner_user_id<>?",
          ["gl.lan", zoe],
        ),
      ).toEqual([{ owner_user_id: ids[1], label: "imported" }]);
      // Already imported; then a `user` and a token that are not text, refused.
      for (const [data_b64, expected] of [
        [legacy, { ok: true, created: 0 }],
        [encoded({ gitea: { token: "t", user: true, url: "https://forge2.lan" } }), { ok: false }],
        [encoded({ github: { token: 5 } }), { ok: false }],
      ] as const)
        expect((await send({ data_b64 }, undefined, "legacy-credentials")).json()).toEqual(expected);
      for (const [body, status] of [
        [{ data_b64: "pas$base64" }, 400],
        [{ user_id: 2 }, 422],
        [[1], 422],
      ] as const)
        expect((await send(body, undefined, "legacy-credentials")).statusCode).toBe(status);
      for (const request of [call, stranger])
        expect(
          (await request("POST", "/api/internal/git/legacy-credentials", null, { data_b64: legacy }))
            .statusCode,
        ).toBe(401);
    } finally {
      restore();
    }
  });

  it("outside the editor's clone (origin absent or another): never anything saved, even for a server already registered or an `auto` account", async () => {
    const restore = surchargerConfig({ LOCAL_MCP_TOKEN: SVC });
    try {
      const admin = await createUser(t.base, "dora", "mdp-dora", { isAdmin: 1 });
      const bob = ids[1] ?? 0;
      await createConnector(t.base, admin, "gitea", "adm.lan:3000", { token: "a" }, actor);
      const own = await createConnector(t.base, bob, "gitlab", "propre.lan", { token: "p" }, actor);
      const auto = await createConnector(
        t.base,
        bob,
        "gitea",
        "auto.lan",
        { token: "q", label: "auto" },
        actor,
      );
      const refusal = { ok: true, saved: false, connector_id: null, host: "", refus: "editor_only" };
      for (const origine of [undefined, "agent", "Editeur", 1])
        for (const target of [
          "https://agent.lan/o/r.git",
          "https://ADM.lan:3000/o/r.git",
          "propre.lan",
          "auto.lan",
        ]) {
          const r = await send({ origine, target, token: "x" });
          expect(
            typeof origine === "string" ? r.json() : r.statusCode,
            `${String(origine)} ${target}`,
          ).toEqual(typeof origine === "string" ? refusal : 422);
        }
      for (const host of ["agent.lan", "adm.lan:3000"])
        expect(
          await t.base.get("SELECT id FROM git_connectors WHERE owner_user_id=? AND host=?", [bob, host]),
        ).toBeUndefined();
      expect(await vaultToken(own)).toBe("p");
      expect(await vaultToken(auto)).toBe("q");
      // From the editor: a server already taken and no repository that reads, nothing is saved by default; the server requested, its account is refreshed.
      const typed = { origine: "editeur", target: "https://propre.lan/o//r", token: "saisi" };
      expect((await send(typed)).json()).toMatchObject({ saved: false, connector_id: null });
      expect(await vaultToken(own)).toBe("p");
      expect((await send({ ...typed, scope: "" })).json()).toMatchObject({ saved: true, connector_id: own });
      expect(await vaultToken(own)).toBe("saisi");
    } finally {
      restore();
    }
  });
});
