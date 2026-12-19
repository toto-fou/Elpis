// SPDX-License-Identifier: MIT
/** apps/core/test/git/account-scopes.test.ts — path scope of the git accounts (SQLite, PostgreSQL if ELPIS_TEST_PG): paths read, most specific account, vault that refuses out of scope, uniqueness, widening only with the token, repos bounded to the scope, accounts without scope, migration 0030. */
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUser, creerGardes, dependancesParDefaut, installerAuth } from "@elpis/auth";
import { HttpError } from "@elpis/common";
import { pathCovers, typedPath } from "@elpis/common/repo-url";
import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configurerCoffre, configureAudit, oublierConfigurationAudit } from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MIGRATIONS_DU_CORE } from "../../src/base";
import { createGitFamily } from "../../src/git/routes";
import {
  userContext,
  createConnector,
  gitCredentialAvailable,
  resolveGitCredential,
} from "../../src/git/connectors";
import { setForbiddenAddresses } from "../../src/git/guard";
import { saveGitCredential } from "../../src/git/resolver";
import { elargit, normaliserPortee } from "../../src/secrets/portee";
import { portsMigrationsDuCore } from "../../src/secrets/reprise";
import { COLONNES_SECRET, dechiffrerLigne, modifierSecret } from "../../src/secrets/stockage";
import type { LigneSecret } from "../../src/secrets/stockage";
import { appTest } from "../aides";

const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
const V = JSON.parse(readFileSync(new URL("../vecteurs/portee-git.json", import.meta.url), "utf-8")) as {
  chemins: [string, string | null][];
  couverture: [string, string | null, boolean][];
};

describe("paths and scopes (pure rules)", () => {
  it("path of a scope: simple segments, case kept, edge slashes and a `.git` removed; empty = the whole host; unreadable = null (vectors shared with the interface)", () => {
    for (const [raw, expected] of V.chemins) expect(typedPath(raw), JSON.stringify(raw)).toBe(expected);
    expect(typedPath("x".repeat(201))).toBeNull();
  });

  it("coverage: the whole host, the path itself or a parent on a segment boundary, case included; an unreadable repo is covered only by the whole host", () => {
    for (const [scope, path, expected] of V.couverture)
      expect(pathCovers(scope, path), JSON.stringify([scope, path])).toBe(expected);
  });

  it("vault scope: optional `path`, formatted, absent for the whole host; unknown key or unreadable path refused; narrowing does not widen", () => {
    expect(normaliserPortee("git", { host: "GitHub.com" })).toEqual({ host: "github.com" });
    expect(normaliserPortee("git", { host: "github.com", path: "" })).toEqual({ host: "github.com" });
    expect(normaliserPortee("git", { host: "github.com", path: "/acme/api.git" })).toEqual({
      host: "github.com",
      path: "acme/api",
    });
    for (const raw of [
      { host: "github.com", path: "a b" },
      { host: "github.com", path: 3 },
      { host: "github.com", autre: "x" },
      { path: "acme" },
    ])
      expect(() => normaliserPortee("git", raw), JSON.stringify(raw)).toThrow(/Invalid scope/u);
    const h = { host: "github.com" };
    const org = { host: "github.com", path: "acme" };
    const repo = { host: "github.com", path: "acme/api" };
    expect(elargit("git", h, org)).toBe(false);
    expect(elargit("git", org, repo)).toBe(false);
    expect(elargit("git", repo, repo)).toBe(false);
    expect(elargit("git", repo, org)).toBe(true);
    expect(elargit("git", org, h)).toBe(true);
    expect(elargit("git", org, { host: "github.com", path: "autre" })).toBe(true);
    expect(elargit("git", org, { host: "github.com", path: "Acme" })).toBe(true);
    expect(elargit("git", org, { host: "gitlab.com", path: "acme" })).toBe(true);
  });
});

