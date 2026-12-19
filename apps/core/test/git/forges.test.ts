// SPDX-License-Identifier: MIT
/** apps/core/test/git/forges.test.ts — the API of each forge in its real forms: repositories of a scope page after page, clone addresses, pull request of a branch, type of an unknown server, name of a repository on its forge, user name given to git. */
import type { Dict } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { forgeBehind, forgeFolder, getProvider, gitUser, pathOnForge } from "../../src/git/providers";
import type { CallOptions, Http } from "../../src/git/providers";

const API = "https://api.x";
const ACCOUNT = { apiBase: API, token: "tok", username: "" };
const NOT_FOUND: Dict = { ok: false, status: 404, error: "HTTP 404: Not Found" };
const ok = (body: unknown, more = false): Dict => ({
  ok: true,
  status: 200,
  body,
  ...(more ? { more } : {}),
});

/** A forge that answers the given addresses and 404 to the others; `calls`: what it was asked. */
function forge(replies: Readonly<Record<string, Dict>>): {
  http: Http;
  calls: string[];
  sent: CallOptions[];
} {
  const calls: string[] = [];
  const sent: CallOptions[] = [];
  const http: Http = (url, options) => {
    const path = url.slice(API.length);
    calls.push(`${options.method ?? "GET"} ${path}`);
    sent.push(options);
    return Promise.resolve(replies[`${options.method ?? "GET"} ${path}`] ?? replies[path] ?? NOT_FOUND);
  };
  return { http, calls, sent };
}

const named = (name: string): Dict => ({ full_name: name, clone_url: `https://h/${name}.git` });
const project = (name: string): Dict => ({
  path_with_namespace: name,
  http_url_to_repo: `https://h/${name}.git`,
});
const cloud = (name: string): Dict => ({
  full_name: name,
  is_private: true,
  links: { clone: [{ name: "https", href: `https://jdoe@bitbucket.org/${name}.git` }] },
});
const server = (key: string, slug: string): Dict => ({
  slug,
  project: { key },
  links: { clone: [{ name: "http", href: `https://jdoe@bb.lan/scm/${key.toLowerCase()}/${slug}.git` }] },
});

const GH = "per_page=100&sort=updated";
const GH_ALL = `/user/repos?${GH}&affiliation=owner,collaborator,organization_member`;
const GL = "simple=true&per_page=100&order_by=last_activity_at";
const WS = "pagelen=100&sort=-updated_on";

