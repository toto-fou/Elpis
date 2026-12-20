// SPDX-License-Identifier: MIT
/** apps/core/test/git/forges.test.ts — the API of each forge in its real forms: its address, what it is sent, repositories of a scope page after page, clone addresses, pull request of a branch, type of an unknown server, name of a repository on its forge, user name given to git. */
import type { Dict } from "@elpis/common";
import { describe, expect, it } from "vitest";

import {
  apiBaseOf,
  forgeBehind,
  forgeFolder,
  getProvider,
  gitUser,
  pathOnForge,
} from "../../src/git/providers";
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

  it("a list refused or unknown gives way to the next one; only what is in the scope is kept", async () => {
    const orgs = `/orgs/acme/repos?${GH}`;
    const list = (replies: Record<string, Dict>) =>
      getProvider("github").listRepos(forge(replies).http, ACCOUNT, "acme");
    const refusal = {
      ok: false,
      status: 403,
      error: "HTTP 403: Forbidden",
      body: '{"message":"SSO needed"}',
    };
    const all = ok([named("Acme/a"), named("bob/b"), named("acme-labs/c")]);
    expect((await list({ [orgs]: refusal, [GH_ALL]: all })).repos.map((r) => r.full_name)).toEqual([
      "Acme/a",
    ]);
    // Nothing of the scope in the wider list: the refusal is the answer, not an empty list.
    const error = "HTTP 403: Forbidden (SSO needed)";
    expect(await list({ [orgs]: refusal, [GH_ALL]: ok([named("bob/b")]) })).toEqual({
      ...{ ok: false, status: 403, error },
      repos: [],
    });
    expect(await list({ [orgs]: ok([]) })).toEqual({ ok: true, repos: [] });
    const down = forge({ [orgs]: { ok: false, status: 500, error: "HTTP 500: x" }, [GH_ALL]: all });
    expect(await getProvider("github").listRepos(down.http, ACCOUNT, "acme")).toMatchObject({ status: 500 });
    expect(down.calls).toHaveLength(1);
  });

  it("GitLab: a user without any repository has an empty list, though no group bears that name", async () => {
    const mine = "/users/alice/projects?simple=true&per_page=100&order_by=last_activity_at";
    const list = (replies: Record<string, Dict>) =>
      getProvider("gitlab").listRepos(forge(replies).http, ACCOUNT, "alice");
    expect(await list({ [mine]: ok([]) })).toEqual({ ok: true, repos: [] });
    expect(await list({})).toMatchObject({ ok: false, status: 404 });
  });

  it("Gitea: those shared with the account in an organization it is not in", async () => {
    const f = forge({ "/user/repos?limit=50": ok([named("acme/shared"), named("bob/b")]) });
    const r = await getProvider("gitea").listRepos(f.http, ACCOUNT, "acme");
    expect(f.calls).toEqual(
      ["/orgs/acme/repos", "/users/acme/repos", "/user/repos"].map((path) => `GET ${path}?limit=50`),
    );
    expect(r.repos.map((d) => d.full_name)).toEqual(["acme/shared"]);
  });

  it("Bitbucket Cloud: a workspace that refuses is named, the others are listed", async () => {
    const workspaces = (...names: string[]): Record<string, Dict> => ({
      "/user/workspaces?pagelen=100": ok({ values: names.map((slug) => ({ workspace: { slug } })) }),
    });
    const refusal = { ok: false, status: 403, error: "HTTP 403: Forbidden" };
    const some = { ...workspaces("w1", "w2"), [`/repositories/w1?${WS}`]: refusal };
    const w2 = { [`/repositories/w2?${WS}`]: ok({ values: [cloud("w2/b")] }) };
    const list = (replies: Record<string, Dict>) =>
      getProvider("bitbucket-cloud").listRepos(forge(replies).http, ACCOUNT, "");
    expect(await list({ ...some, ...w2 })).toMatchObject({
      ...{ ok: true, error: "w1: HTTP 403: Forbidden" },
      repos: [{ full_name: "w2/b" }],
    });
    expect(await list(some)).toMatchObject({ ok: false, error: "w1: HTTP 403: Forbidden", repos: [] });
    expect(await list(workspaces())).toEqual({ ok: true, repos: [] });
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
      [`/repositories/w?${WS}&page=2`]: ok({
        values: [cloud("w/b")],
        next: "https://api.x/repositories/w?page=bmV4dA%3D%3D&pagelen=100",
      }),
      [`/repositories/w?${WS}&page=bmV4dA%3D%3D`]: ok({ values: [cloud("w/c")] }),
      "/repos?limit=100": ok({ values: [server("T", "a")], isLastPage: false, nextPageStart: 130 }),
      "/repos?limit=100&start=130": ok({ values: [server("T", "b")], isLastPage: true, nextPageStart: null }),
    });
    const cloudRepos = await getProvider("bitbucket-cloud").listRepos(f.http, ACCOUNT, "w");
    const serverRepos = await getProvider("bitbucket-server").listRepos(f.http, ACCOUNT, "");
    expect([cloudRepos, serverRepos].map((r) => r.repos.map((d) => d.full_name))).toEqual([
      ["w/a", "w/b", "w/c"],
      ["T/a", "T/b"],
    ]);
  });
});

