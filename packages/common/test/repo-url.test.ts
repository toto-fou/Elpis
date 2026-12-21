// SPDX-License-Identifier: MIT
/** packages/common/test/repo-url.test.ts — reading of a repository address, of a typed scope and of an SSH address, then the account that covers a repository and the scope where typed credentials are saved. */
import { describe, expect, it } from "vitest";

import {
  cloneFolder,
  coveringAccount,
  credentialScope,
  forgeApi,
  forgeOfHost,
  isLocalServer,
  pathCovers,
  pathForType,
  readRepoUrl,
  readScope,
  serverKey,
  typedPath,
  webAddress,
} from "../src/repo-url";
import type { AccountScope } from "../src/repo-url";

describe("address of a repository", () => {
  it.each([
    ["https://GitHub.com/Acme/API.git", "https", "github.com", "Acme/API", "https://github.com/Acme/API.git"],
    ["HTTPS://github.com:443/a/b", "https", "github.com", "a/b", "https://github.com/a/b"],
    [" http://forge.lan:80/g/sub/repo/ ", "http", "forge.lan", "g/sub/repo", "http://forge.lan/g/sub/repo"],
    ["https://forge.lan:80/a/b", "https", "forge.lan:80", "a/b", "https://forge.lan:80/a/b"],
    ["https://git.lan/project.git", "https", "git.lan", "project", "https://git.lan/project.git"],
    ["https://bb.lan/scm/~bob/r.git/", "https", "bb.lan", "scm/~bob/r", "https://bb.lan/scm/~bob/r.git"],
    ["http://[0:0::1]:3000/a/b", "http", "[::1]:3000", "a/b", "http://[::1]:3000/a/b"],
    [
      "https://bücher.example/a/b",
      "https",
      "xn--bcher-kva.example",
      "a/b",
      "https://xn--bcher-kva.example/a/b",
    ],
    ["https://github.com", "https", "github.com", "", "https://github.com"],
  ])("%j", (text, scheme, host, path, url) => {
    expect(readRepoUrl(text)).toEqual({ scheme, host, repo: path, path, credentials: false, url });
  });

  it("the path is null when a scope cannot be compared with it, the repository stays", () => {
    for (const repo of ["acme/api.git", "acme/a+b", "é/x", "acme//api", "/acme/api", "x@git.corp/acme"])
      expect(readRepoUrl(`https://h/${repo}.git`), repo).toMatchObject({ repo, path: null });
    expect(readRepoUrl("https://h/acme/api.GIT")).toMatchObject({ repo: "acme/api.GIT", path: null });
  });

  it("credentials are told apart, and left out of the address", () => {
    for (const text of ["https://jdoe@h/ws/r.git", "https://u:p@h/ws/r.git", "https://:p@h/ws/r.git"])
      expect(readRepoUrl(text), text).toMatchObject({
        host: "h",
        credentials: true,
        url: "https://h/ws/r.git",
      });
    for (const text of ["https://@h/a/b", "https://:@h/a/b"])
      expect(readRepoUrl(text), text).toMatchObject({ credentials: false, url: "https://h/a/b" });
  });

  it.each([
    ...[
      "",
      "x",
      "acme/api",
      "git@github.com:o/r.git",
      "ssh://git@h/o/r",
      "ftp://h/o/r",
      "https:/h/o",
      "https:///o",
    ],
    ...[
      "https://h/a?x=1",
      "https://h/a#f",
      "https://h/a b",
      "https://h/a\\b",
      "https://h\\@evil/a",
      "https://h/a\nb",
    ],
    ...["https://h/../a", "https://h/a/%2E%2e/b", "https://h/a/./b", "https://h:99999/a", "https://h:x/a"],
    // A host written in another form than the one joined.
    ...[
      "https://0x7f.1/a",
      "https://%61.org/a",
      "https://１２７.0.0.1/a",
      "https://ＬＯＣＡＬＨＯＳＴ/a",
      "https://a\u200bb.org/a",
    ],
  ])("%j is refused", (text) => {
    expect(readRepoUrl(text)).toBeNull();
  });
});