describe("repositories of a scope", () => {
  it.each<[string, string, string, Record<string, Dict>, string[], string[]]>([
    ["github", "every one", "", { [GH_ALL]: ok([named("o/a")]) }, [GH_ALL], ["o/a"]],
    [
      "github",
      "an organization",
      "acme",
      { [`/orgs/acme/repos?${GH}`]: ok([named("acme/a")]) },
      [`/orgs/acme/repos?${GH}`],
      ["acme/a"],
    ],
    [
      "github",
      "a user, who is no organization",
      "bob",
      { [GH_ALL]: ok([named("bob/a")]) },
      [`/orgs/bob/repos?${GH}`, GH_ALL],
      ["bob/a"],
    ],
    [
      "github",
      "a repository",
      "acme/a",
      { "/repos/acme/a": ok(named("acme/a")) },
      ["/repos/acme/a"],
      ["acme/a"],
    ],
    [
      "gitlab",
      "every one",
      "",
      { [`/projects?membership=true&${GL}`]: ok([project("g/a")]) },
      [`/projects?membership=true&${GL}`],
      ["g/a"],
    ],
    [
      "gitlab",
      "a group and its subgroups",
      "g",
      { [`/groups/g/projects?include_subgroups=true&${GL}`]: ok([project("g/s/a")]) },
      [`/groups/g/projects?include_subgroups=true&${GL}`],
      ["g/s/a"],
    ],
    [
      "gitlab",
      "a user",
      "bob",
      { [`/users/bob/projects?${GL}`]: ok([project("bob/a")]) },
      [`/groups/bob/projects?include_subgroups=true&${GL}`, `/users/bob/projects?${GL}`],
      ["bob/a"],
    ],
    [
      "gitlab",
      "a project, after a subgroup of that name",
      "g/s/a",
      { "/projects/g%2Fs%2Fa": ok(project("g/s/a")) },
      [`/groups/g%2Fs%2Fa/projects?include_subgroups=true&${GL}`, "/projects/g%2Fs%2Fa"],
      ["g/s/a"],
    ],
    [
      "gitea",
      "a user, after an organization of that name",
      "bob",
      { "/users/bob/repos?limit=50": ok([named("bob/a")]) },
      ["/orgs/bob/repos?limit=50", "/users/bob/repos?limit=50"],
      ["bob/a"],
    ],
    ["gitea", "a repository", "bob/a", { "/repos/bob/a": ok(named("bob/a")) }, ["/repos/bob/a"], ["bob/a"]],
    [
      "bitbucket-cloud",
      "every one: those of each workspace",
      "",
      {
        "/user/workspaces?pagelen=100": ok({
          values: [{ workspace: { slug: "w1" } }, { workspace: { slug: "w2" } }],
        }),
        [`/repositories/w1?${WS}`]: ok({ values: [cloud("w1/a")] }),
        [`/repositories/w2?${WS}`]: ok({ values: [cloud("w2/b")] }),
      },
      ["/user/workspaces?pagelen=100", `/repositories/w1?${WS}`, `/repositories/w2?${WS}`],
      ["w1/a", "w2/b"],
    ],
    [
      "bitbucket-cloud",
      "a repository",
      "w1/a",
      { "/repositories/w1/a": ok(cloud("w1/a")) },
      ["/repositories/w1/a"],
      ["w1/a"],
    ],
    [
      "bitbucket-server",
      "a project",
      "team",
      { "/projects/team/repos?limit=100": ok({ values: [server("TEAM", "a")] }) },
      ["/projects/team/repos?limit=100"],
      ["TEAM/a"],
    ],
    [
      "bitbucket-server",
      "a repository",
      "team/a",
      { "/projects/team/repos/a": ok(server("TEAM", "a")) },
      ["/projects/team/repos/a"],
      ["TEAM/a"],
    ],
  ])("%s, %s", async (type, _what, scope, replies, asked, names) => {
    const f = forge(replies);
    const r = await getProvider(type).listRepos(f.http, ACCOUNT, scope);
    expect(f.calls).toEqual(asked.map((path) => `GET ${path}`));
    expect(r).toMatchObject({ ok: true, repos: names.map((full_name) => ({ full_name })) });
  });

  it("the user name some forges write in a clone address is left out", async () => {
    const all = await Promise.all([
      getProvider("bitbucket-cloud").listRepos(
        forge({ "/repositories/w/a": ok(cloud("w/a")) }).http,
        ACCOUNT,
        "w/a",
      ),
      getProvider("bitbucket-server").listRepos(
        forge({ "/projects/t/repos/a": ok(server("T", "a")) }).http,
        ACCOUNT,
        "t/a",
      ),
    ]);
    expect(all.map((r) => r.repos.map((d) => d.clone_url))).toEqual([
      ["https://bitbucket.org/w/a.git"],
      ["https://bb.lan/scm/t/a.git"],
    ]);
  });

  it("GitLab: a visibility the list does not tell is not shown as private", async () => {
    const list = [{}, { visibility: "public" }, { visibility: "internal" }, { visibility: 5 }].map(
      (v, i) => ({
        ...project(`g/${i}`),
        ...v,
      }),
    );
    const f = forge({ [`/projects?membership=true&${GL}`]: ok(list) });
    const r = await getProvider("gitlab").listRepos(f.http, ACCOUNT, "");
    expect(r.repos.map((d) => d.private)).toEqual([false, false, true, true]);
  });
});

