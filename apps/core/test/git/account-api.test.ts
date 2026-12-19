// SPDX-License-Identifier: MIT
/** apps/core/test/git/account-api.test.ts — what a git account's API is used for: its repositories on its own server, what a failed test advises, the type of a server whose credentials were typed at a clone, nothing kept in the clear for a public server. */
import { randomBytes } from "node:crypto";

import { createUser } from "@elpis/auth";
import { HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configurerCoffre } from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { NOT_TLS, NOT_TRUSTED } from "../../src/git/http";
import { saveGitCredential } from "../../src/git/resolver";
import { createGitFamily } from "../../src/git/routes";
import { appTest } from "../aides";

const NOT_FOUND: Dict = { ok: false, status: 404, error: "HTTP 404: Not Found" };
const ok = (body: unknown): Dict => ({ ok: true, status: 200, body });

describe("API of a git account", () => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  let uid = 0;
  let replies: Record<string, Dict> = {};
  const calls: string[] = [];
  const http = (url: string): Promise<Dict> => {
    calls.push(url);
    return Promise.resolve(replies[url] ?? NOT_FOUND);
  };

  const call = async (method: "GET" | "POST" | "PUT", path: string, payload?: Dict) => {
    const r = await app.inject({
      method,
      url: `/api/git/connectors${path}`,
      headers: { "x-uid": String(uid) },
      ...(payload ? { payload } : {}),
    });
    return { status: r.statusCode, body: r.json<Dict>() };
  };
  const create = async (fields: Dict): Promise<number> => {
    const r = await call("POST", "", { token: "tok", ...fields });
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
    await initialiserBase(t.base);
    uid = await createUser(t.base, "bob", "mdp-bob");
    app = await appTest({
      familles: [
        createGitFamily({
          base: t.base,
          http,
          resoudre: () => Promise.resolve(["10.0.0.7"]),
          audit: () => undefined,
        }),
      ],
      gardes: {
        session: (req) => {
          if (req.headers["x-uid"] === undefined) throw new HttpError(401, "not logged in");
          req.utilisateur = { id: Number(req.headers["x-uid"]), username: null };
        },
      },
    });
  });
  beforeEach(() => {
    replies = {};
    calls.length = 0;
  });
  afterAll(async () => {
    await app.close();
    await t.fermer();
  });

  it("repositories of the account's scope, named as the forge names them, at the address of the account's server", async () => {
    const id = await create({
      provider_type: "gitlab",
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

  it("an account whose token was cleared says so and asks nothing", async () => {
    const id = await create({ provider_type: "gitea", host: "before.lan" });
    expect((await call("PUT", `/${id}`, { host: "after.lan" })).status).toBe(200);
    const error = "no usable token: enter it again";
    expect((await call("POST", `/${id}/test`)).body).toEqual({ ok: false, error });
    expect((await call("GET", `/${id}/repos`)).body).toEqual({ ok: false, error, repos: [] });
    expect(calls).toEqual([]);
  });

  it("what a failed test advises", async () => {
    const api_base = "https://hints.lan/api/v1";
    const id = await create({ provider_type: "gitea", host: "hints.lan", api_base });
    const hint = async (status: number, error: string): Promise<unknown> => {
      replies[`${api_base}/user`] = { ok: false, status, error };
      return (await call("POST", `/${id}/test`)).body["hint"];
    };
    expect(await hint(0, `Network: ${NOT_TLS}`)).toContain("write its URL with http://");
    expect(await hint(0, `Network: ${NOT_TRUSTED}: self-signed certificate`)).toContain("administrator");
    expect(await hint(0, "Network: connection refused")).toContain(`No response from ${api_base}`);
    expect(await hint(200, "HTTP 200: the reply is not JSON")).toContain("type of the account");
    expect(await hint(404, "HTTP 404: Not Found")).toContain("api_base");
    expect(await hint(401, "HTTP 401: Unauthorized")).toContain("credentials refused");
    expect(await hint(500, "HTTP 500: Internal Server Error")).toBeUndefined();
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
    const save = (url: string, scope: string | null = "") =>
      saveGitCredential(t.base, uid, url, "bob", "tok", { userId: uid, username: "bob" }, { scope, http });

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
