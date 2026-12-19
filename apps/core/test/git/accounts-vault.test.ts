// SPDX-License-Identifier: MIT
/** apps/core/test/git/accounts-vault.test.ts — git accounts on the "Secrets" vault (SQLite, PostgreSQL if ELPIS_TEST_PG): write-only token (empty = unchanged), honest `has_token`, host, type or effective API changed without a token: token cleared (secret or old plaintext), deletion with the secret, logged read and checked scope; git credential, its presence (not counted) and hosts of the git accounts for the signed envelope's account only; saving by the editor's clone only; legacy `.git-credentials.json` imported to verify; account deletion. */
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUser, creerGardes, dependancesParDefaut, installerAuth } from "@elpis/auth";
import { HttpError } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { initialiserBase, MIGRATIONS_TS } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import {
  configurerCoffre,
  configureAudit,
  creerIdentite,
  IDENTITY_HEADER,
  oublierConfigurationAudit,
  sign,
} from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { deleteUserFull } from "../../src/accounts/suppression";
import { createGitFamily } from "../../src/git/routes";
import { creerFamilleInterneToolhost } from "../../src/relay/http-routes";
import { creerFamilleSecrets } from "../../src/secrets/routes";
import {
  userContext,
  createConnector,
  getConnector,
  gitCredentialAvailable,
  resolveGitCredential,
  updateConnector,
} from "../../src/git/connectors";
import { setForbiddenAddresses } from "../../src/git/guard";
import {
  COLONNES_SECRET,
  dechiffrerLigne,
  modifierSecret,
  supprimerSecret,
} from "../../src/secrets/stockage";
import type { LigneSecret } from "../../src/secrets/stockage";
import { appTest, journalMuet } from "../aides";

const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
const SVC = "svc-coffre-git";