describe("page after page", () => {
  it("a Link header announces the next one, up to ten; a page that fails fails the list", async () => {
    const page = (n: number): string => `/user/repos?limit=50${n === 1 ? "" : `&page=${n}`}`;
    const pages = (last: number): Record<string, Dict> =>
      Object.fromEntries(
        Array.from({ length: last }, (_, i) => [page(i + 1), ok([named(`o/r${i + 1}`)], i + 1 < last)]),
      );
    const three = forge(pages(3));
    const r = await getProvider("gitea").listRepos(three.http, ACCOUNT, "");
    expect(r.repos.map((d) => d.full_name)).toEqual(["o/r1", "o/r2", "o/r3"]);
    const many = forge(pages(30));
    expect((await getProvider("gitea").listRepos(many.http, ACCOUNT, "")).repos).toHaveLength(10);
    expect(many.calls).toHaveLength(10);
    const limited = { ok: false, status: 429, error: "HTTP 429: Too Many Requests" };
    expect(
      await getProvider("gitea").listRepos(forge({ ...pages(3), [page(2)]: limited }).http, ACCOUNT, ""),
    ).toEqual({ ok: false, error: "HTTP 429: Too Many Requests", status: 429, repos: [] });
  });

  it("Bitbucket: the next page is asked by its number or its start, never at the address given", async () => {
    const f = forge({
      [`/repositories/w?${WS}`]: ok({
        values: [cloud("w/a")],
        next: "https://elsewhere.example/steal?page=2",
      }),
      [`/repositories/w?${WS}&page=2`]: ok({ values: [cloud("w/b")] }),
      "/repos?limit=100": ok({ values: [server("T", "a")], isLastPage: false, nextPageStart: 130 }),
      "/repos?limit=100&start=130": ok({ values: [server("T", "b")], isLastPage: true, nextPageStart: null }),
    });
    const cloudRepos = await getProvider("bitbucket-cloud").listRepos(f.http, ACCOUNT, "w");
    const serverRepos = await getProvider("bitbucket-server").listRepos(f.http, ACCOUNT, "");
    expect([cloudRepos, serverRepos].map((r) => r.repos.map((d) => d.full_name))).toEqual([
      ["w/a", "w/b"],
      ["T/a", "T/b"],
    ]);
  });
});

describe("a reply that is not the one of the API", () => {
  const unexpected = "unexpected reply: not the API of this type of service";

  it("connection test: a success tells the account, or it is none", async () => {
    const test = (type: string, body: unknown) =>
      getProvider(type).testConnection(() => Promise.resolve(ok(body)), { ...ACCOUNT, username: "ci" });
    expect(await test("github", { login: "octo" })).toEqual({ ok: true, login: "octo" });
    expect(await test("gitlab", { username: "tanuki" })).toEqual({ ok: true, login: "tanuki" });
    expect(await test("bitbucket-cloud", { nickname: "bb" })).toEqual({ ok: true, login: "bb" });
    expect(await test("bitbucket-server", { values: [] })).toEqual({ ok: true, login: "ci" });
    for (const type of ["github", "gitlab", "gitea", "bitbucket-cloud", "bitbucket-server"])
      for (const body of [{}, { message: "welcome" }, null, "text"])
        expect(await test(type, body), `${type} ${JSON.stringify(body)}`).toEqual({
          ok: false,
          error: unexpected,
          status: 200,
        });
  });

  it("a list that is none, or a repository without an address, is a failure and not an empty list", async () => {
    for (const [type, scope] of [
      ["github", ""],
      ["bitbucket-server", ""],
      ["bitbucket-cloud", ""],
      ["gitea", "o/r"],
    ] as const)
      expect(
        await getProvider(type).listRepos(() => Promise.resolve(ok({ message: "welcome" })), ACCOUNT, scope),
        type,
      ).toEqual({ ok: false, error: unexpected, status: 200, repos: [] });
  });
});

describe("pull request of a branch", () => {
  const d = {
    ...ACCOUNT,
    owner: "o",
    repo: "r",
    head: "agent/x",
    base: "main",
    title: "T",
    body: "B",
    draft: false,
  };
  const pull = (head: string, n: number): Dict => ({
    head: { ref: head },
    base: { ref: "main" },
    html_url: `https://h/o/r/pulls/${n}`,
    number: n,
  });

  it.each([
    ["github", "/repos/o/r/pulls?head=o:agent/x&base=main&state=open"],
    ["gitlab", "/projects/o%2Fr/merge_requests?source_branch=agent/x&target_branch=main&state=opened"],
    ["gitea", "/repos/o/r/pulls?state=open&sort=recentupdate&limit=50"],
    [
      "bitbucket-cloud",
      "/repositories/o/r/pullrequests?state=OPEN&q=source.branch.name%3D%22agent%2Fx%22%20AND%20destination.branch.name%3D%22main%22",
    ],
    [
      "bitbucket-server",
      "/projects/o/repos/r/pull-requests?state=OPEN&direction=OUTGOING&at=refs/heads/agent/x",
    ],
  ])("%s: the open one is searched by its branch", async (type, search) => {
    const f = forge({});
    await getProvider(type).createPr(f.http, d);
    expect(f.calls[0]).toBe(`GET ${search}`);
    expect(f.calls[1]).toBe(`POST ${search.split("?")[0] ?? ""}`);
  });

  it("the one of the branch is found among the others; without it, one is created", async () => {
    const search = "/repos/o/r/pulls?state=open&sort=recentupdate&limit=50";
    const found = forge({ [search]: ok([pull("other", 1), pull("agent/x", 2)]) });
    expect(await getProvider("gitea").createPr(found.http, d)).toEqual({
      ok: true,
      pr_url: "https://h/o/r/pulls/2",
      pr_number: 2,
      already_open: true,
    });
    const created = forge({
      [search]: ok([pull("other", 1)]),
      "POST /repos/o/r/pulls": ok(pull("agent/x", 3)),
    });
    expect(await getProvider("gitea").createPr(created.http, d)).toEqual({
      ok: true,
      pr_url: "https://h/o/r/pulls/3",
      pr_number: 3,
    });
  });

  it("Gitea: a 404 means disabled pull requests only when the repository says so", async () => {
    const ask = (repo: Dict) => getProvider("gitea").createPr(forge({ "/repos/o/r": repo }).http, d);
    expect(await ask(ok({ has_pull_requests: false }))).toMatchObject({
      error_code: "pull_requests_disabled",
    });
    for (const repo of [NOT_FOUND, ok({ has_pull_requests: true }), ok({})])
      expect(await ask(repo)).toMatchObject({ error_code: "gitea_api_error", status: 404 });
  });
});