describe("scope as typed or pasted", () => {
  it("path: plain segments, case kept, slashes at both ends and one `.git` removed", () => {
    for (const [typed, path] of [
      ["", ""],
      [" / ", ""],
      ["/Acme/API.git/", "Acme/API"],
      ["group/sub-group/repo_1.x", "group/sub-group/repo_1.x"],
      ...[
        "acme//api",
        "acme/../x",
        "acme/.",
        "acme/a b",
        "acme\\api",
        "acme%2fapi",
        "acme/api?x=1",
        "x@h/acme",
        "é/x",
        "a.git.git",
      ].map((x) => [x, null] as const),
      ["a/b/c/d/e/f/g/h/i", null],
      ["x".repeat(201), null],
    ] as const)
      expect(typedPath(typed), typed).toBe(path);
  });

  it("a repository beyond the limits of a scope is still covered by a shorter one, and gives none of its own", () => {
    const all = [{ host: "h", path: "" }];
    for (const repo of ["a/b/c/d/e/f/g/h/i/j", `a/${"x".repeat(200)}/y`]) {
      const r = readRepoUrl(`https://h/${repo}`);
      expect(r, repo).toMatchObject({ repo, path: repo });
      expect(pathCovers("a", r?.path ?? null), repo).toBe(true);
      expect([credentialScope(all, r!), credentialScope(all, r!, "a")], repo).toEqual([null, "a"]);
    }
  });

  it("the folder of a clone: the last segment, never hidden", () => {
    for (const [repo, folder] of [
      ["acme/api", "api"],
      ["acme/.github", "github"],
      ["g/sub/..x", "x"],
      ["", ""],
    ] as const)
      expect(cloneFolder(repo), repo).toBe(folder);
  });

  it("server alone, server and path, web or SSH address", () => {
    for (const [typed, host, path] of [
      ["GitHub.com", "github.com", ""],
      [" forge.lan:3000/Team/Repo.git ", "forge.lan:3000", "Team/Repo"],
      ["https://u:p@Forge.lan/Team", "forge.lan", "Team"],
      ["git@github.com:Acme/API.git", "github.com", "Acme/API"],
      ["ssh://git@forge.lan:2222/acme/api.git", "forge.lan", "acme/api"],
    ] as const)
      expect(readScope(typed), typed).toEqual({ host, path });
    for (const typed of ["", "/", "git hub.com", "github.com/a b", "github.com/a/../b"])
      expect(readScope(typed), typed).toBeNull();
  });

  it("an SSH address gives the web one of the same repository, another text is left as it is", () => {
    expect(webAddress("git@h:o/r.git")).toBe("https://h/o/r.git");
    expect(webAddress("git@h:/o/r")).toBe("https://h/o/r");
    expect(webAddress("ssh://h/o/r")).toBe("https://h/o/r");
    for (const text of ["https://u@h:80/o/r", "forge.lan:3000/o/r", "h", ""])
      expect(webAddress(text)).toBe(text);
  });
});

describe("servers and forges", () => {
  it("a server of the local network: a short or internal name, a private address, whatever its port", () => {
    for (const host of [
      ...["localhost:3000", "gitea", "forge.lan", "Git.CORP:8443", "a.home", "x.intranet", " git.local "],
      ...[
        "127.0.0.1",
        "10.2.3.4",
        "192.168.50.20:3000",
        "172.20.0.1",
        "169.254.1.2",
        "100.64.0.1",
        "0.0.0.0",
      ],
      ...["[::1]:3000", "[fd00::1]", "[fe80::1]:80"],
    ])
      expect(isLocalServer(host), host).toBe(true);
    for (const host of [
      ...["", "github.com", "git.example.org:8443", "lan.example.org", "10.example.org", "2130706433"],
      ...["8.8.8.8", "172.32.0.1", "100.128.0.1", "192.169.0.1", "[2001:db8::1]", "10.1", "10.0.0.1.org"],
      ...["0x7f.1", "fd00::1"],
    ])
      expect(isLocalServer(host), host).toBe(false);
  });

  it("the default port of the scheme, or of either one, is not part of a server", () => {
    expect(serverKey("H:443", "https")).toBe("h");
    expect(serverKey("h:443", "http")).toBe("h:443");
    expect([serverKey("h:80"), serverKey("h:443"), serverKey("h:8443")]).toEqual(["h", "h", "h:8443"]);
  });

  it("a public name tells its forge, whose API has a usual address", () => {
    expect(
      ["GitHub.com", "gitlab.com", "my-gitlab.lan", "bitbucket.org", "git.lan"].map(forgeOfHost),
    ).toEqual(["github", "gitlab", "gitlab", "bitbucket-cloud", null]);
    const api = (type: string, host: string): string => forgeApi(type, { scheme: "http", host });
    expect(api("github", "github.com")).toBe("https://api.github.com");
    expect(api("bitbucket-cloud", "bitbucket.org")).toBe("https://api.bitbucket.org/2.0");
    expect(["github", "gitlab", "gitea", "bitbucket-server", "generic"].map((t) => api(t, "h:81"))).toEqual([
      "http://h:81/api/v3",
      "http://h:81/api/v4",
      "http://h:81/api/v1",
      "http://h:81/rest/api/1.0",
      "",
    ]);
  });
});

