// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-agent-branches.test.ts — the agent's Git tools on a repository whose default branch has any name, with a real git and a real upstream: base of the work, protection, commit, submit, pull, state. */
import path from "node:path";

import type { Dict } from "@elpis/common";
import { networkApproval, setNetworkApproval } from "@elpis/sandbox";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GitAccount } from "../src/mcp/git/common";
import type { GitActionArguments } from "../src/mcp/git/git-arguments-schema";
import { gitAbandon, gitCommit, gitInspect, gitStartWork, gitSubmit } from "../src/mcp/git/work";
import type { PrPort } from "../src/mcp/git/work";
import { PYTHON } from "./files/aides";
import { git } from "./files/amont-git";
import {
  agentAccount,
  agentAction,
  cloneOf,
  commitFiles,
  headOf,
  LAN_ADDRESS,
  readFile,
  realHost,
  upstream,
  writeFile,
} from "./git-real-host";
import type { RealHost, Upstream } from "./git-real-host";

describe.skipIf(!PYTHON || !LAN_ADDRESS)("branches of the agent", { timeout: 60_000 }, () => {
  let host: RealHost;
  let up: Upstream;
  let account: GitAccount;
  let p = "";

  /** Upstream whose default branch is `stable`, with a commit. */
  beforeEach(async () => {
    host = await realHost();
    up = await upstream(host.root);
    git(up.bare, "branch", "-m", "main", "stable");
    git(up.bare, "symbolic-ref", "HEAD", "refs/heads/stable");
    p = path.join(host.work, "p");
    account = agentAccount(host);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await up.close();
    await host.close();
  });

  const clone = (...options: string[]): string => cloneOf(host, up, "p", ...options);
  const start = (a: { repo?: string; branch_intent?: string; base?: string } = {}): Promise<Dict> =>
    gitStartWork(account, { repo: "p", branch_intent: "fix-it", base: "", ...a });
  const inspect = (): Promise<Dict> => gitInspect(account, { repo: "p" });
  const action = (a: Partial<GitActionArguments>): Promise<Dict> => agentAction(account, a);
  const current = (): string => git(p, "branch", "--show-current").trim();
  const tip = (ref: string): string => git(p, "rev-parse", ref).trim();

  it("work starts from the default branch of the remote as it is now, whatever its name; the local one does not move", async () => {
    clone();
    const before = headOf(p);
    const now = up.publish("stable", { "b.txt": "b\n" });
    const r = await start();
    expect(r).toMatchObject({ ok: true, base: "stable", base_sha: now.slice(0, 8), pull: "ok", ready: true });
    expect(current()).toMatch(/^agent\/fix-it-[0-9a-f]{8}$/u);
    expect([headOf(p), tip("stable")]).toEqual([now, before]);
    expect(git(p, "for-each-ref", "--format=%(upstream)", `refs/heads/${current()}`).trim()).toBe("");
    expect(await start()).toMatchObject({ ok: true, reused: true, branch: current() });
  });

  it("uncommitted changes come along; one the base would overwrite is refused, and nothing moves", async () => {
    clone();
    up.publish("stable", { "b.txt": "b\n" });
    writeFile(p, "mine.txt", "mine\n");
    expect(await start()).toMatchObject({ ok: true });
    expect([readFile(p, "mine.txt"), readFile(p, "b.txt")]).toEqual(["mine\n", "b\n"]);
    git(p, "switch", "-q", "stable");
    writeFile(p, "b.txt", "mine\n");
    expect(await start({ branch_intent: "other" })).toMatchObject({
      ok: false,
      error: "create_branch_failed",
    });
    expect([current(), readFile(p, "b.txt")]).toEqual(["stable", "mine\n"]);
  });

  it("a local base with commits that origin does not have: kept, and said", async () => {
    clone();
    const local = commitFiles(p, { "local.txt": "local\n" }, "local");
    up.publish("stable", { "b.txt": "b\n" });
    expect((await start())["pull"]).toBe(
      "ok; started from the local stable, which has commits that origin does not",
    );
    expect(headOf(p)).toBe(local);
  });

  it("a base named with its remote, that two remotes have and that does not exist here", async () => {
    clone();
    git(p, "remote", "add", "fork", up.url);
    git(p, "fetch", "-q", up.bare, "+refs/heads/*:refs/remotes/fork/*");
    git(p, "switch", "-q", "--detach");
    git(p, "branch", "-q", "-D", "stable");
    expect(await start({ base: "origin/stable" })).toMatchObject({ ok: true, base: "stable", pull: "ok" });
  });

  it("a single-branch clone: the remote is asked for its default branch, which is then known", async () => {
    const dev = up.publish("dev", { "d.txt": "d\n" });
    clone("--branch", "dev", "--single-branch");
    expect([headOf(p), (await inspect())["default_branch"]]).toEqual([dev, null]);
    expect(await start()).toMatchObject({ ok: true, base: "stable", pull: "ok" });
    expect([readFile(p, "d.txt"), (await inspect())["default_branch"]]).toEqual([null, "stable"]);
  });

  it("a new repository whose remote has commits starts from them", async () => {
    git(host.work, "init", "-q", "-b", "main", "p");
    git(p, "remote", "add", "origin", up.url);
    expect(await start()).toMatchObject({ ok: true, base: "stable" });
    expect(readFile(p, "a.txt")).toBe("a\n");
  });

  it("no commit, or no known default branch: refused with what to do; a base given is then taken", async () => {
    git(host.work, "init", "-q", "-b", "main", "p");
    expect(await start()).toMatchObject({ ok: false, error: "empty_repo" });
    expect(current()).toBe("main");
    commitFiles(p, { "a.txt": "a\n" }, "a");
    git(p, "branch", "-m", "odd");
    expect(await start()).toMatchObject({ ok: false, error: "base_unknown" });
    expect(await start({ base: "odd" })).toMatchObject({ ok: true, base: "odd" });
  });

  it("an unreachable remote does not prevent the work", async () => {
    clone();
    git(p, "remote", "set-url", "origin", `http://${LAN_ADDRESS}:1/x.git`);
    const r = await start();
    expect([r["ok"], r["base"], String(r["pull"]).startsWith("skipped (")]).toEqual([true, "stable", true]);
    git(p, "update-ref", "-d", "refs/remotes/origin/stable");
    git(p, "switch", "-q", "--detach");
    git(p, "branch", "-q", "-D", "stable");
    const none = await start({ base: "stable", branch_intent: "other" });
    expect([
      none["error"],
      /could not be taken from origin: Git relay: ./u.test(String(none["fix"])),
    ]).toEqual(["base_unavailable", true]);
  });

  it("the default branch is protected like the usual ones: nothing merged into it, another one is no base", async () => {
    up.publish("feat", { "d.txt": "d\n" });
    clone();
    expect(await action({ action: "merge", branch: "origin/feat" })).toMatchObject({
      ok: false,
      error: "protected_branch",
      branch: "stable",
    });
    expect(await start({ base: "feat" })).toMatchObject({ ok: false, error: "base_not_protected" });
  });

  it("commit then submit: the pull request targets the default branch; an unknown base pushes nothing", async () => {
    clone();
    await start();
    writeFile(p, "work.txt", "work\n");
    const c = await gitCommit(account, { repo: "p", message: "Work", scope: "auto", paths: [] });
    expect([c["ok"], String(c["next_step"]).includes("main")]).toEqual([true, false]);
    const bases: string[] = [];
    const port: PrPort = {
      openPr: async (_account, request) => {
        bases.push(request.base);
        return { outcome: "opened", pr_url: "http://forge/1", pr_number: 1 };
      },
    };
    const submit = (base: string): Promise<Dict> =>
      gitSubmit(account, port, { repo: "p", title: "Work", body: "", base, draft: false });
    expect(await submit("nowhere")).toMatchObject({ ok: false, error: "base_unavailable" });
    expect(git(up.bare, "branch", "--list", "agent/*").trim()).toBe("");
    for (const base of ["", "origin/stable"])
      expect(await submit(base)).toMatchObject({ ok: true, base: "stable", commits_pushed: 1 });
    expect(bases).toEqual(["stable", "stable"]);
  });

  it("the user is asked about the server by each tool, but a push, which its own rule asks about, covers that of their Git accounts", async () => {
    clone();
    const before = networkApproval();
    const covered: (boolean | undefined)[] = [];
    setNetworkApproval({ asks: () => true, approved: async (_uid, d) => (covered.push(d.covered), true) });
    const { host: server } = new URL(up.url);
    const known = agentAccount(host, {
      gitCredential: async () => ({ host: server, username: "alice", token: "t" }),
    });
    const port: PrPort = { openPr: async () => ({ outcome: "opened", pr_url: "http://forge/1" }) };
    /** Whether each connection of a push of `as` was covered. */
    const push = async (as: GitAccount, text: string): Promise<(boolean | undefined)[]> => {
      writeFile(p, "work.txt", text);
      await gitCommit(as, { repo: "p", message: "Work", scope: "auto", paths: [] });
      covered.length = 0;
      const r = await gitSubmit(as, port, { repo: "p", title: "Work", body: "", base: "", draft: false });
      expect(r).toMatchObject({ ok: true });
      return [...new Set(covered)];
    };
    try {
      for (const as of [account, known]) await gitInspect(as, { repo: "p" });
      await start();
      expect([...new Set(covered)]).toEqual([false]);
      expect(await push(known, "one\n")).toEqual([true]);
      expect(await push(account, "two\n")).toEqual([false]);
    } finally {
      setNetworkApproval(before);
    }
  });

  it("pulling from another remote takes its branch of the same name, not the one followed", async () => {
    clone();
    const fork = path.join(path.dirname(up.bare), "fork.git");
    git(path.dirname(up.bare), "clone", "-q", "--bare", up.bare, "fork.git");
    const hash = up.publish("stable", { "fork.txt": "fork\n" }, fork);
    git(p, "remote", "add", "fork", up.url.replace("depot.git", "fork.git"));
    expect(await action({ action: "pull", target: "fork" })).toMatchObject({ ok: true, returncode: 0 });
    expect(headOf(p)).toBe(hash);
  });

  it("on a branch that follows a local one: that one is merged, and a named branch comes from origin", async () => {
    up.publish("feat", { "d.txt": "d\n" });
    clone();
    git(p, "branch", "-q", "--track", "topic", "stable");
    const local = commitFiles(p, { "local.txt": "local\n" }, "local");
    git(p, "switch", "-q", "topic");
    expect(await action({ action: "pull" })).toMatchObject({ ok: true, returncode: 0 });
    expect(headOf(p)).toBe(local);
    const named = await action({ action: "pull", branch: "feat", strategy: "merge" });
    expect([named["returncode"], readFile(p, "d.txt")]).toEqual([0, "d\n"]);
  });

  it("before the first commit: the remote's branch of the same name is pulled, no other into a protected one", async () => {
    git(host.work, "init", "-q", "-b", "main", "p");
    git(p, "remote", "add", "origin", up.url);
    expect(await action({ action: "pull", branch: "stable" })).toMatchObject({ error: "protected_branch" });
    git(p, "symbolic-ref", "HEAD", "refs/heads/stable");
    expect(await action({ action: "pull" })).toMatchObject({ ok: true, returncode: 0 });
    expect([current(), readFile(p, "a.txt")]).toEqual(["stable", "a\n"]);
  });

  it("state: counts, renames and odd names; nothing said of a branch that follows none", async () => {
    clone();
    commitFiles(p, { "one.txt": "one\n" }, "one");
    git(p, "mv", "a.txt", "é a.txt");
    writeFile(p, "one.txt", "two\n");
    writeFile(p, 'new "file".txt', "new\n");
    expect(await inspect()).toMatchObject({
      ...{ ok: true, branch: "stable", default_branch: "stable", is_protected_branch: true },
      ...{ upstream: "origin/stable", ahead: 1, behind: 0 },
      dirty: {
        staged: 1,
        unstaged: 1,
        untracked: 1,
        files: [
          { xy: " M", path: "one.txt" },
          { xy: "R ", path: "é a.txt" },
          { xy: "??", path: 'new "file".txt' },
        ],
      },
    });
    await start();
    expect(await inspect()).toMatchObject({
      ...{ is_agent_branch: true, upstream: null, ahead: null, behind: null },
      dirty: { staged: 1, unstaged: 1, untracked: 1 },
    });
  });

  it("the default branch renamed on the server: work starts from the new one, and the pull request targets it", async () => {
    clone();
    git(up.bare, "branch", "-m", "stable", "next");
    git(up.bare, "symbolic-ref", "HEAD", "refs/heads/next");
    const now = up.publish("next", { "b.txt": "b\n" });
    expect(await start()).toMatchObject({ ok: true, base: "next", pull: "ok" });
    expect(headOf(p)).toBe(now);
    writeFile(p, "work.txt", "work\n");
    await gitCommit(account, { repo: "p", message: "Work", scope: "auto", paths: [] });
    const bases: string[] = [];
    const pr: PrPort = {
      openPr: async (_account, request) => {
        bases.push(request.base);
        return { outcome: "opened", pr_url: "http://forge/1" };
      },
    };
    await gitSubmit(account, pr, { repo: "p", title: "Work", body: "", base: "", draft: false });
    expect(bases).toEqual(["next"]);
  });

  it.each<[string, () => string]>([
    [
      "a single-branch clone",
      () => {
        up.publish("dev", { "d.txt": "d\n" });
        clone("--branch", "dev", "--single-branch");
        return "p";
      },
    ],
    [
      "two remotes that have it, no local branch",
      () => {
        up.publish("dev", { "d.txt": "d\n" });
        clone("--branch", "dev");
        git(p, "remote", "add", "fork", up.url);
        git(p, "fetch", "-q", up.bare, "+refs/heads/*:refs/remotes/fork/*");
        return "p";
      },
    ],
    [
      "a worktree, its branch checked out in another one",
      () => {
        clone();
        git(p, "worktree", "add", "-q", "--detach", path.join(host.work, "w"));
        return "w";
      },
    ],
  ])("abandoning goes back to the base: %s", async (_case, setUp) => {
    const repo = setUp();
    const cwd = path.join(host.work, repo);
    expect(await start({ repo })).toMatchObject({ ok: true, base: "stable" });
    const base = headOf(cwd);
    writeFile(cwd, "a.txt", "work\n");
    writeFile(cwd, "new/work.txt", "work\n");
    const r = await gitAbandon(account, { repo, keep_branch: false });
    expect(r, JSON.stringify(r)).toMatchObject({ ok: true, returned_to: "stable" });
    expect([headOf(cwd), git(cwd, "status", "--porcelain"), readFile(cwd, "new/work.txt")]).toEqual([
      base,
      "",
      null,
    ]);
  });

  it("abandoning a branch without a commit of its own, the base having moved: nothing to save", async () => {
    clone();
    up.publish("stable", { "b.txt": "b\n" });
    expect(await start()).toMatchObject({ ok: true, pull: "ok" });
    const r = await gitAbandon(account, { repo: "p", keep_branch: false });
    expect(r).toMatchObject({ ok: true, saved: { changes: null, branch: null } });
  });

  it("abandoning saves the untracked files also when the repository's settings hide them", async () => {
    clone();
    git(p, "config", "status.showUntrackedFiles", "no");
    await start();
    writeFile(p, "new.txt", "new\n");
    const r = await gitAbandon(account, { repo: "p", keep_branch: false });
    const saved = (r["saved"] as { changes: { ref: string } | null }).changes;
    expect([r["ok"], readFile(p, "new.txt")]).toEqual([true, null]);
    expect(git(p, "show", `${saved?.ref}:new.txt`)).toBe("new\n");
  });

  it("an ignored file in the way of the base stays, starting or abandoning", async () => {
    clone();
    up.publish("stable", { ".env": "default\n" });
    writeFile(p, ".gitignore", ".env\n");
    writeFile(p, ".env", "my secrets\n");
    expect(await start()).toMatchObject({ ok: false, error: "create_branch_failed" });
    git(p, "switch", "-q", "-c", "agent/fix-it-00000000");
    git(p, "branch", "-q", "-D", "stable");
    const r = await gitAbandon(account, { repo: "p", keep_branch: false });
    expect(r).toMatchObject({ ok: false, error: "switch_base_failed" });
    expect(String(r["recover"])).toContain("git cherry-pick --no-commit");
    expect(readFile(p, ".env")).toBe("my secrets\n");
  });

  it("abandoning without a branch to go back to discards nothing", async () => {
    git(host.work, "init", "-q", "-b", "agent/x-1", "p");
    commitFiles(p, { "a.txt": "a\n" }, "a");
    writeFile(p, "a.txt", "mine\n");
    const r = await gitAbandon(account, { repo: "p", keep_branch: false });
    expect([r["error"], current(), readFile(p, "a.txt")]).toEqual(["base_unknown", "agent/x-1", "mine\n"]);
  });
});
