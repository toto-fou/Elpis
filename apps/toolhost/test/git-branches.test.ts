// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-branches.test.ts — branches of the Git panel on a real git and a real upstream, whatever its default branch: list, switch, first pull, pull without an upstream, remote of a push. */
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isBranchName } from "../src/git/branches";
import { PYTHON } from "./files/aides";
import { git } from "./files/amont-git";
import { commitFiles, headOf, LAN_ADDRESS, readFile, realHost, upstream, writeFile } from "./git-real-host";
import type { RealHost, Upstream } from "./git-real-host";

describe("branch names", () => {
  const NAMES = [
    ...[
      "main",
      "fix#12",
      "corrections-été",
      "日本",
      "a,b",
      "a@b",
      "a{b",
      "a]",
      "it's",
      '"q"',
      "$x",
      "x/HEAD",
    ],
    ...["refs/heads/x", "origin/main", "", "a b", "a..b", "a~1", "a^", "a:b", "a?", "a*", "a[", "a\\b", "/a"],
    ...[
      "a/",
      "a//b",
      ".a",
      "a/.b",
      "a.lock",
      "a.lock/b",
      "a.",
      "a/b.",
      "a@{b",
      "@{-1}",
      "HEAD",
      "-a",
      "--all",
    ],
    ...["a\tb", "a\nb", "a\u007f", "a.b", "a-", "a/-b"],
  ];
  it.each(NAMES)("%j: as git check-ref-format says", (name) => {
    const { status } = spawnSync("git", ["check-ref-format", "--branch", name], { cwd: tmpdir() });
    expect(isBranchName(name)).toBe(status === 0);
  });
  it("`@`, which names the current commit, is refused", () => {
    expect(isBranchName("@")).toBe(false);
  });
});