describe.each(ENGINES)("git accounts on the vault (%s)", (engine) => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  let srv: Server;
  let host = "";
  let folder = "";
  let logDir = "";
  let key = "";
  let bob = 0;
  let alice = 0;
  let admin = 0;
  let restore: () => void = () => undefined;
  let cacheBefore: string | undefined;
  const received: string[] = [];

  const setVaultKey = (k: string): void =>
    configurerCoffre({
      cleEnv: k,
      systeme: join(folder, "absente.key"),
      repli: join(folder, ".vault.key"),
    });

  /** Security log rows of one action. */
  const events = (action: string): Record<string, unknown>[] =>
    readdirSync(logDir)
      .filter((n) => n.endsWith(".jsonl"))
      .flatMap((n) => readFileSync(join(logDir, n), "utf8").split("\n"))
      .filter((l) => l.startsWith("{"))
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((l) => l["action"] === action);

  const wholeLog = (): string =>
    readdirSync(logDir)
      .map((n) => readFileSync(join(logDir, n), "utf8"))
      .join("");

  const call = (
    uid: number,
    method: "GET" | "POST" | "PUT" | "DELETE",
    url: string,
    body?: unknown,
  ): Promise<{ statusCode: number; body: string; json: () => unknown }> =>
    app.inject({
      method: method,
      url,
      headers: {
        "x-uid": String(uid),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });

  const internal = (
    method: "GET" | "POST",
    url: string,
    identity: string | null,
    body?: unknown,
  ): Promise<{ statusCode: number; body: string; headers: Record<string, unknown>; json: () => unknown }> =>
    app.inject({
      method: method,
      url,
      headers: {
        authorization: `Bearer ${SVC}`,
        ...(identity === null ? {} : { [IDENTITY_HEADER]: identity }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });

  const envelope = (uid: number, name: string, o: { key?: string; chat?: string } = {}): string =>
    sign(creerIdentite({ user_id: uid, username: name, chat_id: o.chat ?? "" }), o.key ?? SVC);

  const row = async (cid: number): Promise<Record<string, unknown>> =>
    (await t.base.get<Record<string, unknown>>(
      "SELECT id, host, path, label, username, token_enc, token_scheme, secret_id FROM git_connectors WHERE id = ?",
      [cid],
    )) as Record<string, unknown>;

  const secret = async (sid: unknown): Promise<Record<string, unknown> | undefined> =>
    t.base.get<Record<string, unknown>>(`SELECT ${COLONNES_SECRET} FROM vault_secrets WHERE id = ?`, [
      Number(sid),
    ]);

  const plaintext = (s: Record<string, unknown> | undefined): string =>
    dechiffrerLigne(s as unknown as LigneSecret);

  const gitAccounts = async (uid: number): Promise<Record<string, unknown>[]> =>
    ((await call(uid, "GET", "/api/git/connectors")).json() as { connectors: Record<string, unknown>[] })
      .connectors;

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "elpis-coffre-git-"));
    logDir = join(folder, "journal");
    mkdirSync(logDir);
    key = randomBytes(32).toString("base64");
    setVaultKey(key);
    configureAudit({ service: "main", auditDir: logDir, hmacKeyPath: "/nonexistent" });
    restore = surchargerConfig({
      LOCAL_MCP_TOKEN: SVC,
      DB_PATH: join(folder, "user_db", "app.db"),
      SANDBOX_DIR: join(folder, "sandboxes"),
      MEMORY_DIR: join(folder, "sandboxes"),
      USER_SKILLS_DIR: join(folder, "user_skills"),
      SKINS_DIR: join(folder, "skins"),
    });
    cacheBefore = process.env["CHART_CACHE_DIR"];
    process.env["CHART_CACHE_DIR"] = join(folder, "charts");
    t = ouvrirBaseDeTest(engine);
    await initialiserBase(t.base);
    bob = await createUser(t.base, "bob", "mdp-bob");
    alice = await createUser(t.base, "alice", "mdp-alice");
    admin = await createUser(t.base, "root", "mdp-root", { isAdmin: 1 });
    setForbiddenAddresses(() => false);
    srv = createServer((req, res) => {
      received.push(req.headers.authorization ?? "");
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ login: "bob" }));
    });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", () => ok()));
    host = `127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const auth = { ...dependancesParDefaut(t.base, () => SVC) };
    app = await appTest({
      familles: [
        createGitFamily({ base: t.base, audit: () => undefined }),
        creerFamilleInterneToolhost({ auth, journal: journalMuet }),
        creerFamilleSecrets({ base: t.base, auth }),
      ],
      gardes: {
        ...creerGardes(auth),
        session: (req) => {
          if (req.headers["x-uid"] === undefined) throw new HttpError(401, "not logged in");
          req.utilisateur = { id: Number(req.headers["x-uid"]), username: null };
        },
      },
      extensions: [(a) => installerAuth(a, auth)],
    });
  });

  afterAll(async () => {
    setForbiddenAddresses(null);
    restore();
    if (cacheBefore === undefined) delete process.env["CHART_CACHE_DIR"];
    else process.env["CHART_CACHE_DIR"] = cacheBefore;
    oublierConfigurationAudit();
    await app.close();
    await new Promise((ok) => srv.close(ok));
    await t.fermer();
    rmSync(folder, { recursive: true, force: true });
  });

  it("creation: token in a `git` secret (scope: the host), never in clear nor returned; has_token true; test with that token", async () => {
    const r = await call(bob, "POST", "/api/git/connectors", {
      provider_type: "gitea",
      host: host,
      token: "tok-1",
      username: "bob",
      label: "Équipe",
    });
    expect(r.statusCode).toBe(200);
    const cid = (r.json() as { id: number }).id;
    const l = await row(cid);
    expect(l).toMatchObject({ token_enc: "", token_scheme: "vault" });
    const s = await secret(l["secret_id"]);
    expect(s).toMatchObject({ kind: "git", name: `git-${host.replace(":", "-")}-equipe`, username: "bob" });
    expect(Number(s?.["user_id"])).toBe(bob);
    expect(JSON.parse(String(s?.["scope_json"]))).toEqual({ host: host });
    expect(JSON.parse(String(s?.["policy_json"]))).toMatchObject({ subagents: true, routines: true });
    expect(JSON.parse(String(s?.["meta_json"]))).toEqual({ connector_id: cid });
    expect(plaintext(s)).toBe("tok-1");
    const list = await call(bob, "GET", "/api/git/connectors");
    expect(list.body).not.toContain("tok-1");
    expect((list.json() as { connectors: Record<string, unknown>[] }).connectors).toEqual([
      expect.objectContaining({ id: cid, host: host, token_scheme: "vault", has_token: true }),
    ]);
    const secrets = (await call(bob, "GET", "/api/secrets")).json() as {
      secrets: Record<string, unknown>[];
    };
    expect(secrets.secrets.map((x) => [x["kind"], x["scope"]])).toEqual([["git", { host: host }]]);
    expect(JSON.stringify(secrets)).not.toContain("tok-1");
    const attempt = await call(bob, "POST", `/api/git/connectors/${cid}/test`);
    expect(attempt.json()).toMatchObject({ ok: true });
    expect(Buffer.from(String(received.at(-1)).replace("Basic ", ""), "base64").toString()).toBe("bob:tok-1");
    expect(events("vault.secret.created").at(-1)).toMatchObject({
      user_id: bob,
      details: { kind: "git" },
    });
    expect(events("vault.secret.used").at(-1)).toMatchObject({
      user_id: bob,
      details: { kind: "git", usage: "git", target: host },
    });
    expect(wholeLog()).not.toContain("tok-1");
  });

  it("update: empty = unchanged; another server (host, type or API) without a token: refused, nothing changes; new token → version n+1, renamed if the host changes", async () => {
    const actor = { userId: bob, username: "bob" };
    const cid = await createConnector(
      t.base,
      bob,
      "gitlab",
      "forge.lan",
      { token: "tok-a", username: "u1", label: "pro" },
      actor,
    );
    const sid = (await row(cid))["secret_id"];
    const original = await secret(sid);
    expect(
      (await call(bob, "PUT", `/api/git/connectors/${cid}`, { label: "pro", token: "  " })).statusCode,
    ).toBe(200);
    expect(await secret(sid)).toEqual(original);
    expect(
      (await call(bob, "PUT", `/api/git/connectors/${cid}`, { api_base: "https://forge.lan/api/v4" }))
        .statusCode,
    ).toBe(200);
    expect(await secret(sid)).toEqual(original);
    expect((await call(bob, "PUT", `/api/git/connectors/${cid}`, { token: "tok-b" })).statusCode).toBe(200);
    let s = await secret(sid);
    expect(Number(s?.["version"])).toBe(2);
    expect(plaintext(s)).toBe("tok-b");
    expect(
      (await call(bob, "PUT", `/api/git/connectors/${cid}`, { host: "GIT.Neuf.lan:8443", token: "tok-c" }))
        .statusCode,
    ).toBe(200);
    s = await secret(sid);
    expect(s).toMatchObject({ name: "git-git.neuf.lan-8443-pro" });
    expect(JSON.parse(String(s?.["scope_json"]))).toEqual({ host: "git.neuf.lan:8443" });
    expect(plaintext(s)).toBe("tok-c");
    expect((await call(bob, "PUT", `/api/git/connectors/${cid}`, { username: "u2" })).statusCode).toBe(200);
    expect(await secret(sid)).toMatchObject({ username: "u2", version: s?.["version"] });
    expect((await call(alice, "PUT", `/api/git/connectors/${cid}`, { token: "pirate" })).statusCode).toBe(
      404,
    );
    expect(plaintext(await secret(sid))).toBe("tok-c");
    for (const [i, body] of [
      { host: "ailleurs.lan" },
      { api_base: "https://evil.example/api/v4" },
      { provider_type: "bitbucket-cloud" },
      { host: "x.lan", token: "" },
    ].entries()) {
      const c = await createConnector(
        t.base,
        bob,
        "gitlab",
        `dep${i}.lan`,
        { token: "tok-d", label: `dep-${i}` },
        actor,
      );
      const before = [await row(c), await secret((await row(c))["secret_id"])];
      const r = await call(bob, "PUT", `/api/git/connectors/${c}`, body);
      expect([r.statusCode, r.json()], JSON.stringify(body)).toEqual([
        400,
        {
          detail: "Enter the token again: it was given for another server, or for a narrower scope.",
        },
      ]);
      expect([await row(c), await secret(before[0]?.["secret_id"])], JSON.stringify(body)).toEqual(before);
      expect(wholeLog()).not.toContain("tok-d");
    }
    // A row from before the vault (migration pending): its old plaintext token never goes to another host.
    const legacy = await t.base.insertId(
      "INSERT INTO git_connectors(owner_user_id, provider_type, host, api_base, label, username, token_enc, token_scheme, created_at, updated_at) VALUES (?, 'gitea', 'vieux.lan', '', 'legacy', 'bob', 'TOK-CLAIR', 'plain', 1, 1)",
      [bob],
    );
    await expect(updateConnector(t.base, bob, legacy, { host: "evil.example" }, actor)).rejects.toThrow(
      "entered for another server",
    );
    expect(await row(legacy)).toMatchObject({ host: "vieux.lan", token_enc: "TOK-CLAIR" });
    const moved = { host: "evil.example", token: "tok-neuf" };
    expect(await updateConnector(t.base, bob, legacy, moved, actor)).toBe(true);
    expect(await row(legacy)).toMatchObject({ host: "evil.example", token_enc: "" });
    expect(plaintext(await secret((await row(legacy))["secret_id"]))).toBe("tok-neuf");
    const unchanged = await t.base.insertId(
      "INSERT INTO git_connectors(owner_user_id, provider_type, host, api_base, label, username, token_enc, token_scheme, created_at, updated_at) VALUES (?, 'gitea', 'garde.lan', '', 'legacy', 'bob', 'TOK-GARDE', 'plain', 1, 1)",
      [bob],
    );
    expect(await updateConnector(t.base, bob, unchanged, { label: "renomme" }, actor)).toBe(true);
    expect(await row(unchanged)).toMatchObject({ token_enc: "TOK-GARDE", label: "renomme" });
    expect(MIGRATIONS_TS).toContain("0027_vault_git");
    for (const c of [legacy, unchanged])
      expect((await call(bob, "DELETE", `/api/git/connectors/${c}`)).statusCode).toBe(200);
  });

  it("scope changed or secret deleted in Secrets, key changed: has_token false, no token (refusal logged); a token entered again repairs it", async () => {
    const actor = { userId: bob, username: "bob" };
    const cid = await createConnector(t.base, bob, "gitea", "10.9.0.1:3000", { token: "tok-p" }, actor);
    const sid = Number((await row(cid))["secret_id"]);
    const url = "http://10.9.0.1:3000/o/r.git";
    const hasToken = async (): Promise<unknown> =>
      (await gitAccounts(bob)).find((c) => c["id"] === cid)?.["has_token"];
    expect(await resolveGitCredential(t.base, bob, url, userContext(actor))).toMatchObject({
      token: "tok-p",
      host: "10.9.0.1:3000",
    });
    await modifierSecret(t.base, bob, sid, { scope: { host: "autre.lan" }, value: "v" }, actor);
    expect(await hasToken()).toBe(false);
    expect(await resolveGitCredential(t.base, bob, url, userContext(actor))).toBeNull();
    expect(events("vault.secret.refused").at(-1)).toMatchObject({
      details: { code: "secret_scope_mismatch", usage: "git" },
    });
    expect((await call(bob, "PUT", `/api/git/connectors/${cid}`, { token: "tok-q" })).statusCode).toBe(200);
    expect(await hasToken()).toBe(true);
    expect((await resolveGitCredential(t.base, bob, url, userContext(actor)))?.token).toBe("tok-q");
    setVaultKey(randomBytes(32).toString("base64"));
    try {
      expect(await hasToken()).toBe(false);
      expect(await resolveGitCredential(t.base, bob, url, userContext(actor))).toBeNull();
      expect(events("vault.secret.refused").at(-1)).toMatchObject({
        details: { code: "secret_undecryptable" },
      });
    } finally {
      setVaultKey(key);
    }
    expect(await hasToken()).toBe(true);
    await supprimerSecret(t.base, bob, sid, actor);
    expect(await hasToken()).toBe(false);
    expect(await resolveGitCredential(t.base, bob, url, userContext(actor))).toBeNull();
    expect((await call(bob, "PUT", `/api/git/connectors/${cid}`, { token: "tok-r" })).statusCode).toBe(200);
    const newId = (await row(cid))["secret_id"];
    expect(Number(newId)).not.toBe(sid);
    expect(plaintext(await secret(newId))).toBe("tok-r");
    expect(await hasToken()).toBe(true);
  });

  it("deleting a git account: its secret goes with it (logged); not another account's", async () => {
    const actor = { userId: bob, username: "bob" };
    const cid = await createConnector(t.base, bob, "gitea", "suppr.lan", { token: "tok-s" }, actor);
    const sid = (await row(cid))["secret_id"];
    expect((await call(alice, "DELETE", `/api/git/connectors/${cid}`)).statusCode).toBe(404);
    expect(await secret(sid)).toBeDefined();
    expect((await call(bob, "DELETE", `/api/git/connectors/${cid}`)).statusCode).toBe(200);
    expect(await secret(sid)).toBeUndefined();
    expect(events("vault.secret.deleted").at(-1)).toMatchObject({
      details: { secret_id: Number(sid), kind: "git" },
    });
  });

  it("internal git credential: the signed envelope's account only (never `user_id`), no-store, usage logged with the conversation", async () => {
    await createConnector(
      t.base,
      bob,
      "gitea",
      "10.0.0.42:3000",
      { token: "tok-int", username: "ci" },
      { userId: bob, username: "bob" },
    );
    const path = (uid: number): string =>
      `/api/internal/git/credential?user_id=${uid}&remote_url=${encodeURIComponent("http://10.0.0.42:3000/a/b.git")}`;
    const noEnvelope = await internal("GET", path(bob), null);
    expect(noEnvelope.statusCode).toBe(401);
    expect(noEnvelope.body).not.toContain("tok-int");
    expect((await internal("GET", path(bob), envelope(bob, "bob", { key: "autre" }))).statusCode).toBe(401);
    expect((await internal("GET", path(bob), envelope(bob, "alice"))).statusCode).toBe(403);
    const other = await internal("GET", path(bob), envelope(alice, "alice"));
    expect(other.statusCode).toBe(200);
    expect(other.json()).toEqual({ ok: true, credential: null });
    const ok = await internal("GET", path(0), envelope(bob, "bob", { chat: "chat-7" }));
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["cache-control"]).toBe("no-store");
    expect(ok.json()).toEqual({
      ok: true,
      credential: { username: "ci", token: "tok-int", host: "10.0.0.42:3000" },
    });
    expect(events("vault.secret.used").at(-1)).toMatchObject({
      user_id: bob,
      username: "bob",
      details: { usage: "git", target: "10.0.0.42:3000/a/b", chat_id: "chat-7", subagent: false },
    });
    expect((await internal("GET", "/api/internal/git/credential", envelope(bob, "bob"))).statusCode).toBe(
      400,
    );
  });

  it("git credential presence (tool messages): signed account, same rules as the read, nothing counted nor logged; hosts of the signed account's git accounts only", async () => {
    const actor = { userId: bob, username: "bob" };
    const cid = await createConnector(t.base, bob, "gitea", "10.0.0.43:3000", { token: "tok-pres" }, actor);
    const sid = Number((await row(cid))["secret_id"]);
    const url = encodeURIComponent("http://10.0.0.43:3000/a/b.git");
    const path = `/api/internal/git/credential/available?remote_url=${url}`;
    const uses = async (): Promise<number> => Number((await secret(sid))?.["use_count"]);
    const used = events("vault.secret.used").length;
    expect((await internal("GET", path, null)).statusCode).toBe(401);
    const r = await internal("GET", path, envelope(bob, "bob"));
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(r.json()).toEqual({ ok: true, available: true });
    expect((await internal("GET", path, envelope(alice, "alice"))).json()).toEqual({
      ok: true,
      available: false,
    });
    const other = `/api/internal/git/credential/available?remote_url=${encodeURIComponent("https://github.com/o/r.git")}`;
    expect((await internal("GET", other, envelope(bob, "bob"))).json()).toEqual({
      ok: true,
      available: false,
    });
    await modifierSecret(t.base, bob, sid, { policy: { subagents: false } }, actor);
    const subagentEnvelope = sign(
      creerIdentite({ user_id: bob, username: "bob", chat_id: "c#task-x", subagent: { type: "explore" } }),
      SVC,
    );
    expect((await internal("GET", path, subagentEnvelope)).json()).toEqual({ ok: true, available: false });
    expect((await internal("GET", path, envelope(bob, "bob"))).json()).toEqual({
      ok: true,
      available: true,
    });
    expect(await gitCredentialAvailable(t.base, bob, decodeURIComponent(url), userContext(actor))).toBe(true);
    expect(await uses()).toBe(0);
    expect(events("vault.secret.used")).toHaveLength(used);
    setVaultKey(randomBytes(32).toString("base64"));
    try {
      expect((await internal("GET", path, envelope(bob, "bob"))).json()).toEqual({
        ok: true,
        available: false,
      });
    } finally {
      setVaultKey(key);
    }
    const hosts = "/api/internal/git/connector-hosts";
    expect((await internal("GET", `${hosts}?user_id=${bob}`, null)).statusCode).toBe(401);
    const bobsHosts = (await internal("GET", `${hosts}?user_id=${alice}`, envelope(bob, "bob"))).json() as {
      scopes: { host: string }[];
    };
    expect(bobsHosts.scopes.map((s) => s.host)).toContain("10.0.0.43:3000");
    const aliceHosts = (
      await internal("GET", `${hosts}?user_id=${bob}`, envelope(alice, "alice"))
    ).json() as {
      scopes: { host: string }[];
    };
    expect(aliceHosts.scopes.map((s) => s.host)).not.toContain("10.0.0.43:3000");
    expect((await call(bob, "DELETE", `/api/git/connectors/${cid}`)).statusCode).toBe(200);
  });

  it("internal save: only the editor's clone writes (into the vault); another origin is refused", async () => {
    const env = envelope(alice, "alice");
    // The origin is mandatory; an account holding the whole host is not replaced, and a requested scope wins only when it covers the repo.
    const noOrigin = await internal("POST", "/api/internal/git/credential", env, {
      target: "https://agent.lan/o/r.git",
      token: "tok-agent",
      username: "a",
    });
    expect(noOrigin.statusCode).toBe(422);
    const refusal = await internal("POST", "/api/internal/git/credential", env, {
      target: "https://agent.lan/o/r.git",
      token: "tok-agent",
      username: "a",
      provider_type: "gitea",
      origine: "agent",
    });
    expect(refusal.json()).toEqual({
      ok: true,
      saved: false,
      connector_id: null,
      host: "",
      refus: "editor_only",
    });
    expect(await t.base.get("SELECT id FROM git_connectors WHERE host = 'agent.lan'")).toBeUndefined();
    const r = await internal("POST", "/api/internal/git/credential", env, {
      target: "https://Forge2.lan/o/r.git",
      token: " tok-ed ",
      username: "alice-git",
      provider_type: "gitea",
      origine: "editeur",
    });
    const d = r.json() as { saved: boolean; connector_id: number; host: string };
    expect(d).toMatchObject({ ok: true, saved: true, host: "forge2.lan" });
    const l = await row(d.connector_id);
    expect(l).toMatchObject({ label: "auto", username: "alice-git", token_enc: "", token_scheme: "vault" });
    expect(plaintext(await secret(l["secret_id"]))).toBe("tok-ed");
    const again = await internal("POST", "/api/internal/git/credential", env, {
      target: "https://forge2.lan/o/autre.git",
      token: "tok-ed-2",
      username: "alice-git",
      provider_type: "gitea",
      origine: "editeur",
    });
    const parent = await row((again.json() as { connector_id: number }).connector_id);
    expect(parent).toMatchObject({ host: "forge2.lan", path: "o", label: "auto" });
    expect(parent["id"]).not.toBe(d.connector_id);
    expect(plaintext(await secret(parent["secret_id"]))).toBe("tok-ed-2");
    expect(JSON.parse(String((await secret(parent["secret_id"]))?.["scope_json"]))).toEqual({
      host: "forge2.lan",
      path: "o",
    });
    expect(plaintext(await secret(l["secret_id"]))).toBe("tok-ed");
    const enter = async (target: string, token: string, scope?: string): Promise<number | null> =>
      (
        (
          await internal("POST", "/api/internal/git/credential", env, {
            target,
            token,
            username: "alice-git",
            provider_type: "gitea",
            origine: "editeur",
            ...(scope === undefined ? {} : { scope }),
          })
        ).json() as { connector_id: number | null }
      ).connector_id;
    expect(await enter("https://forge2.lan/o/tiers.git", "tok-ed-3")).toBe(parent["id"]);
    expect(plaintext(await secret(parent["secret_id"]))).toBe("tok-ed-3");
    expect(await enter("https://forge2.lan/o/tiers.git", "tok-hote", "")).toBe(d.connector_id);
    expect(plaintext(await secret(l["secret_id"]))).toBe("tok-hote");
    const repo = await row(Number(await enter("https://forge2.lan/o/tiers.git", "tok-depot", "O/Tiers.git")));
    expect(repo).toMatchObject({ path: "o/tiers" });
    expect(await enter("https://forge2.lan/o/tiers.git", "tok-ed-4", "ailleurs")).toBeNull();
    expect(plaintext(await secret(repo["secret_id"]))).toBe("tok-depot");
  });

  it("legacy .git-credentials.json (written by the agent): imported to verify (`unverified`, source sandbox-file), for an already registered host only; never returned before the user verifies it", async () => {
    await createConnector(
      t.base,
      admin,
      "gitlab",
      "gl.lan",
      { token: "adm" },
      { userId: admin, username: "root" },
    );
    const data = Buffer.from(
      JSON.stringify({
        gitlab: { token: "gl-tok", url: "https://gl.lan/x", user: "me" },
        gitea: { token: "z", url: "https://inconnu.lan" },
      }),
    ).toString("base64");
    const r = await internal("POST", "/api/internal/git/legacy-credentials", envelope(alice, "alice"), {
      data_b64: data,
    });
    expect(r.json()).toEqual({ ok: true, created: 1, refused: 1 });
    const l = await t.base.get<Record<string, unknown>>(
      "SELECT id, label, username, token_enc, secret_id FROM git_connectors WHERE owner_user_id = ? AND host = 'gl.lan'",
      [alice],
    );
    expect(l).toMatchObject({ label: "imported", username: "me", token_enc: "" });
    const s = await secret(l?.["secret_id"]);
    expect(s).toMatchObject({ kind: "git", state: "unverified" });
    expect(JSON.parse(String(s?.["meta_json"]))).toEqual({
      connector_id: Number(l?.["id"]),
      source: "sandbox-file",
    });
    expect(plaintext(s)).toBe("gl-tok");
    const ctx = userContext({ userId: alice, username: "alice" });
    expect(await resolveGitCredential(t.base, alice, "https://gl.lan/x/y.git", ctx)).toBeNull();
    expect(events("vault.secret.refused").at(-1)).toMatchObject({
      user_id: alice,
      details: { code: "secret_unverified", usage: "git" },
    });
    expect(await gitCredentialAvailable(t.base, alice, "https://gl.lan/x/y.git", ctx)).toBe(false);
    expect((await gitAccounts(alice)).find((c) => c["id"] === l?.["id"])).toMatchObject({ has_token: false });
    const read = await internal(
      "GET",
      `/api/internal/git/credential?remote_url=${encodeURIComponent("https://gl.lan/x/y.git")}`,
      envelope(alice, "alice"),
    );
    expect(read.json()).toEqual({ ok: true, credential: null });
    expect((await call(alice, "POST", `/api/secrets/${Number(l?.["secret_id"])}/verify`)).statusCode).toBe(
      200,
    );
    expect((await resolveGitCredential(t.base, alice, "https://gl.lan/x/y.git", ctx))?.token).toBe("gl-tok");
    // A token entered by the human on a still-unverified secret makes it usable and forgets its provenance.
    const planted = await createConnector(
      t.base,
      alice,
      "gitea",
      "plante.lan",
      { token: "PLANTE", source: "sandbox-file" },
      { userId: alice, username: "alice" },
    );
    const sp = (await row(planted))["secret_id"];
    expect(await secret(sp)).toMatchObject({ state: "unverified" });
    expect(
      (await call(alice, "PUT", `/api/git/connectors/${planted}`, { token: "tok-humain" })).statusCode,
    ).toBe(200);
    expect(await secret(sp)).toMatchObject({ state: "active" });
    expect(JSON.parse(String((await secret(sp))?.["meta_json"]))).toEqual({ connector_id: planted });
    expect(plaintext(await secret(sp))).toBe("tok-humain");
    expect((await getConnector(t.base, alice, planted))?.secret_id).toBe(Number(sp));
  });

  it("deleting the account: its git accounts and their secrets go (cascade and deleteUserFull)", async () => {
    const zoe = await createUser(t.base, "zoe", "mdp-zoe");
    const yann = await createUser(t.base, "yann", "mdp-yann");
    for (const [uid, name] of [
      [zoe, "zoe"],
      [yann, "yann"],
    ] as const)
      await createConnector(
        t.base,
        uid,
        "gitea",
        `${name}.lan`,
        { token: `tok-${name}` },
        { userId: uid, username: name },
      );
    const remaining = async (uid: number): Promise<unknown> =>
      t.base.get(
        "SELECT (SELECT COUNT(*) FROM vault_secrets WHERE user_id = ?) AS s, (SELECT COUNT(*) FROM git_connectors WHERE owner_user_id = ?) AS c",
        [uid, uid],
      );
    expect(await remaining(zoe)).toEqual({ s: 1, c: 1 });
    await t.base.run("DELETE FROM users WHERE id = ?", [zoe]);
    expect(await remaining(zoe)).toEqual({ s: 0, c: 0 });
    expect(await deleteUserFull(t.base, yann)).toBe(true);
    expect(await remaining(yann)).toEqual({ s: 0, c: 0 });
    expect(
      Number(
        (await t.base.get<{ n: number }>("SELECT COUNT(*) AS n FROM vault_secrets WHERE user_id = ?", [bob]))
          ?.n,
      ),
    ).toBeGreaterThan(0);
  });
});
