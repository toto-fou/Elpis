// SPDX-License-Identifier: MIT
/** apps/core/test/git/git-rule.test.ts — Git rule of the network profile on the core side (SQLite, PostgreSQL if ELPIS_TEST_PG): Git account scopes, an account's rule, hosts of its accounts (internal route), PRs and sandbox import bounded by the rule, Git accounts and repos listed bounded to the chosen servers. */
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUser, creerGardes, dependancesParDefaut, installerAuth } from "@elpis/auth";
import { HttpError } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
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

import { createGitFamily } from "../../src/git/routes";
import { creerFamilleInterneToolhost } from "../../src/relay/http-routes";
import { createConnector, listConnectorScopes } from "../../src/git/connectors";
import { setForbiddenAddresses } from "../../src/git/guard";
import { accountGitRule, serverAllowed, profileServers } from "../../src/git/rule";
import { appTest, journalMuet } from "../aides";

const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
const SVC = "svc-regle-git";
const actor = { userId: null, username: null };

describe.each(ENGINES)("Git rule of the network profile (%s)", (engine) => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  let srv: Server;
  let serverHost = "";
  let folder = "";
  let restore: () => void = () => undefined;
  let bob = 0;
  let alice = 0;
  let carol = 0;

  const profiles = (list: Record<string, unknown>[]): void => {
    writeFileSync(join(folder, "config.json"), JSON.stringify({ executors: { network_profiles: list } }));
    invalidateConfigCache();
  };
  const choose = async (uid: number, profile: string): Promise<void> => {
    await t.base.run("UPDATE users SET settings_json=? WHERE id=?", [
      JSON.stringify({ network_profile_id: profile }),
      uid,
    ]);
  };
  const ruleOf = (id: string, git_access: string, git_servers: string[] = []): Record<string, unknown> => ({
    id,
    name: id,
    mode: "bridge",
    git_access,
    git_servers,
  });

  const call = (uid: number, method: "GET" | "POST" | "PUT" | "DELETE", url: string, body?: unknown) =>
    app.inject({
      method: method,
      url,
      headers: {
        "x-uid": String(uid),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });
  const internal = (method: "GET" | "POST", url: string, uid: number, name: string, body?: unknown) =>
    app.inject({
      method: method,
      url,
      headers: {
        authorization: `Bearer ${SVC}`,
        [IDENTITY_HEADER]: sign(creerIdentite({ user_id: uid, username: name }), SVC),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });
  const create = (
    uid: number,
    type: string,
    host: string,
    fields: { token?: string; path?: string; source?: "sandbox-file" } = {},
  ) => createConnector(t.base, uid, type, host, { token: "tok", ...fields }, actor);

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "elpis-regle-git-"));
    mkdirSync(join(folder, "journal"));
    configurerCoffre({
      cleEnv: randomBytes(32).toString("base64"),
      systeme: join(folder, "absente.key"),
      repli: join(folder, ".vault.key"),
    });
    configureAudit({ service: "main", auditDir: join(folder, "journal"), hmacKeyPath: "/nonexistent" });
    restore = surchargerConfig({
      LOCAL_MCP_TOKEN: SVC,
      DB_PATH: join(folder, "user_db", "app.db"),
      CONFIG_JSON_PATH: join(folder, "config.json"),
      SANDBOX_DIR: join(folder, "sandboxes"),
      MEMORY_DIR: join(folder, "sandboxes"),
      USER_SKILLS_DIR: join(folder, "user_skills"),
      SKINS_DIR: join(folder, "skins"),
    });
    t = ouvrirBaseDeTest(engine);
    await initialiserBase(t.base);
    bob = await createUser(t.base, "bob", "mdp-bob");
    alice = await createUser(t.base, "alice", "mdp-alice");
    carol = await createUser(t.base, "carol", "mdp-carol");
    setForbiddenAddresses(() => false);
    srv = createServer((req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      const repo = (name: string): Record<string, unknown> => ({
        full_name: name,
        clone_url: `http://${serverHost}/${name}.git`,
      });
      res.end(
        JSON.stringify(
          req.url?.includes("/user/repos")
            ? [repo("Acme/API"), repo("acme/web"), repo("autre/y")]
            : { login: "bob" },
        ),
      );
    });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", () => ok()));
    serverHost = `127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const auth = { ...dependancesParDefaut(t.base, () => SVC) };
    app = await appTest({
      familles: [
        createGitFamily({ base: t.base, audit: () => undefined }),
        creerFamilleInterneToolhost({ auth, journal: journalMuet }),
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
    oublierConfigurationAudit();
    await app.close();
    await new Promise((ok) => srv.close(ok));
    await t.fermer();
    rmSync(folder, { recursive: true, force: true });
  });

  it("Git account scopes: host, path, exact case for a generic service; token to verify excluded", async () => {
    await create(bob, "gitea", "forge.lan");
    await create(bob, "gitea", "forge.lan", { path: "Team" });
    await create(bob, "generic", "gen.lan", { path: "Acme/Api" });
    await create(bob, "generic", "gen2.lan");
    await create(bob, "gitea", "importe.lan", { source: "sandbox-file" });
    await create(alice, "gitea", "autre-compte.lan");
    const sorted = (l: { host: string; path: string; exact: boolean }[]): unknown[] =>
      [...l].sort((a, b) => `${a.host}/${a.path}`.localeCompare(`${b.host}/${b.path}`));
    expect(sorted(await listConnectorScopes(t.base, bob))).toEqual([
      { host: "forge.lan", path: "", exact: false },
      { host: "forge.lan", path: "team", exact: false },
      { host: "gen.lan", path: "Acme/Api", exact: true },
      { host: "gen2.lan", path: "", exact: true },
    ]);
    expect(await listConnectorScopes(t.base, alice)).toEqual([
      { host: "autre-compte.lan", path: "", exact: false },
    ]);
    expect(await listConnectorScopes(t.base, carol)).toEqual([]);
  });

  it("account path missing: that of its secret, or the whole host; two accounts of the same scope count as one", async () => {
    const a = await create(carol, "gitea", "nul.lan", { path: "equipe" });
    const b = await create(carol, "gitea", "nul2.lan", { path: "x" });
    const c = await create(carol, "gitea", "nul2.lan", { path: "y" });
    await t.base.run("UPDATE git_connectors SET path = NULL WHERE id IN (?, ?, ?)", [a, b, c]);
    await t.base.run(
      "UPDATE vault_secrets SET scope_json = ? WHERE id = (SELECT secret_id FROM git_connectors WHERE id = ?)",
      [JSON.stringify({ host: "nul2.lan" }), b],
    );
    await t.base.run(
      "UPDATE vault_secrets SET scope_json = ? WHERE id = (SELECT secret_id FROM git_connectors WHERE id = ?)",
      [JSON.stringify({ host: "nul2.lan" }), c],
    );
    const r = await listConnectorScopes(t.base, carol);
    expect(r.filter((p) => p.host === "nul.lan")).toEqual([
      { host: "nul.lan", path: "equipe", exact: false },
    ]);
    expect(r.filter((p) => p.host === "nul2.lan")).toEqual([{ host: "nul2.lan", path: "", exact: false }]);
  });

  it("account without a token: its scope counts, with the account's path or the whole host", async () => {
    const d = await createUser(t.base, "dave", "mdp-dave");
    await createConnector(t.base, d, "gitea", "sansjeton.lan", { token: "", path: "org" }, actor);
    await createConnector(t.base, d, "gitea", "sansjeton2.lan", { token: "" }, actor);
    expect((await listConnectorScopes(t.base, d)).sort((x, y) => x.host.localeCompare(y.host))).toEqual([
      { host: "sansjeton.lan", path: "org", exact: false },
      { host: "sansjeton2.lan", path: "", exact: false },
    ]);
  });

  it("account rule: read from the chosen profile; unknown or missing profile: fallback 'isolated', all repos", async () => {
    profiles([
      { id: "isolated", name: "I", mode: "none" },
      ruleOf("serveurs", "servers", ["forge.lan", "github.com/Acme"]),
      ruleOf("comptes", "accounts"),
      ruleOf("libre", "all"),
    ]);
    await choose(alice, "serveurs");
    expect(await accountGitRule(t.base, alice)).toEqual({
      access: "servers",
      scopes: [
        { host: "forge.lan", path: "", exact: true },
        { host: "github.com", path: "Acme", exact: false },
      ],
    });
    expect(await profileServers(t.base, alice)).toEqual([
      { host: "forge.lan", path: "", exact: true },
      { host: "github.com", path: "Acme", exact: false },
    ]);
    await choose(alice, "comptes");
    expect(await accountGitRule(t.base, alice)).toEqual({
      access: "accounts",
      scopes: [{ host: "autre-compte.lan", path: "", exact: false }],
    });
    expect(await profileServers(t.base, alice)).toBeNull();
    for (const profile of ["libre", "inexistant"]) {
      await choose(alice, profile);
      expect(await accountGitRule(t.base, alice), profile).toEqual({ access: "all" });
      expect(await profileServers(t.base, alice), profile).toBeNull();
    }
  });

  it("allowed server: always without a server rule; otherwise only the listed hosts, case ignored", async () => {
    profiles([
      { id: "isolated", name: "I", mode: "none" },
      ruleOf("serveurs", "servers", ["forge.lan", "github.com/acme"]),
      ruleOf("comptes", "accounts"),
    ]);
    await choose(bob, "serveurs");
    for (const [h, expected] of [
      ["forge.lan", true],
      ["FORGE.lan", true],
      ["github.com", true],
      ["autre.lan", false],
      ["sous.forge.lan", false],
      ["forge.lan:3000", false],
      ["forge.lan:443", true],
      ["forge.lan:80", true],
    ] as const)
      expect(await serverAllowed(t.base, bob, h), h).toBe(expected);
    await choose(bob, "comptes");
    expect(await serverAllowed(t.base, bob, "n'importe.quoi")).toBe(true);
    await choose(bob, "inexistant");
    expect(await serverAllowed(t.base, bob, "n'importe.quoi")).toBe(true);
  });

  it("internal hosts route: hosts and scopes of the signed account's accounts", async () => {
    const r = await internal("GET", "/api/internal/git/connector-hosts", bob, "bob");
    expect(r.statusCode).toBe(200);
    const d = r.json() as { ok: boolean; scopes: Record<string, unknown>[] };
    expect(d.ok).toBe(true);
    expect(d.scopes).toEqual(
      expect.arrayContaining([
        { host: "gen.lan", path: "Acme/Api", exact: true },
        { host: "forge.lan", path: "team", exact: false },
      ]),
    );
    expect(d.scopes.some((s) => s["host"] === "importe.lan")).toBe(false);
    const anonymous = await app.inject({
      method: "GET",
      url: "/api/internal/git/connector-hosts",
      headers: { authorization: `Bearer ${SVC}` },
    });
    expect(anonymous.statusCode).toBe(401);
  });

  describe("pull requests", () => {
    const request = (url: string) => ({
      remote_url: url,
      head: "agent/x",
      base: "main",
      title: "T",
      body: "",
      draft: true,
    });
    const pr = async (
      uid: number,
      name: string,
      url: string,
    ): Promise<{ outcome?: string; message?: string; hint?: string }> =>
      (
        (await internal("POST", "/api/internal/git/pr", uid, name, request(url))).json() as {
          result: Record<string, string>;
        }
      ).result;

    it("outside the profile rule: refusal without touching the Git account", async () => {
      profiles([
        { id: "isolated", name: "I", mode: "none" },
        ruleOf("serveurs", "servers", ["permis.lan/acme"]),
        ruleOf("comptes", "accounts"),
      ]);
      await choose(bob, "serveurs");
      for (const url of [
        "https://autre.lan/acme/r.git",
        "https://permis.lan/autre/r.git",
        "https://permis.lan/acme2/r.git",
        "https://permis.lan/acme/..%2fx",
      ]) {
        const r = await pr(bob, "bob", url);
        expect([r.outcome, r.message], url).toEqual(["error", "git_rule_refused"]);
        expect(r.hint).toContain("not allowed by the Git rule");
      }
      await choose(bob, "comptes");
      expect((await pr(bob, "bob", "https://inconnu.lan/o/r.git")).message).toBe("git_rule_refused");
    });

    it("covered by the rule: the request goes on (no rule refusal)", async () => {
      await choose(bob, "serveurs");
      const r = await pr(bob, "bob", "https://permis.lan/acme/r.git");
      expect(r.message).not.toBe("git_rule_refused");
      await choose(bob, "comptes");
      expect((await pr(bob, "bob", "https://forge.lan/o/r.git")).message).not.toBe("git_rule_refused");
      expect((await pr(bob, "bob", "https://gen.lan/Acme/Api.git")).message).not.toBe("git_rule_refused");
      expect((await pr(bob, "bob", "https://gen.lan/acme/api.git")).message).toBe("git_rule_refused");
      await choose(bob, "inexistant");
      expect((await pr(bob, "bob", "https://n-importe-ou.lan/o/r.git")).message).not.toBe("git_rule_refused");
    });
  });

  describe("Git accounts under chosen servers", () => {
    const bodyFor = (host: string) => ({ provider_type: "gitea", host, token: "tok-s" });

    it("creating and changing the host of an account to another server: 403; to a listed server: allowed", async () => {
      profiles([
        { id: "isolated", name: "I", mode: "none" },
        ruleOf("serveurs", "servers", [serverHost, "listé.lan/acme"]),
        ruleOf("libre", "all"),
      ]);
      await choose(carol, "serveurs");
      const refusal = await call(carol, "POST", "/api/git/connectors", bodyFor("ailleurs.lan"));
      expect([refusal.statusCode, refusal.json()]).toEqual([
        403,
        { detail: "This Git server is not allowed for your account. Ask your administrator." },
      ]);
      expect(await t.base.get("SELECT id FROM git_connectors WHERE host = 'ailleurs.lan'")).toBeUndefined();
      const ok = await call(carol, "POST", "/api/git/connectors", bodyFor(serverHost.toUpperCase()));
      expect(ok.statusCode, ok.body).toBe(200);
      const cid = (ok.json() as { id: number }).id;
      const moved = await call(carol, "PUT", `/api/git/connectors/${cid}`, { host: "ailleurs.lan" });
      expect(moved.statusCode).toBe(403);
      expect(
        (await call(carol, "PUT", `/api/git/connectors/${cid}`, { label: "autre libellé" })).statusCode,
      ).toBe(200);
    });

    it("without a server rule: no refusal", async () => {
      await choose(carol, "libre");
      expect((await call(carol, "POST", "/api/git/connectors", bodyFor("ailleurs.lan"))).statusCode).toBe(
        200,
      );
    });

    it("repos listed: only those of the chosen servers, at organization level; host case ignored, path case kept", async () => {
      const names = async (uid: number, cid: number): Promise<unknown[]> =>
        (
          (await call(uid, "GET", `/api/git/connectors/${cid}/repos`)).json() as {
            repos: { full_name: string }[];
          }
        ).repos.map((d) => d.full_name);
      const e = await createUser(t.base, "eve", "mdp-eve");
      const cid = await create(e, "gitea", serverHost);
      await choose(e, "libre");
      expect(await names(e, cid)).toEqual(["Acme/API", "acme/web", "autre/y"]);
      for (const [list, expected] of [
        [[serverHost], ["Acme/API", "acme/web", "autre/y"]],
        [[serverHost.toUpperCase()], ["Acme/API", "acme/web", "autre/y"]],
        [[`${serverHost}/acme`], ["acme/web"]],
        [[`${serverHost}/Acme`], ["Acme/API"]],
        [[`${serverHost}/ACME`], []],
        [[`${serverHost}/Acme/API`], ["Acme/API"]],
        [[`${serverHost}/acme/api`], []],
        [
          [`${serverHost}/autre`, `${serverHost}/acme/web`],
          ["acme/web", "autre/y"],
        ],
        [["ailleurs.lan"], []],
        [[], []],
      ] as const) {
        profiles([{ id: "isolated", name: "I", mode: "none" }, ruleOf("serveurs", "servers", [...list])]);
        await choose(e, "serveurs");
        expect(await names(e, cid), JSON.stringify(list)).toEqual(expected);
      }
    });
  });

  describe("import of the old sandbox credentials", () => {
    it("a host registered by an administrator but outside the chosen servers is not imported", async () => {
      const f = await createUser(t.base, "fred", "mdp-fred");
      const admin = await createUser(t.base, "root", "mdp-root", { isAdmin: 1 });
      await create(admin, "gitea", "permis.lan");
      await create(admin, "gitlab", "refuse.lan");
      const data = Buffer.from(
        JSON.stringify({
          gitea: { token: "t1", url: "https://permis.lan/x", user: "me" },
          gitlab: { token: "t2", url: "https://refuse.lan/x", user: "me" },
        }),
      ).toString("base64");
      profiles([
        { id: "isolated", name: "I", mode: "none" },
        ruleOf("serveurs", "servers", ["permis.lan"]),
        ruleOf("libre", "all"),
      ]);
      await choose(f, "serveurs");
      const r = await internal("POST", "/api/internal/git/legacy-credentials", f, "fred", {
        data_b64: data,
      });
      expect(r.json()).toEqual({ ok: true, created: 1, refused: 1 });
      await choose(f, "libre");
      const second = await internal("POST", "/api/internal/git/legacy-credentials", f, "fred", {
        data_b64: data,
      });
      expect(second.json()).toEqual({ ok: true, created: 1 });
    });
  });
});