describe.skipIf(!PYTHON || !LAN_ADDRESS)("branches of the panel", { timeout: 60_000 }, () => {
  let host: RealHost;
  let up: Upstream;
  let p = "";

  /** Upstream whose default branch is `trunk`, with a commit. */
  beforeEach(async () => {
    host = await realHost();
    up = await upstream(host.root);
    git(up.bare, "branch", "-m", "main", "trunk");
    git(up.bare, "symbolic-ref", "HEAD", "refs/heads/trunk");
    p = path.join(host.work, "p");
  });
  afterEach(async () => {
    await up.close();
    await host.close();
  });

  const post = (route: string, data: Dict = {}) => host.call("POST", route, { repo: "p", ...data });
  const branches = async () => (await host.call("GET", "branches", { repo: "p" })).body;
  const followed = (branch: string): string =>
    git(p, "for-each-ref", "--format=%(upstream:lstrip=2)", `refs/heads/${branch}`).trim();
  const current = (): string => git(p, "branch", "--show-current").trim();
  const headsOf = (bare: string): string[] =>
    git(bare, "for-each-ref", "--format=%(refname:short)", "refs/heads").trim().split("\n");

  async function clone(): Promise<void> {
    const r = await host.call("POST", "clone", { url: up.url, dir: "p" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  }

  /** Clone made in the terminal; its upstream is then reached through the relay. */
  function cloneWith(...options: string[]): void {
    git(host.work, "clone", "-q", ...options, up.bare, "p");
    git(p, "remote", "set-url", git(p, "remote").trim(), up.url);
  }

  async function emptyRepo(): Promise<void> {
    expect((await host.call("POST", "init", { dir: "p" })).status).toBe(200);
    expect((await post("remote", { url: up.url })).status).toBe(200);
  }

  it("lists branches only: neither the remote's HEAD nor a detached one", async () => {
    for (const b of ["feat/x", "fix#12", "corrections-été"]) up.publish(b, { "b.txt": b });
    await clone();
    expect(git(p, "symbolic-ref", "refs/remotes/origin/HEAD").trim()).toBe("refs/remotes/origin/trunk");
    const remote = ["origin/corrections-été", "origin/feat/x", "origin/fix#12", "origin/trunk"];
    expect(await branches()).toEqual({ current: "trunk", local: ["trunk"], remote });
    git(p, "checkout", "-q", "--detach");
    expect(await branches()).toEqual({ current: "", local: ["trunk"], remote });
  });

  it("a new repository starts on main", async () => {
    await host.call("POST", "init", { dir: "p" });
    expect(await branches()).toEqual({ current: "main", local: [], remote: [] });
  });

  it("a remote branch is taken through the local one that follows it, created once", async () => {
    up.publish("feat/x", { "x.txt": "x\n" });
    up.publish("fix#12", { "y.txt": "y\n" });
    await clone();
    // The short name alone would be ambiguous.
    git(p, "tag", "origin/feat/x");
    for (const _ of [1, 2]) {
      const r = await post("checkout", { branch: "origin/feat/x", track: true });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect([current(), followed("feat/x"), readFile(p, "x.txt")]).toEqual([
        "feat/x",
        "origin/feat/x",
        "x\n",
      ]);
      expect((await post("checkout", { branch: "trunk" })).status).toBe(200);
    }
    expect((await post("checkout", { branch: "origin/fix#12", track: true })).status).toBe(200);
    expect(followed("fix#12")).toBe("origin/fix#12");
    const unknown = await post("checkout", { branch: "nowhere/x", track: true });
    expect([unknown.status, unknown.body["detail"]]).toEqual([400, "No remote for the branch nowhere/x"]);
  });

  it("the same branch on two remotes, one with a slash in its name", async () => {
    up.publish("dev", { "d.txt": "d\n" });
    await clone();
    git(p, "remote", "add", "team/forge", up.url);
    git(p, "fetch", "-q", up.bare, "+refs/heads/*:refs/remotes/team/forge/*");
    expect((await post("checkout", { branch: "team/forge/dev", track: true })).status).toBe(200);
    expect([current(), followed("dev")]).toEqual(["dev", "team/forge/dev"]);
  });

  it("a branch of one remote never opens the local one that follows another remote", async () => {
    up.publish("dev", { "origin.txt": "origin\n" });
    await clone();
    git(p, "update-ref", "refs/remotes/fork/dev", "refs/remotes/origin/dev");
    git(p, "config", "remote.fork.url", up.url);
    await post("checkout", { branch: "origin/dev", track: true });
    await post("checkout", { branch: "trunk" });
    const r = await post("checkout", { branch: "fork/dev", track: true });
    expect([r.status, String(r.body["detail"]).includes("'origin/dev'"), current()]).toEqual([
      409,
      true,
      "trunk",
    ]);
  });

  it("a branch that a single-branch clone does not follow opens, and is pulled", async () => {
    up.publish("dev", { "d.txt": "d\n" });
    cloneWith("--branch", "dev", "--single-branch");
    git(p, "fetch", "-q", up.bare, "+refs/heads/trunk:refs/remotes/origin/trunk");
    expect((await post("checkout", { branch: "origin/trunk", track: true })).status).toBe(200);
    const now = up.publish("trunk", { "t.txt": "t\n" });
    expect([(await post("pull")).status, current(), headOf(p)]).toEqual([200, "trunk", now]);
  });

  it("an ignored file in the way of a switch or of a first pull stays, and is named", async () => {
    up.publish("trunk", { ".env": "default\n" });
    await emptyRepo();
    writeFile(p, ".gitignore", ".env\n");
    writeFile(p, ".env", "my secrets\n");
    const refused = [await post("pull")];
    commitFiles(p, { ".gitignore": ".env\n" }, "ignored");
    refused.push(await post("checkout", { branch: "origin/trunk", track: true }));
    expect(refused.map((r) => [r.status, String(r.body["detail"]).includes(".env")])).toEqual([
      [400, true],
      [400, true],
    ]);
    expect([current(), readFile(p, ".env")]).toEqual(["main", "my secrets\n"]);
  });

  it("names any script allows are created, the others are refused", async () => {
    await clone();
    for (const name of ["corrections-été", "fix#12", "a,b"]) {
      expect((await post("checkout", { branch: name, create: true })).status, name).toBe(200);
      expect(current()).toBe(name);
    }
    for (const name of ["a b", "-x", "a..b", "@{-1}", "", "HEAD"])
      expect((await post("checkout", { branch: name, create: true })).status, name).toBe(400);
    expect(current()).toBe("a,b");
  });

  it("switching during a merge is refused, and the merge stays", async () => {
    await clone();
    git(p, "switch", "-q", "-c", "side");
    commitFiles(p, { "a.txt": "side\n" }, "side");
    git(p, "switch", "-q", "trunk");
    commitFiles(p, { "a.txt": "trunk\n" }, "trunk");
    await post("merge", { branch: "side" });
    writeFile(p, "a.txt", "trunk\n");
    await post("stage", { paths: ["a.txt"] });
    expect((await post("checkout", { branch: "side" })).status).toBe(400);
    expect((await host.call("GET", "status", { repo: "p" })).body).toMatchObject({
      branch: "trunk",
      operation: "merge",
    });
  });

  it("first pull of an empty repository: the default branch of the remote, whatever its name", async () => {
    await emptyRepo();
    writeFile(p, "mine.txt", "mine\n");
    const r = await post("pull");
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect([current(), followed("trunk"), readFile(p, "a.txt")]).toEqual(["trunk", "origin/trunk", "a\n"]);
    expect(readFile(p, "mine.txt")).toBe("mine\n");
    up.publish("trunk", { "b.txt": "b\n" });
    expect((await post("pull")).status).toBe(200);
    expect(readFile(p, "b.txt")).toBe("b\n");
  });

  it("first pull: a remote branch of the same name comes before the default one", async () => {
    up.publish("main", { "m.txt": "m\n" });
    await emptyRepo();
    expect((await post("pull")).status).toBe(200);
    expect([current(), followed("main"), readFile(p, "m.txt")]).toEqual(["main", "origin/main", "m\n"]);
  });

  it("first pull: a file that would be overwritten stays, and the refusal names it", async () => {
    await emptyRepo();
    writeFile(p, "a.txt", "mine\n");
    const r = await post("pull");
    expect([r.status, String(r.body["detail"]).includes("a.txt")]).toEqual([400, true]);
    expect(readFile(p, "a.txt")).toBe("mine\n");
  });

  it("first pull: staged files stay staged", async () => {
    await emptyRepo();
    writeFile(p, "mine.txt", "mine\n");
    await post("stage", { paths: ["mine.txt"] });
    expect((await post("pull")).status).toBe(200);
    expect(git(p, "status", "--porcelain").trim()).toBe("A  mine.txt");
  });

  it("first pull from an empty remote: nothing to take, said clearly", async () => {
    git(path.dirname(up.bare), "init", "-q", "--bare", "empty.git");
    await host.call("POST", "init", { dir: "p" });
    await post("remote", { url: up.url.replace("depot.git", "empty.git") });
    const r = await post("pull");
    expect([r.status, r.body["detail"]]).toEqual([400, "'origin' has no branch yet: commit, then push"]);
    expect((await post("push")).body["detail"]).toBe("Nothing to push yet: commit first");
  });

  it("first pull from a remote that has branches but no default one: said as such", async () => {
    git(up.bare, "branch", "-m", "trunk", "feature-x");
    git(up.bare, "symbolic-ref", "HEAD", "refs/heads/absent");
    await emptyRepo();
    const r = await post("pull");
    expect([r.status, r.body["detail"]]).toEqual([
      400,
      "'origin' has no default branch: switch to one of its branches",
    ]);
    expect((await post("checkout", { branch: "origin/feature-x", track: true })).status).toBe(200);
  });

  it("a branch without a commit, in a repository that has others, is not left by a pull", async () => {
    await clone();
    git(p, "switch", "-q", "--orphan", "pages");
    expect([(await post("pull")).status, current()]).toEqual([400, "pages"]);
  });

  it("a branch that has the name of a tag: the branch is pulled", async () => {
    up.publish("1.0", { "one.txt": "one\n" });
    git(up.bare, "tag", "1.0", "refs/heads/1.0");
    await clone();
    git(p, "switch", "-q", "-c", "1.0", "--no-track", "refs/remotes/origin/1.0");
    const now = up.publish("1.0", { "two.txt": "two\n" });
    expect([(await post("pull")).status, headOf(p)]).toEqual([200, now]);
  });

  it("the branch it follows is gone, here or on the remote: the pull says it", async () => {
    up.publish("dev", { "d.txt": "d\n" });
    await clone();
    await post("checkout", { branch: "origin/dev", track: true });
    git(up.bare, "branch", "-q", "-D", "dev");
    const remote = await post("pull");
    git(p, "branch", "-q", "base");
    git(p, "switch", "-q", "-c", "topic", "--track", "base");
    git(p, "branch", "-q", "-D", "base");
    const local = await post("pull");
    expect([remote, local].map((r) => [r.status, r.body["detail"]])).toEqual([
      [400, "The branch that 'dev' follows no longer exists on 'origin'"],
      [400, "The local branch that 'topic' follows no longer exists"],
    ]);
  });

  it("the only remote is used, whatever its name", async () => {
    cloneWith("-o", "github");
    await post("checkout", { branch: "new", create: true });
    commitFiles(p, { "n.txt": "n\n" }, "n");
    expect([(await post("push")).status, followed("new")]).toEqual([200, "github/new"]);
    git(p, "branch", "-q", "--unset-upstream", "new");
    expect([(await post("pull")).status, followed("new")]).toEqual([200, "github/new"]);
  });

  it("without an upstream: the remote's branch of the same name, followed from then on", async () => {
    await clone();
    git(p, "branch", "-q", "--unset-upstream");
    const hash = up.publish("trunk", { "b.txt": "b\n" });
    const r = await post("pull");
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect([headOf(p), followed("trunk")]).toEqual([hash, "origin/trunk"]);
  });

  it("without an upstream, stopped on conflicts: followed too", async () => {
    await clone();
    git(p, "branch", "-q", "--unset-upstream");
    up.publish("trunk", { "a.txt": "theirs\n" });
    commitFiles(p, { "a.txt": "mine\n" }, "mine");
    expect((await post("pull", { rebase: true })).body).toMatchObject({ conflicted_files: ["a.txt"] });
    expect((await post("merge-resolve", { strategy: "current" })).body).toMatchObject({ all_resolved: true });
    expect([current(), followed("trunk"), readFile(p, "a.txt")]).toEqual(["trunk", "origin/trunk", "mine\n"]);
  });

  it("a branch the remote does not have, or no longer has, and a detached HEAD: said clearly", async () => {
    up.publish("dev", { "d.txt": "d\n" });
    await clone();
    await post("checkout", { branch: "new", create: true });
    const missing = await post("pull");
    expect([missing.status, missing.body["detail"]]).toEqual([
      400,
      "No branch 'new' on 'origin' yet: push it first",
    ]);
    await post("checkout", { branch: "origin/dev", track: true });
    git(up.bare, "branch", "-q", "-D", "dev");
    git(p, "fetch", "-q", "--prune", up.bare, "+refs/heads/*:refs/remotes/origin/*");
    expect((await post("pull")).body["detail"]).toBe("No branch 'dev' on 'origin' yet: push it first");
    git(p, "checkout", "-q", "--detach");
    expect((await post("pull")).body["detail"]).toBe("Detached HEAD: switch to a branch to pull");
  });

  it("pushes where git would: the push remote of the branch, the default one, the followed one, else origin", async () => {
    await clone();
    const fork = path.join(path.dirname(up.bare), "fork.git");
    git(path.dirname(up.bare), "init", "-q", "--bare", "fork.git");
    git(p, "remote", "add", "fork", up.url.replace("depot.git", "fork.git"));
    const work = async (branch: string): Promise<string> => {
      const hash = commitFiles(p, { [`${branch}.txt`]: headOf(p) }, branch);
      const r = await post("push");
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return hash;
    };
    const at = (bare: string, branch: string): string => git(bare, "rev-parse", branch).trim();

    await post("checkout", { branch: "one", create: true });
    const one = await work("one");
    expect([at(up.bare, "one"), followed("one")]).toEqual([one, "origin/one"]);

    git(p, "config", "remote.pushDefault", "fork");
    await post("checkout", { branch: "two", create: true });
    const two = await work("two");
    expect([at(fork, "two"), headsOf(up.bare)]).toEqual([two, ["one", "trunk"]]);

    git(p, "config", "branch.two.pushRemote", "origin");
    const next = await work("two");
    expect([at(up.bare, "two"), at(fork, "two")]).toEqual([next, two]);

    git(p, "config", "--unset", "remote.pushDefault");
    await post("checkout", { branch: "trunk" });
    git(p, "branch", "-q", "-D", "two");
    await post("checkout", { branch: "fork/two", track: true });
    const last = await work("two");
    expect([at(fork, "two"), at(up.bare, "two")]).toEqual([last, next]);
  });
});