describe("account of a repository", () => {
  const account = (id: number, host: string, path: string | null, provider_type = "github") => ({
    id,
    host,
    path,
    provider_type,
  });
  const covering = (accounts: (AccountScope & { id: number })[], url: string): number | undefined =>
    coveringAccount(accounts, readRepoUrl(url)!)?.id;

  it("a path covers itself and what is below it, on a segment boundary", () => {
    for (const [scope, path, expected] of [
      ["", "acme/api", true],
      ["", null, true],
      ["acme", "acme/api", true],
      ["acme/api", "acme/api", true],
      ["acme", "acme-corp/api", false],
      ["acme/api", "acme", false],
      ["acme", "Acme/api", false],
      ["acme", null, false],
      ["acme", "", false],
    ] as const)
      expect(pathCovers(scope, path), JSON.stringify([scope, path])).toBe(expected);
    expect(pathForType("Acme/API", "gitea")).toBe("acme/api");
    expect(pathForType("Acme/API", "generic")).toBe("Acme/API");
  });

  it("the most precise of its server, in the case of its type; never one without a scope", () => {
    const all = [
      account(1, "github.com", ""),
      account(2, "github.com", "acme"),
      account(3, "github.com", "acme/api"),
      account(4, "github.com", null),
      account(5, "gitlab.com", "acme/api/more"),
    ];
    expect(covering(all, "https://github.com/Acme/API")).toBe(3);
    expect(covering(all, "https://github.com/acme/web")).toBe(2);
    expect(covering(all, "https://github.com/other/x")).toBe(1);
    expect(covering(all, "https://gitlab.com/acme/api")).toBeUndefined();
    expect(covering([account(4, "github.com", null)], "https://github.com/acme/api")).toBeUndefined();
    const generic = [account(1, "h", "", "generic"), account(2, "h", "Team/Repo", "generic")];
    expect(covering(generic, "https://h/Team/Repo")).toBe(2);
    expect(covering(generic, "https://h/team/repo")).toBe(1);
  });

  it("the default port is the one of the address; a repository at the root of its server is covered", () => {
    expect(covering([account(1, "github.com:443", "")], "https://github.com/a/b")).toBe(1);
    expect(covering([account(1, "github.com", "")], "HTTPS://github.com:443/a/b")).toBe(1);
    expect(covering([account(1, "h:443", "")], "http://h/a/b")).toBeUndefined();
    expect(covering([account(1, "h", "", "generic")], "https://h/project.git")).toBe(1);
  });

  it("a path that cannot be compared has an account only when none of its server is limited to a path", () => {
    expect(covering([account(1, "h", "")], "https://h/a//b")).toBe(1);
    expect(covering([account(1, "h", ""), account(2, "h", "acme")], "https://h/a//b")).toBeUndefined();
  });
});

describe("scope of typed credentials", () => {
  const taken = (...paths: (string | null)[]): AccountScope[] =>
    paths.map((path) => ({ host: "h", path, provider_type: "gitea" }));
  const scope = (accounts: AccountScope[], repo: string, requested?: string | null): string | null =>
    credentialScope(accounts, readRepoUrl(`https://h/${repo}`)!, requested);

  it("the whole server when no account covers the repository, else the path of that account, else its parent", () => {
    expect(scope([], "acme/api")).toBe("");
    expect(scope(taken(null), "acme/api")).toBe("");
    expect(scope([{ host: "other", path: "" }], "acme/api")).toBe("");
    expect(scope(taken(""), "Acme/API")).toBe("Acme");
    expect(scope(taken(""), "g/sub/repo")).toBe("g/sub");
    expect(scope(taken("", "acme"), "Acme/web")).toBe("Acme");
    expect(scope(taken(""), "project")).toBe("project");
  });

  it("the requested one, in the case of the address; nowhere when it does not cover the repository", () => {
    const all = taken("", "acme", "acme/api");
    expect(scope(all, "acme/web", "")).toBe("");
    expect(scope(all, "Acme/Web", "acme/web.git")).toBe("Acme/Web");
    for (const other of ["elsewhere", "acme/api", "a b"])
      expect(scope(all, "acme/web", other), other).toBeNull();
  });

  it("a path that cannot be compared: the whole server if it has no account, never in place of one", () => {
    for (const none of [taken(null), [{ host: "other", path: "" }]]) expect(scope(none, "a//b")).toBe("");
    for (const some of [taken("acme"), taken(""), taken("", "acme")]) expect(scope(some, "a//b")).toBeNull();
    expect(scope(taken(""), "a//b", "acme")).toBeNull();
    expect(scope(taken(""), "a//b", "")).toBe("");
  });
});