describe("type of an unknown server", () => {
  const ask = async (answers: Readonly<Record<string, unknown>>, scheme: "http" | "https" = "https") => {
    const calls: [string, CallOptions][] = [];
    const http: Http = (url, options) => {
      calls.push([url, options]);
      return Promise.resolve(url in answers ? ok(answers[url]) : NOT_FOUND);
    };
    const type = await forgeBehind(http, { scheme, host: "git.lan:3000" }, "tok", "bob");
    return { type, calls };
  };

  it.each([
    ["gitlab", "https://git.lan:3000/api/v4/user", { username: "bob" }],
    ["gitea", "https://git.lan:3000/api/v1/user", { login: "bob" }],
    ["github", "https://git.lan:3000/api/v3/user", { login: "bob" }],
    ["bitbucket-server", "https://git.lan:3000/rest/api/1.0/projects?limit=1", { values: [] }],
  ])("%s: its API recognizes the credentials", async (type, url, body) => {
    expect((await ask({ [url]: body })).type).toBe(type);
  });

  it("generic when none does; the credentials go to that server alone, in its scheme", async () => {
    const { type, calls } = await ask({}, "http");
    expect(type).toBe("generic");
    expect(calls).toHaveLength(4);
    for (const [url] of calls) expect(url.startsWith("http://git.lan:3000/"), url).toBe(true);
  });
});

describe("names", () => {
  it("a forge installed in a folder of its server, and the `scm/` of Bitbucket Server", () => {
    expect(forgeFolder("gitlab", "https://corp/gitlab/api/v4")).toBe("gitlab");
    expect(forgeFolder("bitbucket-server", "https://corp/tools/bb/rest/api/1.0")).toBe("tools/bb");
    for (const [type, api] of [
      ["gitea", "https://git.lan/api/v1"],
      ["github", "https://api.github.com"],
      ["bitbucket-cloud", "https://api.bitbucket.org/2.0"],
      ["gitea", "https://git.lan/other"],
      ["generic", ""],
    ] as const)
      expect(forgeFolder(type, api), api).toBe("");
    const name = (type: string, api: string, path: string) => pathOnForge(type, api, path);
    expect(name("gitlab", "https://corp/gitlab/api/v4", "GitLab/Team/sub/app")).toBe("Team/sub/app");
    expect(name("gitlab", "https://corp/gitlab/api/v4", "gitlab")).toBe("");
    expect(name("bitbucket-server", "https://bb.lan/rest/api/1.0", "scm/~bob/app")).toBe("~bob/app");
    expect(name("bitbucket-server", "https://corp/bb/rest/api/1.0", "bb/scm/team/app")).toBe("team/app");
    expect(name("gitea", "https://git.lan/api/v1", "scm/app")).toBe("scm/app");
    expect(name("gitlab", "https://corp/gitlab/api/v4", "gitlab-org/app")).toBe("gitlab-org/app");
  });

  it("user name given to git with a token", () => {
    expect(gitUser("bitbucket-cloud", "jdoe@example.com")).toBe("x-token-auth");
    expect(gitUser("bitbucket-server", "")).toBe("x-token-auth");
    expect(gitUser("bitbucket-server", "jdoe")).toBe("jdoe");
    expect(gitUser("gitea", "")).toBe("");
    expect(gitUser("github", "jdoe")).toBe("jdoe");
  });
});