describe("a reply that is not the one of the API", () => {
  const unexpected = "unexpected reply: not the API of this type of service";

  it("connection test: a success tells the account, or it is none", async () => {
    const test = (type: string, body: unknown) =>
      getProvider(type).testConnection(() => Promise.resolve(ok(body)), { ...ACCOUNT, username: "ci" }, "");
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

  it("what the service says of a refusal is told with it, whatever its length", async () => {
    const error = "HTTP 401: Unauthorized";
    const test = async (body: unknown) =>
      (await getProvider("github").testConnection(
        () => Promise.resolve({ ok: false, status: 401, error, body }),
        ACCOUNT,
        "",
      )) as { error: string };
    expect((await test('{"message":"Bad \\"token\\"","documentation_url":"x"}')).error).toBe(
      `${error} (Bad "token")`,
    );
    expect((await test(`{"message":"Expired","errors":"${"x".repeat(500)}`)).error).toBe(
      `${error} (Expired)`,
    );
    expect((await test('{"error":"invalid_token","error_description":"Revoked"}')).error).toBe(
      `${error} (Revoked)`,
    );
    for (const body of [
      '{"message":"C:\\Forge"}',
      "<html>message</html>",
      '{"message":{"a":1}}',
      '{"message":"cut',
      "",
      undefined,
      5,
    ])
      expect((await test(body)).error, String(body)).toBe(error);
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

  const bearer = { Authorization: "Bearer tok" };
  it.each<[string, Record<string, string>, string, Dict, string]>([
    [
      "github",
      { ...bearer, "X-GitHub-Api-Version": "2022-11-28" },
      "/repos/o/r/pulls?head=o:agent/x&base=main&state=open",
      { title: "T", body: "B", head: "agent/x", base: "main", draft: false },
      "/o/r/compare/main...agent/x?expand=1",
    ],
    [
      "gitlab",
      { "PRIVATE-TOKEN": "tok" },
      "/projects/o%2Fr/merge_requests?source_branch=agent/x&target_branch=main&state=opened",
      { title: "T", description: "B", source_branch: "agent/x", target_branch: "main" },
      "/o/r/-/compare/main...agent/x",
    ],
    [
      "gitea",
      { Authorization: "Basic dG9rOg==" },
      "/repos/o/r/pulls?state=open&sort=recentupdate&limit=50",
      { title: "T", body: "B", head: "agent/x", base: "main" },
      "/o/r/compare/main...agent/x",
    ],
    [
      "bitbucket-cloud",
      bearer,
      "/repositories/o/r/pullrequests?state=OPEN&q=source.branch.name%3D%22agent%2Fx%22%20AND%20destination.branch.name%3D%22main%22",
      {
        ...{ title: "T", description: "B", draft: false },
        source: { branch: { name: "agent/x" } },
        destination: { branch: { name: "main" } },
      },
      "/o/r/pull-requests/new?source=agent/x&dest=main",
    ],
    [
      "bitbucket-server",
      bearer,
      "/projects/o/repos/r/pull-requests?state=OPEN&direction=OUTGOING&at=refs/heads/agent/x",
      {
        ...{ title: "T", description: "B" },
        fromRef: { id: "refs/heads/agent/x" },
        toRef: { id: "refs/heads/main" },
      },
      "/projects/o/repos/r/compare/commits?sourceBranch=refs/heads/agent/x&targetBranch=refs/heads/main",
    ],
  ])(
    "%s: the open one is searched by its branch, then one is created; the page that compares, the headers of every call",
    async (type, headers, search, body, page) => {
      const [f, p] = [forge({}), getProvider(type)];
      await p.createPr(f.http, d);
      expect(f.calls.slice(0, 2)).toEqual([`GET ${search}`, `POST ${search.split("?")[0] ?? ""}`]);
      expect(f.sent[1]?.body).toEqual(body);
      expect(p.compareUrl({ ...d, web: "https://h" })).toBe(`https://h${page}`);
      await p.listRepos(f.http, ACCOUNT, "");
      await p.testConnection(f.http, ACCOUNT, "");
      expect(f.calls.at(-1)).toBe(type === "bitbucket-server" ? "GET /projects?limit=1" : "GET /user");
      for (const call of f.sent) expect(call.headers).toEqual(headers);
    },
  );

  it("an unknown type is a service without an API: nothing is asked, no page compares", async () => {
    const [f, p] = [forge({}), getProvider("unknown")];
    const error = "no_api";
    expect(await p.testConnection(f.http, ACCOUNT, "")).toEqual({ ok: false, error });
    expect(await p.listRepos(f.http, ACCOUNT, "")).toEqual({ ok: false, error, repos: [] });
    expect(await p.createPr(f.http, d)).toEqual({ ok: false, error, error_code: "no_api" });
    expect([p.compareUrl({ ...d, web: "https://h" }), f.calls]).toEqual(["", []]);
  });

  it("the one of the branch is found among the others; without it, one is created", async () => {
    const search = "/repos/o/r/pulls?state=open&sort=recentupdate&limit=50";
    const found = forge({ [search]: ok([pull("other", 1), pull("agent/x", 2)]) });
    expect(await getProvider("gitea").createPr(found.http, d)).toEqual({
      ok: true,
      pr_url: "https://h/o/r/pulls/2",
      pr_number: 2,
      draft: false,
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
      draft: false,
    });
  });

  it("the open one of a fork that has a branch of the same name is not the one of this branch", async () => {
    const search = "/repos/o/r/pulls?state=open&sort=recentupdate&limit=50";
    const of = (repo: string, n: number): Dict => {
      const p = pull("agent/x", n) as Record<"head" | "base", Dict>;
      return { ...p, head: { ...p.head, repo: named(repo) }, base: { ...p.base, repo: named("o/r") } };
    };
    const f = forge({ [search]: ok([of("bob/r", 1), of("o/r", 2)]) });
    expect(await getProvider("gitea").createPr(f.http, d)).toMatchObject({
      pr_number: 2,
      already_open: true,
    });
    const alone = forge({ [search]: ok([of("bob/r", 1)]), "POST /repos/o/r/pulls": ok(of("o/r", 3)) });
    expect(await getProvider("gitea").createPr(alone.http, d)).toMatchObject({ pr_number: 3 });
  });

  it.each([
    ["github", "/repos/o/r/pulls", { title: "T", draft: true }, { draft: true }, true],
    ["gitlab", "/projects/o%2Fr/merge_requests", { title: "Draft: T" }, { title: "Draft: T" }, true],
    ["gitea", "/repos/o/r/pulls", { title: "WIP: T" }, { title: "WIP: T" }, true],
    ["bitbucket-cloud", "/repositories/o/r/pullrequests", { title: "T", draft: true }, { draft: true }, true],
    // A version that does not know drafts opens an ordinary one, and that is said.
    ["bitbucket-server", "/projects/o/repos/r/pull-requests", { title: "T", draft: true }, {}, false],
  ])(
    "%s: a draft is asked in its terms, and told as it was opened",
    async (type, path, asked, reply, draft) => {
      const f = forge({ [`POST ${path}`]: ok({ number: 1, iid: 1, id: 1, ...reply }) });
      expect(await getProvider(type).createPr(f.http, { ...d, draft: true })).toMatchObject({
        ok: true,
        draft,
      });
      expect(f.sent.at(-1)?.body).toMatchObject(asked);
      const ordinary = forge({ [`POST ${path}`]: ok({ number: 1, iid: 1, id: 1 }) });
      expect(await getProvider(type).createPr(ordinary.http, d)).toMatchObject({ draft: false });
      expect(ordinary.sent.at(-1)?.body).toMatchObject({ title: "T" });
    },
  );

  it("a title holds the mark of the forge itself, not of another one; what the reply says wins over the title", async () => {
    const title = async (type: string, path: string, typed: string, reply: Dict = {}) => {
      const f = forge({ [`POST ${path}`]: ok({ number: 1, iid: 1, ...reply }) });
      const r = await getProvider(type).createPr(f.http, { ...d, draft: true, title: typed });
      return [(f.sent.at(-1)?.body as { title: string }).title, (r as { draft?: boolean }).draft];
    };
    const [gitea, gitlab] = ["/repos/o/r/pulls", "/projects/o%2Fr/merge_requests"];
    expect(await title("gitea", gitea, "Draft: T", { title: "x" })).toEqual(["WIP: Draft: T", false]);
    expect(await title("gitea", gitea, "wip: T", { draft: true })).toEqual(["wip: T", true]);
    expect(await title("gitlab", gitlab, "WIP: T", { title: "Draft: WIP: T" })).toEqual([
      "Draft: WIP: T",
      true,
    ]);
    expect(await title("gitlab", gitlab, "T", { title: "Draft: T", draft: false })).toEqual([
      "Draft: T",
      false,
    ]);
  });

  it("a branch name, or the project of GitLab, is one value of the address, whatever it holds", async () => {
    for (const type of ["github", "gitlab", "bitbucket-server"]) {
      const f = forge({});
      await getProvider(type).createPr(f.http, { ...d, head: "agent/fix#12&state=all", base: "1.x" });
      expect(f.calls[0], type).toContain("agent/fix%2312%26state%3Dall");
      expect(JSON.stringify(f.sent.at(-1)?.body), type).toContain("agent/fix#12&state=all");
    }
    const f = forge({});
    await getProvider("gitlab").createPr(f.http, { ...d, owner: "g/o!'()* x" });
    expect(f.calls[0]).toContain("/projects/g%2Fo!'()*%20x%2Fr/merge_requests?");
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

  it("refused in the terms of one API: that one; of several, or in a page: generic", async () => {
    const refusing = (...urls: string[]): Promise<string> =>
      forgeBehind(
        (url) =>
          Promise.resolve({
            ...{ ok: false, status: 403, error: "HTTP 403: Forbidden" },
            body: urls.some((end) => url.endsWith(end))
              ? '{"message":"insufficient scope"}'
              : "<html></html>",
          }),
        { scheme: "https", host: "git.lan" },
        "tok",
        "",
      );
    expect(await refusing("/api/v1/user")).toBe("gitea");
    expect(await refusing("/api/v1/user", "/api/v3/user")).toBe("generic");
    expect(await refusing()).toBe("generic");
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

  it("API of an account: the address given, else the usual one of its server, in http for a Gitea at a local address", () => {
    for (const host of ["10.0.0.5:3000", "[::1]:3000", "localhost:3000", "x.corp"])
      expect(apiBaseOf("gitea", host), host).toBe(`http://${host}/api/v1`);
    for (const host of ["corp", "8.8.8.8"])
      expect(apiBaseOf("gitea", host), host).toBe(`https://${host}/api/v1`);
    expect(apiBaseOf("gitlab", "10.0.0.5")).toBe("https://10.0.0.5/api/v4");
    expect(apiBaseOf("generic", "10.0.0.5")).toBe("");
    expect(apiBaseOf("gitea", "git.lan", "https://given/api//")).toBe("https://given/api");
    expect(apiBaseOf("gitea", "git.lan", "/")).toBe("");
  });

  it("Gitea is given the name and the password of an account in UTF-8", async () => {
    const f = forge({});
    await getProvider("gitea").testConnection(f.http, { ...ACCOUNT, username: "élève", token: "péss" }, "");
    expect(f.sent[0]?.headers).toEqual({ Authorization: "Basic w6lsw6h2ZTpww6lzcw==" });
  });

  it("user name given to git with a token", () => {
    expect(gitUser("bitbucket-cloud", "jdoe@example.com")).toBe("x-token-auth");
    expect(gitUser("bitbucket-server", "")).toBe("x-token-auth");
    expect(gitUser("bitbucket-server", "jdoe")).toBe("jdoe");
    expect(gitUser("gitea", "")).toBe("");
    expect(gitUser("github", "jdoe")).toBe("jdoe");
  });
});