describe.each(ENGINES)("git accounts scoped by path (%s)", (engine) => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  let srv: Server;
  let host = "";
  let folder = "";
  let logDir = "";
  let bob = 0;
  let alice = 0;
  let restore: () => void = () => undefined;

  const events = (action: string): Record<string, unknown>[] =>
    readdirSync(logDir)
      .filter((n) => n.endsWith(".jsonl"))
      .flatMap((n) => readFileSync(join(logDir, n), "utf8").split("\n"))
      .filter((l) => l.startsWith("{"))
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((l) => l["action"] === action);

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

  const create = async (uid: number, body: Record<string, unknown>): Promise<number> => {
    const r = await call(uid, "POST", "/api/git/connectors", { provider_type: "gitea", ...body });
    expect(r.statusCode, r.body).toBe(200);
    return (r.json() as { id: number }).id;
  };

  const row = async (cid: number): Promise<Record<string, unknown>> =>
    (await t.base.get<Record<string, unknown>>(
      "SELECT id, host, path, label, secret_id FROM git_connectors WHERE id = ?",
      [cid],
    )) as Record<string, unknown>;

  const secretOf = async (cid: number): Promise<Record<string, unknown>> =>
    (await t.base.get<Record<string, unknown>>(`SELECT ${COLONNES_SECRET} FROM vault_secrets WHERE id = ?`, [
      Number((await row(cid))["secret_id"]),
    ])) as Record<string, unknown>;

  const scope = async (cid: number): Promise<unknown> =>
    JSON.parse(String((await secretOf(cid))["scope_json"]));

  const plaintext = async (cid: number): Promise<string> =>
    dechiffrerLigne((await secretOf(cid)) as unknown as LigneSecret);

  const token = async (uid: number, url: string): Promise<string | null> =>
    (await resolveGitCredential(t.base, uid, url, userContext({ userId: uid, username: "x" })))?.token ??
    null;

  const accounts = async (uid: number): Promise<Record<string, unknown>[]> =>
    ((await call(uid, "GET", "/api/git/connectors")).json() as { connectors: Record<string, unknown>[] })
      .connectors;

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "elpis-portee-git-"));
    logDir = join(folder, "journal");
    mkdirSync(logDir);
    configurerCoffre({
      cleEnv: randomBytes(32).toString("base64"),
      systeme: join(folder, "absente.key"),
      repli: join(folder, ".vault.key"),
    });
    configureAudit({ service: "main", auditDir: logDir, hmacKeyPath: "/nonexistent" });
    restore = surchargerConfig({ DB_PATH: join(folder, "user_db", "app.db") });
    t = ouvrirBaseDeTest(engine);
    await initialiserBase(t.base);
    bob = await createUser(t.base, "bob", "mdp-bob");
    alice = await createUser(t.base, "alice", "mdp-alice");
    setForbiddenAddresses(() => false);
    srv = createServer((req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      const repo = (name: string): Record<string, unknown> => ({
        full_name: name,
        clone_url: `http://${host}/${name}.git`,
      });
      res.end(
        JSON.stringify(
          req.url?.includes("/repos")
            ? [repo("Acme/API"), repo("acme/web"), repo("acme-corp/x"), repo("autre/y")]
            : { login: "bob" },
        ),
      );
    });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", () => ok()));
    host = `127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const auth = { ...dependancesParDefaut(t.base, () => "svc") };
    app = await appTest({
      familles: [createGitFamily({ base: t.base, audit: () => undefined })],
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
    oublierConfigurationAudit();
    await app.close();
    await new Promise((ok) => srv.close(ok));
    await t.fermer();
    rmSync(folder, { recursive: true, force: true });
  });

  it("three accounts on one host: each repo gets the token of the most specific account; the scope is in the secret; the list is sorted by scope", async () => {
    const wholeHost = await create(bob, { host: "forge.lan", token: "tok-hote", label: "perso" });
    const org = await create(bob, { host: "forge.lan", path: "Acme", token: "tok-org", label: "robot" });
    const repo = await create(bob, { host: "forge.lan", path: "/acme/api.git", token: "tok-depot" });
    expect([await scope(wholeHost), await scope(org), await scope(repo)]).toEqual([
      { host: "forge.lan" },
      { host: "forge.lan", path: "acme" },
      { host: "forge.lan", path: "acme/api" },
    ]);
    expect((await secretOf(org))["name"]).toBe("git-forge.lan-acme-robot");
    expect(await token(bob, "https://forge.lan/Acme/API.git")).toBe("tok-depot");
    expect(await token(bob, "https://forge.lan/acme/web.git")).toBe("tok-org");
    expect(await token(bob, "https://forge.lan/acme-corp/x.git")).toBe("tok-hote");
    expect(await token(bob, "https://forge.lan/autre/y")).toBe("tok-hote");
    expect(events("vault.secret.used").at(-1)).toMatchObject({
      details: { usage: "git", target: "forge.lan/autre/y" },
    });
    // An unreadable repo on a host split into scopes gets no token, not even the whole-host one.
    const usedBefore = events("vault.secret.used").length;
    for (const url of [
      "https://forge.lan/acme/api?x=1",
      "https://forge.lan/x@forge.lan/acme/api",
      "https://forge.lan/acme/api.git.git",
      "https://forge.lan/acme/%61pi",
    ])
      expect(await token(bob, url), url).toBeNull();
    expect(events("vault.secret.used").length).toBe(usedBefore);
    expect(await token(alice, "https://forge.lan/acme/api.git")).toBeNull();
    expect(
      (await accounts(bob)).filter((c) => c["host"] === "forge.lan").map((c) => [c["path"], c["has_token"]]),
    ).toEqual([
      ["", true],
      ["acme", true],
      ["acme/api", true],
    ]);
  });

  it("no account for the whole host: a repo outside the paths has no credential, not even through a disguised URL", async () => {
    await create(bob, { host: "seul.lan", path: "acme", token: "tok-acme" });
    const ctx = userContext({ userId: bob, username: "bob" });
    expect(await token(bob, "https://seul.lan/acme/api.git")).toBe("tok-acme");
    expect(await gitCredentialAvailable(t.base, bob, "https://seul.lan/acme/api.git", ctx)).toBe(true);
    expect(await token(bob, "https://seul.lan/ACME/API.git")).toBe("tok-acme");
    for (const url of [
      "https://seul.lan/autre/depot.git",
      "https://seul.lan/acme-corp/depot.git",
      "https://seul.lan/acme/..%2f..%2fautre/depot.git",
      "https://seul.lan/acme/api?x=1",
      "https://seul.lan/acme%2fapi/x",
      "https://seul.lan/x@seul.lan/acme/api",
      "https://seul.lan/autre@seul.lan/acme/api.git",
      "https://seul.lan/acme/api.git.git",
      "https://seul.lan/acme/api.GIT",
      "https://seul.lan//acme/api",
    ]) {
      expect(await token(bob, url), url).toBeNull();
      expect(await gitCredentialAvailable(t.base, bob, url, ctx), url).toBe(false);
    }
    // A generic service keeps the path case as entered, and the case counts.
    const generic = await create(bob, {
      provider_type: "generic",
      host: "casse.lan",
      path: "Equipe/Depot",
      token: "tok-casse",
    });
    expect(await row(generic)).toMatchObject({ path: "Equipe/Depot" });
    expect(await token(bob, "https://casse.lan/Equipe/Depot.git")).toBe("tok-casse");
    expect(await token(bob, "https://casse.lan/equipe/depot.git")).toBeNull();
  });

  it("account scope widened outside the vault: the vault refuses (logged), no token leaves", async () => {
    const cid = await create(bob, { host: "coffre.lan", path: "acme", token: "tok-borne" });
    await t.base.run("UPDATE git_connectors SET path = '' WHERE id = ?", [cid]);
    const refusedBefore = events("vault.secret.refused").length;
    expect(await token(bob, "https://coffre.lan/autre/depot.git")).toBeNull();
    expect(events("vault.secret.refused").slice(refusedBefore)).toMatchObject([
      { details: { code: "secret_scope_mismatch", usage: "git", target: "coffre.lan/autre/depot" } },
    ]);
    expect((await accounts(bob)).find((c) => c["id"] === cid)).toMatchObject({ has_token: false });
  });

  it("uniqueness by scope: same host and same path refused (409), free label; another Elpis account keeps its own", async () => {
    const a = await create(bob, { host: "uni.lan", token: "t1", label: "a" });
    const r = await call(bob, "POST", "/api/git/connectors", {
      provider_type: "gitea",
      host: "UNI.lan",
      token: "t2",
      label: "b",
    });
    expect([r.statusCode, r.json()]).toEqual([
      409,
      { detail: "Another account already applies to all of uni.lan." },
    ]);
    const org = await create(bob, { host: "uni.lan", path: "acme", token: "t3", label: "a" });
    const double = await call(bob, "POST", "/api/git/connectors", {
      provider_type: "gitea",
      host: "uni.lan",
      path: "ACME/",
      token: "t4",
    });
    expect([double.statusCode, double.json()]).toEqual([
      409,
      { detail: "Another account already applies to uni.lan/acme." },
    ]);
    expect((await call(bob, "PUT", `/api/git/connectors/${org}`, { path: "" })).statusCode).toBe(409);
    expect(await row(org)).toMatchObject({ path: "acme" });
    expect(await plaintext(a)).toBe("t1");
    await create(alice, { host: "uni.lan", token: "t5" });
    const bad = await call(bob, "POST", "/api/git/connectors", {
      provider_type: "gitea",
      host: "uni.lan",
      path: "a b",
      token: "t6",
    });
    expect(bad.statusCode).toBe(400);
    expect(String((bad.json() as { detail: string }).detail)).toContain("Invalid scope");
  });

  it("update: narrowing the scope keeps the token; widening or moving it requires entering it again (nothing changes otherwise)", async () => {
    const cid = await create(bob, { host: "modif.lan", path: "acme", token: "tok-m" });
    const version = async (): Promise<number> => Number((await secretOf(cid))["version"]);
    expect((await call(bob, "PUT", `/api/git/connectors/${cid}`, { path: "acme/api" })).statusCode).toBe(200);
    expect(await scope(cid)).toEqual({ host: "modif.lan", path: "acme/api" });
    expect([await plaintext(cid), await version()]).toEqual(["tok-m", 1]);
    expect(await token(bob, "https://modif.lan/acme/api.git")).toBe("tok-m");
    expect(await token(bob, "https://modif.lan/acme/web.git")).toBeNull();
    for (const path of ["acme", "", "autre"]) {
      const r = await call(bob, "PUT", `/api/git/connectors/${cid}`, { path: path });
      expect([r.statusCode, r.json()], path).toEqual([
        400,
        { detail: "Enter the token again: it was given for another server, or for a narrower scope." },
      ]);
      expect(await row(cid), path).toMatchObject({ path: "acme/api" });
      expect(await scope(cid), path).toEqual({ host: "modif.lan", path: "acme/api" });
    }
    expect(
      (await call(bob, "PUT", `/api/git/connectors/${cid}`, { path: "", token: "tok-m2" })).statusCode,
    ).toBe(200);
    expect(await scope(cid)).toEqual({ host: "modif.lan" });
    expect([await plaintext(cid), await version()]).toEqual(["tok-m2", 2]);
    expect(await token(bob, "https://modif.lan/acme/web.git")).toBe("tok-m2");
    expect((await call(bob, "PUT", `/api/git/connectors/${cid}`, { path: "a b" })).statusCode).toBe(400);
  });

  it("repos of an account: bounded to its scope (clone address, case ignored); URL parsing returns the repo path", async () => {
    const wholeHost = await create(bob, { host: host, token: "tok-l" });
    const org = await create(bob, { host: host, path: "acme", token: "tok-l2" });
    const names = async (cid: number): Promise<unknown[]> =>
      (
        (await call(bob, "GET", `/api/git/connectors/${cid}/repos`)).json() as {
          repos: { full_name: string }[];
        }
      ).repos.map((d) => d.full_name);
    expect(await names(wholeHost)).toEqual(["Acme/API", "acme/web", "acme-corp/x", "autre/y"]);
    expect(await names(org)).toEqual(["Acme/API", "acme/web"]);
    expect(
      (await call(bob, "POST", `/api/git/connectors/${org}/test`)).json() as Record<string, unknown>,
    ).toMatchObject({ ok: true, login: "bob" });
  });

  it("version upgrade of a database predating the scope: column added, then 0030 by main; per account and per host, the last used account keeps the whole host, the others stay without scope; the label index goes; an account without scope gets one without re-entering the token", async () => {
    const actor = { userId: bob, username: "bob" };
    const ids: number[] = [];
    const names = ["vieux", "recent", "jamais"];
    for (const [i, label] of names.entries())
      ids.push(
        await createConnector(
          t.base,
          bob,
          "gitea",
          "double.lan",
          { token: `tok-${label}`, label, path: `tmp${i}` },
          actor,
        ),
      );
    const sole = await createConnector(t.base, alice, "gitea", "double.lan", { token: "tok-al" }, actor);
    const [old, recent, unused] = ids as [number, number, number];
    // Pre-scope database: a process without the implementation leaves 0030 to main, label uniqueness goes, and a scopeless account serves no repo until given a path.
    for (const [i, cid] of ids.entries())
      await modifierSecret(
        t.base,
        bob,
        Number((await secretOf(cid))["id"]),
        { scope: { host: "double.lan" }, value: `tok-${names[i]}` },
        actor,
      );
    await t.base.run("DELETE FROM git_connectors WHERE host <> 'double.lan'");
    await t.base.run("UPDATE git_connectors SET last_used = 100 WHERE id = ?", [old]);
    await t.base.run("UPDATE git_connectors SET last_used = 200 WHERE id = ?", [recent]);
    await t.base.run("DROP INDEX idx_gitconn_owner_host_path");
    await t.base.run("ALTER TABLE git_connectors DROP COLUMN path");
    await t.base.run(
      "CREATE UNIQUE INDEX idx_gitconn_owner_host_label ON git_connectors (owner_user_id, host, label)",
    );
    await t.base.run("DELETE FROM schema_migrations WHERE name = '0030_git_account_scope'");
    const withoutImpl = await initialiserBase(t.base);
    expect(withoutImpl.echec).toBeNull();
    expect(withoutImpl.colonnesAjoutees).toContain("git_connectors.path");
    expect(withoutImpl.differees.map((d) => d.name)).toEqual(["0030_git_account_scope"]);
    expect(await token(bob, "https://double.lan/acme/api.git")).toBeNull();
    const r = await initialiserBase(t.base, {
      migrations: MIGRATIONS_DU_CORE,
      ports: portsMigrationsDuCore(),
    });
    expect(r.echec).toBeNull();
    expect(r.appliquees).toEqual(["0030_git_account_scope"]);
    expect(r.avertissements.join("\n")).toContain("2 compte(s) git en double sur leur hôte");
    expect((await row(recent))["path"]).toBe("");
    expect((await row(old))["path"]).toBeNull();
    expect((await row(unused))["path"]).toBeNull();
    expect((await row(sole))["path"]).toBe("");
    const same = await create(bob, { host: "double.lan", path: "x", token: "t", label: "recent" });
    expect(await row(same)).toMatchObject({ path: "x", label: "recent" });
    const replayed = await initialiserBase(t.base, {
      migrations: MIGRATIONS_DU_CORE,
      ports: portsMigrationsDuCore(),
    });
    expect([replayed.appliquees, replayed.colonnesAjoutees]).toEqual([[], []]);
    expect(await scope(old)).toEqual({ host: "double.lan" });
    expect((await accounts(bob)).find((c) => c["id"] === old)).toMatchObject({
      path: null,
      has_token: true,
    });
    expect(await token(bob, "https://double.lan/acme/api.git")).toBe("tok-recent");
    expect((await call(bob, "PUT", `/api/git/connectors/${old}`, { label: "v" })).statusCode).toBe(200);
    expect((await call(bob, "PUT", `/api/git/connectors/${old}`, { path: null })).statusCode).toBe(404);
    expect((await row(old))["path"]).toBeNull();
    expect((await call(bob, "PUT", `/api/git/connectors/${old}`, { path: "acme" })).statusCode).toBe(200);
    expect(await scope(old)).toEqual({ host: "double.lan", path: "acme" });
    expect(await token(bob, "https://double.lan/acme/api.git")).toBe("tok-vieux");
    expect(await token(bob, "https://double.lan/autre/x.git")).toBe("tok-recent");
    expect((await call(bob, "PUT", `/api/git/connectors/${unused}`, { path: "" })).statusCode).toBe(409);
  });

  it("credentials entered at clone: never taken over by an account imported from the sandbox, to verify (its type and API come from the agent); a requested scope replaces nothing but its own account", async () => {
    const actor = { userId: bob, username: "bob" };
    const imported = await createConnector(
      t.base,
      bob,
      "bitbucket-cloud",
      "import.lan",
      { token: "tok-agent", label: "imported", source: "sandbox-file" },
      actor,
    );
    expect((await secretOf(imported))["state"]).toBe("unverified");
    expect((await accounts(bob)).find((c) => c["id"] === imported)).toMatchObject({
      has_token: false,
      to_verify: true,
    });
    for (const scope of [undefined, "", "acme"])
      expect(
        await saveGitCredential(t.base, bob, "https://import.lan/acme/api.git", "bob", "tok-humain", actor, {
          scope: scope ?? null,
        }),
        String(scope),
      ).toSatisfy((id: number | null) => id === null || id !== imported);
    expect((await secretOf(imported))["state"]).toBe("unverified");
    expect(await plaintext(imported)).toBe("tok-agent");
    expect(await row(imported)).toMatchObject({ path: "" });
    expect(
      (
        await t.base.get<{ provider_type: string }>("SELECT provider_type FROM git_connectors WHERE id = ?", [
          imported,
        ])
      )?.provider_type,
    ).toBe("bitbucket-cloud");
  });

  it("uniqueness across types: a generic account and a forge account never cover exactly the same place, case ignored", async () => {
    await create(bob, { provider_type: "generic", host: "mixte.lan", path: "Acme", token: "t1" });
    const r = await call(bob, "POST", "/api/git/connectors", {
      provider_type: "gitea",
      host: "mixte.lan",
      path: "acme",
      token: "t2",
    });
    expect(r.statusCode).toBe(409);
    // Generic accounts tell two places apart by case; changing the type of one would make it cover the other's place, so it is refused.
    await create(bob, { provider_type: "generic", host: "casses.lan", path: "Acme", token: "g1" });
    await create(bob, { provider_type: "generic", host: "casses.lan", path: "acme", token: "g2" });
    expect(
      (
        await call(bob, "POST", "/api/git/connectors", {
          provider_type: "generic",
          host: "casses.lan",
          path: "Acme",
          token: "g3",
        })
      ).statusCode,
    ).toBe(409);
    expect(await token(bob, "https://casses.lan/Acme/x.git")).toBe("g1");
    expect(await token(bob, "https://casses.lan/acme/x.git")).toBe("g2");
    const lowercase = (await accounts(bob)).find((c) => c["host"] === "casses.lan" && c["path"] === "acme");
    const changed = await call(bob, "PUT", `/api/git/connectors/${String(lowercase?.["id"])}`, {
      provider_type: "gitea",
      token: "g2",
    });
    expect(changed.statusCode).toBe(409);
    expect(await token(bob, "https://casses.lan/acme/x.git")).toBe("g2");
    const other = await create(bob, {
      provider_type: "gitea",
      host: "mixte.lan",
      path: "autre",
      token: "t3",
    });
    expect(
      (await call(bob, "PUT", `/api/git/connectors/${other}`, { path: "ACME", token: "t4" })).statusCode,
    ).toBe(409);
  });

  it("entered scope: never truncated (an input that is too long is refused, not shortened into a wider scope)", async () => {
    const tooLong = `acme/${"a".repeat(200)}`;
    const r = await call(bob, "POST", "/api/git/connectors", {
      provider_type: "gitea",
      host: "long.lan",
      path: tooLong,
      token: "t",
    });
    expect(r.statusCode).toBe(400);
    expect(await t.base.get("SELECT id FROM git_connectors WHERE host = 'long.lan'")).toBeUndefined();
  });
});
