// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-clone.test.ts — clone, fetch, files and messages of the Git panel and of the agent's tools, with a real git and real upstreams. */
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo, Server, Socket } from "node:net";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { networkApproval, setNetworkApproval } from "@elpis/sandbox";
import type { AskedDestination } from "@elpis/sandbox";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GitResult } from "../src/files";
import { failureText, gitSettings } from "../src/git/repo";
import { gitClone } from "../src/mcp/git/clone";
import type { GitAccount } from "../src/mcp/git/common";
import type { GitActionArguments } from "../src/mcp/git/git-arguments-schema";
import { PYTHON } from "./files/aides";
import { git, JETON } from "./files/amont-git";
import {
  agentAccount,
  agentAction,
  agentQuery,
  cloneOf,
  commitFiles,
  headOf,
  LAN_ADDRESS,
  realHost,
  upstream,
  writeFile,
} from "./git-real-host";
import type { RealHost, Upstream } from "./git-real-host";

describe("the text of a failed git", () => {
  const failed = (stderr: string): string =>
    failureText(new GitResult({ returncode: 1, stdout: "unread", stderr }));

  it("a short one is whole; a long one keeps its beginning and its end", () => {
    expect(failed("  fatal: no\n")).toBe("fatal: no");
    const long = failed(`error: these files\n${"x.txt\n".repeat(500)}fatal: the cause`);
    expect([
      long.length <= 1000,
      long.startsWith("error: these files"),
      long.endsWith("fatal: the cause"),
    ]).toEqual([true, true, true]);
  });
});

