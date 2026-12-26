// SPDX-License-Identifier: MIT
/** apps/core/test/git/account-api.test.ts — `/api/git/connectors*` over a fake forge: the accounts listed to their owner alone, what their API is asked or why nothing is, what a failed test advises, the security log; the credentials typed at a clone. */
import { randomBytes } from "node:crypto";

import { createUser } from "@elpis/auth";
import type { Dict } from "@elpis/common";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configurerCoffre } from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { NOT_TLS, NOT_TRUSTED, TLS_REFUSED } from "../../src/git/http";
import type { HttpOptions } from "../../src/git/http";
import { saveGitCredential } from "../../src/git/resolver";
import { createGitFamily } from "../../src/git/routes";
import { serverTexts } from "../../src/language";
import { appTest, callsAs, sessionOfHeader } from "../aides";

const NOT_FOUND: Dict = { ok: false, status: 404, error: "HTTP 404: Not Found" };
const ok = (body: unknown): Dict => ({ ok: true, status: 200, body });

describe("API of a git account", () => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  let uid = 0;
  let other = 0;
  let replies: Record<string, Dict> = {};
  /** What every server name resolves to. */
  let addresses: string[] = [];
  const calls: string[] = [];
  let options: HttpOptions = {};
  const audits: unknown[] = [];
  const http = (url: string, o: HttpOptions): Promise<Dict> => {
    calls.push(url);
    options = o;
    return Promise.resolve(replies[url] ?? NOT_FOUND);
  };

  const callAs = callsAs(() => app);
  const call = async (
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    payload?: Dict,
    account = uid,
  ) => {
    const r = await callAs(account, method, `/api/git/connectors${path}`, payload);
    return { status: r.statusCode, body: r.json<Dict>() };
  };
  const create = async (fields: Dict, account = uid): Promise<number> => {
    const r = await call("POST", "", { provider_type: "gitea", token: "tok", ...fields }, account);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return Number(r.body["id"]);
  };
  const row = (id: number | null) =>
    t.base.get("SELECT provider_type, host, path, api_base, username FROM git_connectors WHERE id = ?", [id]);

  beforeAll(async () => {
    configurerCoffre({
      cleEnv: randomBytes(32).toString("base64"),
      systeme: "/nonexistent/vault.key",
      repli: "/nonexistent/.vault.key",
    });
    t = ouvrirBaseDeTest("sqlite");
    await initDb(t.base);
    uid = await createUser(t.base, "bob", "mdp-bob");
    other = await createUser(t.base, "alice", "mdp-alice");
    app = await appTest({
      familles: [
        createGitFamily({
          base: t.base,
          http,
          resolve: () => Promise.resolve(addresses),
          audit: (e) => audits.push([e.userId, e.username, e.action, e.details]),
        }),
      ],
      gardes: { session: sessionOfHeader },
    });
  });
  beforeEach(() => {
    replies = {};
    addresses = ["10.0.0.7"];
    calls.length = audits.length = 0;
  });
  afterAll(async () => {
    await app.close();
    await t.fermer();
  });

  it("the list shows each account to its owner alone, as typed or changed, by server then scope, with the API it reaches", async () => {
    await create({ host: "b.lan" });
    const typed = { provider_type: "gitlab", path: "team", label: " Team ", username: " ci " };
    const team = await create({ ...typed, host: "https://u:p@Z.lan:8443/o/r.git" }, other);
    const api_base = "http://a.lan/git/api/v1";
    const whole = await create({ host: "a.lan", username: "u", api_base: `${api_base}/` }, other);
    await t.base.run("UPDATE git_connectors SET created_at = 1, updated_at = 1 WHERE id = ?", [whole]);
    await call("PUT", `/${whole}`, { label: " Mine ", username: null }, other);
    const now: unknown = expect.closeTo(Date.now() / 1000, -2);
    const common = {
      ...{ owner_user_id: other, provider_type: "gitea", path: "", label: "", username: "" },
      ...{ token_scheme: "vault", created_at: now, updated_at: now, last_used: null },
      ...{ has_token: true, to_verify: false, token_unreadable: false },
    };
    const read = { ...typed, label: "Team", username: "ci" };
    expect((await call("GET", "", undefined, other)).body).toEqual({
      connectors: [
        { ...common, id: whole, host: "a.lan", label: "Mine", created_at: 1, api_base },
        { ...common, ...read, id: team, host: "z.lan:8443", api_base: "https://z.lan:8443/api/v4" },
      ],
      provider_types: ["github", "gitlab", "bitbucket-cloud", "bitbucket-server", "gitea", "generic"],
    });
  });

  it("an account answers to its owner alone", async () => {
    const id = await create({ host: "mine.lan" });
    for (const [method, path, body] of [
      ["GET", "/repos"],
      ["POST", "/test"],
      ["PUT", "", { label: "x" }],
      ["DELETE", ""],
    ] as const)
      expect(await call(method, `/${id}${path}`, body, other), method).toEqual({
        status: 404,
        body: { detail: expect.stringContaining("Account not found") },
      });
    expect(calls).toEqual([]);
  });

  it("an account without a known type, a server or a token is refused", async () => {
    for (const [fields, detail] of [
      [{ provider_type: "nope" }, "invalid provider_type (one of ['github', 'gitlab', "],
      [{ host: " " }, "host required (e.g. github.com, gitlab.acme.internal)"],
      [{ token: " " }, "token required"],
    ] as const)
      expect(
        await call("POST", "", { provider_type: "gitea", host: "new.lan", token: "t", ...fields }),
      ).toEqual({ status: 400, body: { detail: expect.stringContaining(detail) } });
    expect(audits).toEqual([]);
  });

  it("the security log keeps each action on an account and its outcome", async () => {
    const [host, api_base] = ["log.lan", "http://log.lan/api/v1"];
    const id = await create({ host });
    expect((await call("POST", `/${id}/test`)).body).toMatchObject({
      ok: false,
      status: 404,
      host,
      api_base,
    });
    replies[`${api_base}/user`] = ok({ login: "octo" });
    expect((await call("POST", `/${id}/test`)).body).toEqual({ ok: true, login: "octo", host, api_base });
    const repo = { full_name: "o/r", private: false, description: "d", updated_at: "t" };
    const listed = { ...repo, clone_url: "https://log.lan/o/r.git", html_url: "w" };
    replies[`${api_base}/user/repos?limit=50`] = ok([listed]);
    expect((await call("GET", `/${id}/repos`)).body).toEqual({
      ...{ ok: true, host },
      repos: [{ ...repo, clone_url: "http://log.lan/o/r.git", web_url: "w" }],
    });
    for (const body of [{ label: "x" }, {}]) await call("PUT", `/${id}`, body);
    for (const status of [200, 404]) expect((await call("DELETE", `/${id}`)).status).toBe(status);
    expect(audits).toEqual([
      [uid, null, "git.connector.create", { connector_id: id, provider_type: "gitea", host }],
      [uid, null, "git.connector.test", { connector_id: id, ok: false, status: 404 }],
      [uid, null, "git.connector.test", { connector_id: id, ok: true, status: null }],
      [uid, null, "git.connector.list_repos", { connector_id: id, ok: true, count: 1 }],
      [uid, null, "git.connector.update", { connector_id: id }],
      [uid, null, "git.connector.delete", { connector_id: id }],
    ]);
  });

  it("repositories of the account's scope, named as the forge names them, at the address of the account's server", async () => {
    const id = await create({
      provider_type: "gitlab",
      token: " tok ",
      host: "corp.lan",
      api_base: "https://corp.lan/gitlab/api/v4",
      path: "gitlab/team",
    });
    const list =
      "https://corp.lan/gitlab/api/v4/groups/team/projects?include_subgroups=true&simple=true&per_page=100&order_by=last_activity_at";
    const project = (name: string): Dict => ({
      path_with_namespace: name,
      http_url_to_repo: `http://localhost:8080/gitlab/${name}.git`,
    });
    replies[list] = ok([project("team/app"), project("team/sub/lib"), project("other/app")]);
    const r = await call("GET", `/${id}/repos`);
    expect(calls).toEqual([list]);
    // Outside the public network, the client goes to the server of the account alone.
    expect(options).toEqual({
      ...{ headers: { "PRIVATE-TOKEN": "tok" }, ssrfAllowHosts: ["corp.lan"], ssrfAllowSchemes: ["https"] },
      resolve: expect.any(Function),
    });
    expect((r.body["repos"] as Dict[]).map((d) => [d["full_name"], d["clone_url"]])).toEqual([
      ["team/app", "https://corp.lan/gitlab/team/app.git"],
      ["team/sub/lib", "https://corp.lan/gitlab/team/sub/lib.git"],
    ]);
  });

  it("an account whose API is in http gives addresses in http", async () => {
    const id = await create({
      provider_type: "gitea",
      host: "git.lan:3000",
      api_base: "http://git.lan:3000/api/v1",
    });
    replies["http://git.lan:3000/api/v1/user/repos?limit=50"] = ok([
      { full_name: "o/r", clone_url: "https://elsewhere.lan/o/r.git" },
    ]);
    expect((await call("GET", `/${id}/repos`)).body).toMatchObject({
      ok: true,
      repos: [{ clone_url: "http://git.lan:3000/o/r.git" }],
    });
  });

  it("without an API, an address the guard accepts or a usable token, that is said and nothing is asked", async () => {
    for (const [host, fields, error, resolved] of [
      ["generic.lan", { provider_type: "generic" }, "no_api"],
      ["nowhere.lan", {}, "blocked: unresolvable_host", []],
      ["a1.lan", { api_base: "https://169.254.169.254/x" }, "blocked: blocked_ip (169.254.169.254)"],
      ["a2.lan", { api_base: "https://elsewhere.example/x" }, "blocked: resolves_to_blocked (10.0.0.7)"],
      ["a3.lan", { api_base: "http://elsewhere.example/x" }, "blocked: scheme_not_allowed (http)"],
      ["tokenless.lan", {}, "no usable token: enter it again"],
    ] as const) {
      const id = await create({ host, ...fields });
      await t.base.run("UPDATE git_connectors SET secret_id = NULL WHERE host = 'tokenless.lan'");
      addresses = [...(resolved ?? ["10.0.0.7"])];
      expect((await call("POST", `/${id}/test`)).body, host).toEqual({ ok: false, error });
      expect((await call("GET", `/${id}/repos`)).body, host).toEqual({ ok: false, error, repos: [] });
    }
    expect(calls).toEqual([]);
  });

  it("what a failed test advises", async () => {
    const api_base = "https://hints.lan/api/v1";
    const id = await create({ provider_type: "gitea", host: "hints.lan", api_base });
    const hint = async (status: number, error: string): Promise<unknown> => {
      replies[`${api_base}/user`] = { ok: false, status, error };
      return (await call("POST", `/${id}/test`)).body["hint"];
    };
    const text = serverTexts("fr");
    const address = api_base;
    for (const [status, error, advice] of [
      [0, `Network: ${NOT_TLS}`, text("server:git_test.not_https", { address })],
      [0, `Network: ${NOT_TRUSTED}: self-signed certificate`, text("server:git_test.not_trusted")],
      [0, `Network: ${TLS_REFUSED}: certificate has expired`, text("server:git_test.faulty_https")],
      [0, "Network: connection refused", text("server:git_test.no_answer", { address })],
      [200, "HTTP 200: the reply is not JSON", text("server:git_test.check_type")],
      [404, "HTTP 404: Not Found", text("server:git_test.not_found")],
      [401, "HTTP 401: Unauthorized", text("server:git_test.refused")],
    ] as const)
      expect(await hint(status, error), error).toBe(advice);
    expect(await hint(500, "HTTP 500: Internal Server Error")).toBeUndefined();
  });

  it("a token never follows its account elsewhere: it is asked again, and nothing changes without it", async () => {
    const fields = { provider_type: "gitlab", host: "gl.lan", path: "team/app" };
    const id = await create(fields);
    const known = await row(id);
    for (const elsewhere of [
      { host: "other.lan" },
      { api_base: "https://other.lan/api/v4" },
      { api_base: "https://gl.lan:8443/api/v4" },
      { provider_type: "bitbucket-cloud" },
      { path: "team" },
      { path: "" },
    ]) {
      const r = await call("PUT", `/${id}`, elsewhere);
      expect([r.status, r.body["detail"]], JSON.stringify(elsewhere)).toEqual([
        400,
        "Enter the token again: it was given for another server, or for a narrower scope.",
      ]);
      expect(await row(id)).toEqual(known);
    }
    expect((await call("PUT", `/${id}`, { host: "other.lan", token: "tok2" })).status).toBe(200);
    expect(await row(id)).toMatchObject({ host: "other.lan" });
  });

  it("the API corrected on the server of the account, or the public one of its forge: the token stays", async () => {
    const usable = async (id: number): Promise<unknown> =>
      ((await call("GET", "")).body["connectors"] as Dict[]).find((c) => c["id"] === id)?.["has_token"];
    const local = await create({ provider_type: "gitea", host: "tea.lan", path: "acme" });
    for (const fields of [
      { api_base: "http://tea.lan/git/api/v1" },
      { api_base: "https://tea.lan/api/v1" },
      { provider_type: "generic" },
      { provider_type: "gitlab", api_base: "" },
      { path: "acme/app", label: "team" },
    ])
      expect((await call("PUT", `/${local}`, fields)).status, JSON.stringify(fields)).toBe(200);
    const cloud = await create({ provider_type: "generic", host: "github.com", path: "fix" });
    expect((await call("PUT", `/${cloud}`, { provider_type: "github" })).status).toBe(200);
    expect([await usable(local), await usable(cloud)]).toEqual([true, true]);
  });

  it("a server written with its default port is the same one: the token stays when the scope is narrowed", async () => {
    const id = await create({ provider_type: "gitlab", host: "port.lan" });
    await t.base.run("UPDATE git_connectors SET host = 'port.lan:443' WHERE id = ?", [id]);
    expect((await call("PUT", `/${id}`, { host: "https://port.lan:443", path: "team" })).status).toBe(200);
    expect(await row(id)).toMatchObject({ host: "port.lan", path: "team" });
    expect((await call("PUT", `/${id}`, { host: "port.lan:8443" })).status).toBe(400);
  });

  it("a token limited to repositories cannot read the profile: their list tells whether it works", async () => {
    const api = "https://limited.lan/api/v1";
    const id = await create({ provider_type: "gitea", host: "limited.lan", path: "acme/app", api_base: api });
    const refused = '{"message":"token does not have at least one of required scope(s)"}';
    replies[`${api}/user`] = { ok: false, status: 403, error: "HTTP 403: Forbidden", body: refused };
    expect((await call("POST", `/${id}/test`)).body).toMatchObject({
      ok: false,
      error: "HTTP 403: Forbidden (token does not have at least one of required scope(s))",
    });
    replies[`${api}/repos/acme/app`] = ok({
      full_name: "acme/app",
      clone_url: "https://limited.lan/acme/app.git",
    });
    expect((await call("POST", `/${id}/test`)).body).toMatchObject({ ok: true });
  });

  it("an update never empties the server nor the type", async () => {
    const id = await create({ provider_type: "gitea", host: "kept.lan" });
    for (const fields of [
      { host: "" },
      { host: "  " },
      { host: "a b" },
      { provider_type: "" },
      { provider_type: " " },
    ])
      expect((await call("PUT", `/${id}`, fields)).status, JSON.stringify(fields)).toBe(400);
    expect(await row(id)).toMatchObject({ provider_type: "gitea", host: "kept.lan" });
  });

  describe("credentials typed at a clone", () => {
    const save = (url: string, scope: string | null = "", username = "bob", account = uid) =>
      saveGitCredential(
        t.base,
        account,
        url,
        username,
        "tok",
        { userId: uid, username: "bob" },
        { scope, http },
      );

    it("the type is the one of the API that recognizes them, asked on that server in its scheme", async () => {
      replies["http://forge.lan:3000/api/v1/user"] = ok({ login: "bob" });
      expect(await row(await save("http://forge.lan:3000/o/r.git"))).toEqual({
        provider_type: "gitea",
        host: "forge.lan:3000",
        path: "",
        api_base: "http://forge.lan:3000/api/v1",
        username: "bob",
      });
      expect(calls.length).toBeGreaterThan(0);
      expect(calls.every((url) => url.startsWith("http://forge.lan:3000/"))).toBe(true);
    });

    it("without the right to read the profile, the API that refuses them in its terms tells the type", async () => {
      const forbidden = (body: string): Dict => ({
        ok: false,
        status: 403,
        error: "HTTP 403: Forbidden",
        body,
      });
      replies["https://limits.lan/api/v4/user"] = forbidden(
        '{"error":"insufficient_scope","error_description":"no"}',
      );
      replies["https://limits.lan/api/v1/user"] = forbidden("<html>no</html>");
      expect(await row(await save("https://limits.lan/o/r.git"))).toMatchObject({ provider_type: "gitlab" });
    });

    it("limited to a path of a server whose account has an address of its own for the API: the same one", async () => {
      const api_base = "https://sub.lan/gitlab/api/v4";
      await create({ provider_type: "gitlab", host: "sub.lan", api_base });
      expect(await row(await save("https://sub.lan/gitlab/team/app.git", "gitlab/team"))).toMatchObject({
        provider_type: "gitlab",
        path: "gitlab/team",
        api_base,
      });
    });

    it("for a public server in https: never over the http of the API of the wider account", async () => {
      await create({
        ...{ provider_type: "gitlab", host: "git.public.org", api_base: "http://git.public.org/gl/api/v4" },
      });
      const id = await save("https://git.public.org/team/app.git", null);
      expect(await row(id)).toMatchObject({ path: "team", api_base: "https://git.public.org/gl/api/v4" });
    });

    it("for a scope that does not cover the repository, or for nobody: kept nowhere", async () => {
      expect(await save("https://gitlab.com/g/p.git", "other")).toBeNull();
      expect(await save("https://gitlab.com/g/p.git", "", "bob", 0)).toBeNull();
    });

    it("typed again without a user name, the one of the account stays", async () => {
      const id = await save("https://again.lan/o/r.git");
      for (const [typed, kept] of [
        ["", "bob"],
        ["ci", "ci"],
      ] as const) {
        expect(await save("https://AGAIN.lan/o/other.git", "", typed)).toBe(id);
        expect(await row(id)).toMatchObject({ username: kept });
      }
    });

    it("recognized by none: kept for git alone, without an API", async () => {
      expect(await row(await save("https://plain.lan/o/r.git"))).toMatchObject({
        provider_type: "generic",
        api_base: "",
      });
    });

    it("a known name, or an account already there for the repository, tells it without a call", async () => {
      expect(await row(await save("https://gitlab.com/g/p.git"))).toMatchObject({ provider_type: "gitlab" });
      await create({ provider_type: "bitbucket-server", host: "known.lan" });
      expect(await row(await save("https://known.lan/scm/team/app.git", "scm/team"))).toMatchObject({
        provider_type: "bitbucket-server",
        path: "scm/team",
      });
      expect(calls).toEqual([]);
    });

    it("in the clear to a public server: nothing kept, nothing asked", async () => {
      expect(await save("http://git.example.org/o/r.git")).toBeNull();
      expect(calls).toEqual([]);
      expect(
        await t.base.get("SELECT id FROM git_connectors WHERE host = 'git.example.org'"),
      ).toBeUndefined();
    });
  });
});