describe.skipIf(!PYTHON || !LAN_ADDRESS)("clone, fetch and files", { timeout: 60_000 }, () => {
  let host: RealHost;
  let up: Upstream;
  let account: GitAccount;
  let p = "";

  beforeEach(async () => {
    host = await realHost();
    up = await upstream(host.root);
    account = agentAccount(host);
    p = path.join(host.work, "p");
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await up.close();
    await host.close();
  });

  const post = (route: string, data: Dict): Promise<{ status: number; body: Dict }> =>
    host.call("POST", route, { repo: "p", ...data });
  const get = async (route: string, data: Dict = {}): Promise<Dict> =>
    (await host.call("GET", route, { repo: "p", ...data })).body;
  const agentClone = (a: Dict = {}): Promise<Dict> =>
    gitClone(account, { url: up.url, into_path: "p", branch: "", ...a });
  const action = (a: Partial<GitActionArguments>): Promise<Dict> => agentAction(account, a);
  const remoteBranches = (): string[] =>
    git(p, "for-each-ref", "--format=%(refname:lstrip=3)", "refs/remotes/origin").split("\n").filter(Boolean);

  it("a failed clone says why and leaves nothing; an empty folder that was there stays", async () => {
    const url = up.url.replace("depot.git", "absent.git");
    const r = await host.call("POST", "clone", { url, dir: "p" });
    expect([r.status, String(r.body["detail"]).includes("not found"), existsSync(p)]).toEqual([
      400,
      true,
      false,
    ]);
    mkdirSync(p);
    expect((await host.call("POST", "clone", { url, dir: "p" })).status).toBe(400);
    expect(readdirSync(p)).toEqual([]);
    const a = await agentClone({ url, into_path: "q" });
    expect(a).toMatchObject({ ok: false, error: "clone_failed", credentialed: false });
    expect(String(a["fix"])).toMatch(/not found.*Private repo\?/su);
    expect(existsSync(path.join(host.work, "q"))).toBe(false);
  });

  describe("connections the user is asked about", () => {
    const before = networkApproval();
    const asked: AskedDestination[] = [];
    let refused = false;
    beforeEach(() => {
      asked.length = 0;
      refused = false;
      setNetworkApproval({ asks: () => true, approved: async (_uid, d) => (asked.push(d), !refused) });
    });
    afterEach(() => setNetworkApproval(before));

    it("each tool that joins a server is asked; refused, nothing is sent and the clone leaves nothing", async () => {
      const { hostname, port } = new URL(up.url);
      const server = { host: hostname, port: Number(port), local: true, by: "git", covered: false };
      refused = true;
      const requests = up.seen.length;
      const r = await agentClone();
      expect(r).toMatchObject({ ok: false, error: "not_approved" });
      expect(JSON.stringify(r)).toContain(hostname);
      expect([existsSync(p), up.seen.length, asked]).toEqual([false, requests, [server]]);
      refused = false;
      expect(await agentClone()).toMatchObject({ ok: true, path: "p" });
      refused = true;
      expect(await action({ action: "fetch" })).toMatchObject({ ok: false, error: "not_approved" });
      expect(asked).toEqual([server, server, server]);
    });

    it("the Git panel, where the user acts, asks nothing", async () => {
      refused = true;
      expect((await host.call("POST", "clone", { url: up.url, dir: "p" })).status).toBe(200);
      expect((await post("fetch", {})).status).toBe(200);
      expect(asked).toEqual([]);
    });
  });

  describe("a server that never answers", () => {
    let silent: Server;
    const held = new Set<Socket>();
    beforeEach(async () => {
      silent = createServer((s) => held.add(s.on("error", () => undefined)));
      await new Promise<void>((done) => silent.listen(0, LAN_ADDRESS ?? "", done));
      gitSettings.cloneTimeoutS = 1;
    });
    afterEach(async () => {
      gitSettings.cloneTimeoutS = 300;
      for (const s of held) s.destroy();
      await new Promise((done) => silent.close(done));
    });

    it("the clone is stopped, said, and leaves no half of a repository", async () => {
      const url = `http://${LAN_ADDRESS}:${(silent.address() as AddressInfo).port}/x.git`;
      const r = await host.call("POST", "clone", { url, dir: "p" });
      expect([r.status, r.body["detail"], existsSync(p)]).toEqual([504, "git clone: timed out", false]);
      const a = await agentClone({ url });
      expect([a["error"], existsSync(p)]).toEqual(["clone_failed", false]);
      expect(String(a["fix"])).toContain("git_action(action='clone') takes the last commits only");
    });
  });

  it("an empty repository whose server names no branch is cloned on main", async () => {
    git(path.dirname(up.bare), "init", "-q", "--bare", "-b", "odd", "empty.git");
    git(path.join(path.dirname(up.bare), "empty.git"), "config", "lsrefs.unborn", "ignore");
    const url = up.url.replace("depot.git", "empty.git");
    expect((await host.call("POST", "clone", { url, dir: "p" })).status).toBe(200);
    expect(git(p, "symbolic-ref", "--short", "HEAD").trim()).toBe("main");
  });

  it("the agent's clones have every branch, the one asked for checked out", async () => {
    const dev = up.publish("dev", { "d.txt": "d\n" });
    expect(await agentClone({ branch: "dev" })).toMatchObject({
      ok: true,
      path: "p",
      default_branch: "main",
    });
    expect([headOf(p), remoteBranches()]).toEqual([dev, ["HEAD", "dev", "main"]]);
    p = path.join(host.work, "q");
    const request = { action: "clone", repo: "q", target: up.url, branch: "dev" } as const;
    expect(await action({ ...request, dry_run: true })).toMatchObject({
      dry_run: true,
      would_create: "/work/q",
    });
    expect(existsSync(p)).toBe(false);
    expect(await action(request)).toMatchObject({ ok: true, path: "q" });
    expect([headOf(p), remoteBranches()]).toEqual([dev, ["HEAD", "dev", "main"]]);
    expect(await action(request)).toMatchObject({ ok: false, error: "repo_exists" });
  });

  it("files whose names git would quote are listed, compared, staged and discarded as they are", async () => {
    git(host.work, "init", "-q", "-b", "main", "p");
    const names = ["a b.txt", "a[1].txt", "a1.txt", 'guil"met.txt', "tab\there.txt", "é t.txt"];
    commitFiles(p, Object.fromEntries([...names, "old é.txt"].map((n) => [n, `${n}\n1\n2\n3\n`])), "one");
    for (const n of names) writeFile(p, n, `${n}\n1\n2\n3\n4\n`);
    git(p, "mv", "old é.txt", "new é.txt");
    writeFile(p, "un suivi.txt", "x\n");
    const listed = (list: unknown): string[] => (list as { path: string }[]).map((f) => f.path).sort();
    const before = await get("status");
    expect(before["staged"]).toEqual([{ path: "new é.txt", status: "R", add: 0, del: 0 }]);
    expect(listed(before["modified"])).toEqual(names.toSorted());
    expect((before["modified"] as Dict[]).every((f) => f["add"] === 1 && f["del"] === 0)).toBe(true);
    expect(listed(before["untracked"])).toEqual(["un suivi.txt"]);
    // `a[1].txt` is that file, never the pattern that also matches `a1.txt`.
    const diff = String((await get("diff", { path: "a[1].txt" }))["diff"]);
    expect([diff.includes("a[1].txt"), diff.includes("a1.txt")]).toEqual([true, false]);
    expect((await post("stage", { paths: ["é t.txt", 'guil"met.txt'] })).status).toBe(200);
    expect((await post("discard", { paths: ["a[1].txt", "tab\there.txt"] })).status).toBe(200);
    const after = await get("status");
    expect(listed(after["staged"])).toEqual(['guil"met.txt', "new é.txt", "é t.txt"]);
    expect(listed(after["modified"])).toEqual(["a b.txt", "a1.txt"]);
    expect((await post("commit", { message: "two" })).status).toBe(200);
    const commit = await get("commit-diff", { hash: headOf(p) });
    expect(
      (commit["files"] as Dict[]).map((f) => `${String(f["status"])} ${String(f["path"])}`).sort(),
    ).toEqual(["A new é.txt", "D old é.txt", 'M guil"met.txt', "M é t.txt"]);
  });

  it("status: the branch, what it follows, and the commits each side has", async () => {
    git(host.work, "init", "-q", "-b", "main", "p");
    expect(await get("status")).toMatchObject({ branch: "main", ahead: 0, behind: 0, remote_url: "" });
    git(p, "fetch", "-q", up.bare, "+refs/heads/main:refs/remotes/origin/main");
    git(p, "remote", "add", "origin", up.url);
    git(p, "reset", "-q", "--hard", "origin/main");
    git(p, "branch", "-q", "--set-upstream-to=origin/main");
    commitFiles(p, { "mine.txt": "x\n" }, "mine");
    expect(await get("status")).toMatchObject({ branch: "main", ahead: 1, behind: 0, remote_url: up.url });
    git(p, "checkout", "-q", "--detach");
    expect(await get("status")).toMatchObject({ branch: "(detached HEAD)", ahead: 0, behind: 0 });
  });

  it("fetch: the followed remote is fetched whatever the others are, and each one left out is said", async () => {
    cloneOf(host, up);
    for (const [name, url] of [
      ["backup", "ssh://git@forge.lan/x.git"],
      ["dead", `http://${LAN_ADDRESS}:1/x.git`],
      ["two", up.url],
    ] as const)
      git(p, "remote", "add", name, url);
    git(p, "remote", "set-url", "--add", "two", "http://other.lan/x.git");
    const hash = up.publish("feat", { "f.txt": "f\n" });
    const r = await post("fetch", {});
    expect([r.status, git(p, "rev-parse", "origin/feat").trim()]).toEqual([200, hash]);
    const [backup, dead, two, ...rest] = r.body["skipped"] as Dict[];
    expect([backup, two, rest]).toEqual([
      { remote: "backup", reason: "scheme" },
      { remote: "two", reason: "urls" },
      [],
    ]);
    expect([dead?.["remote"], String(dead?.["reason"]).length > 10]).toEqual(["dead", true]);
  });

  it("fetch: typed credentials go to the followed remote alone; without them, its refusal is the answer", async () => {
    const closed = await upstream(path.join(host.root, "closed"), true);
    const other = await upstream(path.join(host.root, "other"), true);
    try {
      git(host.work, "clone", "-q", closed.bare, "p");
      git(p, "remote", "set-url", "origin", closed.url);
      git(p, "remote", "add", "another", other.url);
      const hash = closed.publish("feat", { "f.txt": "f\n" });
      const refused = await post("fetch", {});
      const detail = String(refused.body["detail"]);
      // The server that asks is named, not the relay of the sandbox.
      expect([refused.status, detail]).toEqual([
        400,
        expect.stringContaining(`'${new URL(closed.url).origin}'`),
      ]);
      expect(detail).not.toContain("127.0.0.1");
      const typed = { cred_user: "u", cred_token: JETON };
      // Typed for another server, for the same one in https, or for none: never sent.
      for (const cred_origin of [new URL(other.url).origin, "https://" + new URL(closed.url).host, undefined])
        expect((await post("fetch", { ...typed, cred_origin })).status, String(cred_origin)).toBe(400);
      expect(closed.seen.every(([, , authorization]) => !authorization)).toBe(true);
      const r = await post("fetch", { ...typed, cred_origin: new URL(closed.url).origin });
      expect([r.status, git(p, "rev-parse", "origin/feat").trim()]).toEqual([200, hash]);
      expect((r.body["skipped"] as Dict[]).map((s) => s["remote"])).toEqual(["another"]);
      expect(other.seen.length > 0 && other.seen.every(([, , authorization]) => !authorization)).toBe(true);
    } finally {
      await closed.close();
      await other.close();
    }
  });

  it("a remote branch can be compared, then merged", async () => {
    up.publish("feat", { "f é.txt": "f\n" });
    git(host.work, "clone", "-q", up.bare, "p");
    const preview = await get("merge-preview", { branch: "origin/feat" });
    expect(preview).toMatchObject({
      files: [{ path: "f é.txt", add: 1, del: 0 }],
      commits: [{ message: "on feat" }],
    });
    expect((await post("merge", { branch: "origin/feat" })).body).toMatchObject({
      ok: true,
      conflicts: false,
    });
    expect(existsSync(path.join(p, "f é.txt"))).toBe(true);
  });

  it("the agent's log, diff and show take a reference, never the file of the same name", async () => {
    git(host.work, "init", "-q", "-b", "main", "p");
    commitFiles(p, { "docs/a.txt": "a\n" }, "first");
    git(p, "branch", "docs");
    git(p, "branch", "feat/staged-files");
    commitFiles(p, { "b.txt": "b\n" }, "second");
    const query = (a: "log" | "show" | "diff", target: string): Promise<Dict> =>
      agentQuery(account, { action: a, target });
    const said = (r: Dict): string => JSON.stringify(r);
    expect(said(await query("log", "docs"))).toContain("first");
    expect(said(await query("log", "docs"))).not.toContain("second");
    expect(said(await query("show", "docs"))).toContain("first");
    expect(said(await query("diff", "feat/staged-files"))).toContain("b.txt");
    expect((await query("log", "b.txt"))["returncode"]).not.toBe(0);
    writeFile(p, "b.txt", "changed\n");
    git(p, "add", "b.txt");
    for (const word of ["staged", "--cached"])
      expect(said(await query("diff", word)), word).toContain("changed");
  });
});
