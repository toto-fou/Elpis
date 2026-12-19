// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-odd-cases.test.ts — repositories in unusual states, with a real git and a real upstream: what the Git panel shows and does of them, and what the agent's tools make of odd names, of an empty merge, of a close branch name. */
import { rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { gitAction } from "../src/mcp/git/action";
import { gitClone } from "../src/mcp/git/clone";
import type { GitAccount } from "../src/mcp/git/common";
import { gitQuery } from "../src/mcp/git/query";
import { AgentError } from "../src/files";
import { ensureConfig } from "../src/mcp/git/common";
import { gitCommit, gitInspect, gitStartWork } from "../src/mcp/git/work";
import { PYTHON } from "./files/aides";
import { git } from "./files/amont-git";
import {
  agentAccount,
  commitFiles,
  headOf,
  LAN_ADDRESS,
  readFile,
  realHost,
  upstream,
  writeFile,
} from "./git-real-host";
import type { RealHost, Upstream } from "./git-real-host";

describe.skipIf(!PYTHON || !LAN_ADDRESS)("unusual repositories", { timeout: 60_000 }, () => {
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

  /** Clone of the upstream, then reached through the relay. */
  function clone(): void {
    git(host.work, "clone", "-q", up.bare, "p");
    git(p, "remote", "set-url", "origin", up.url);
  }
  const post = (route: string, data: Dict = {}) => host.call("POST", route, { repo: "p", ...data });
  const get = (route: string, data: Dict = {}) => host.call("GET", route, { repo: "p", ...data });
  const config = (key: string): string => git(p, "config", "--local", "--get", key).trim();
  const action = (a: {
    action: string;
    branch?: string;
    paths?: string[];
    strategy?: string;
  }): Promise<Dict> =>
    gitAction(account, {
      ...{ repo: "p", branch: "", paths: [], create: false, message: "", target: "", strategy: "" },
      dry_run: false,
      ...a,
    });

  describe("in the panel", () => {
    it("status: a file that became a link is changed, one announced without its content is new", async () => {
      clone();
      rmSync(path.join(p, "a.txt"));
      symlinkSync("b.txt", path.join(p, "a.txt"));
      writeFile(p, "b.txt", "b\n");
      git(p, "add", "-N", "b.txt");
      expect((await get("status")).body).toMatchObject({
        ...{ staged: [], modified: [{ path: "a.txt", status: "M" }], untracked: [{ path: "b.txt" }] },
      });
      git(p, "add", "a.txt");
      expect((await get("status")).body).toMatchObject({ staged: [{ path: "a.txt", status: "M" }] });
    });

    it("a state or a history that cannot be read is a failure, not an empty repository", async () => {
      git(host.work, "init", "-q", "-b", "main", "p");
      expect((await get("log")).body).toEqual({ commits: [] });
      commitFiles(p, { "a.txt": "a\n" }, "a");
      writeFileSync(path.join(p, ".git/refs/heads/main"), `${"0".repeat(39)}1\n`);
      expect((await get("log")).status).toBe(500);
      writeFileSync(path.join(p, ".git/index"), "broken");
      expect((await get("status")).status).toBe(500);
    });

    it("the address shown and set is the one of the only remote, whatever its name; one with credentials is refused", async () => {
      git(host.work, "init", "-q", "-b", "main", "p");
      expect((await post("fetch")).body).toEqual({ detail: "No remote repository: set its address first" });
      const set = async (url: string): Promise<number> => (await post("remote", { url })).status;
      expect(await set(up.url.replace("http://", "http://u:secret@"))).toBe(403);
      expect(git(p, "remote")).toBe("");
      expect(await set(up.url)).toBe(200);
      expect(config("remote.origin.url")).toBe(up.url);
      git(p, "remote", "rename", "origin", "up");
      git(p, "remote", "set-url", "up", "https://elsewhere.lan/x.git");
      expect(await set(up.url)).toBe(200);
      expect(git(p, "remote", "-v").trim().split("\n")).toEqual([
        `up\t${up.url} (fetch)`,
        `up\t${up.url} (push)`,
      ]);
      expect((await get("status")).body["remote_url"]).toBe(up.url);
    });

    it("a repository is created where its answer says, and none under a hidden name", async () => {
      expect((await host.call("POST", "init", { dir: `${host.work}/x/../q/` })).body).toMatchObject({
        repo: "q",
      });
      expect((await get("status", { repo: "q" })).body["is_repo"]).toBe(true);
      expect((await host.call("POST", "clone", { url: up.url, dir: ".hidden" })).status).toBe(400);
      symlinkSync("depot.git", path.join(path.dirname(up.bare), ".github.git"));
      const url = up.url.replace("depot.git", ".github.git");
      expect((await host.call("POST", "clone", { url })).body).toMatchObject({ repo: "github" });
    });

    it("a push with nothing new still follows the branch; a tag of the same name is left alone", async () => {
      clone();
      git(p, "switch", "-q", "-c", "v1", "--no-track");
      git(p, "push", "-q", up.bare, "v1");
      git(p, "tag", "v1");
      expect((await post("push")).status).toBe(200);
      expect(config("branch.v1.merge")).toBe("refs/heads/v1");
      const mine = commitFiles(p, { "b.txt": "b\n" }, "b");
      expect((await post("push", { branch: "v1" })).status).toBe(200);
      expect(git(up.bare, "rev-parse", "refs/heads/v1").trim()).toBe(mine);
      expect(git(up.bare, "tag").trim()).toBe("");
    });

    it("forcing over commits never fetched is refused and says why; once fetched, it goes", async () => {
      clone();
      const theirs = up.publish("main", { "theirs.txt": "t\n" });
      const mine = commitFiles(p, { "mine.txt": "m\n" }, "mine");
      expect(await post("push", { force: true })).toEqual({
        status: 409,
        body: { detail: "The remote branch has commits you have not fetched: forcing would lose them" },
      });
      expect(git(up.bare, "rev-parse", "main").trim()).toBe(theirs);
      expect((await post("fetch")).status).toBe(200);
      expect((await post("push", { force: true })).status).toBe(200);
      expect(git(up.bare, "rev-parse", "main").trim()).toBe(mine);
    });

    it("a branch the clone does not follow: forcing is refused, and how to follow it is said", async () => {
      up.publish("feature", { "f.txt": "f\n" });
      git(host.work, "clone", "-q", "--single-branch", up.bare, "p");
      git(p, "remote", "set-url", "origin", up.url);
      git(p, "switch", "-q", "-c", "feature");
      const mine = commitFiles(p, { "mine.txt": "m\n" }, "mine");
      const refused = await post("push", { force: true, branch: "feature" });
      const command = /run "git ([^"]+)"/u.exec(String(refused.body["detail"]))?.[1] ?? "";
      expect([refused.status, command]).toEqual([409, "remote set-branches --add origin feature"]);
      git(p, ...command.split(" "));
      expect((await post("fetch")).status).toBe(200);
      expect((await post("push", { force: true, branch: "feature" })).status).toBe(200);
      expect(git(up.bare, "rev-parse", "feature").trim()).toBe(mine);
    });

    it("a branch that has the name of a tag: the branch is the one compared, merged and rebased on", async () => {
      clone();
      git(p, "tag", "v1");
      git(p, "switch", "-q", "-c", "v1");
      const tip = commitFiles(p, { "v1.txt": "v1\n" }, "on the branch");
      git(p, "switch", "-q", "main");
      expect((await get("merge-preview", { branch: "v1" })).body).toMatchObject({
        ...{ branch: "v1", commits: [{ message: "on the branch" }], files: [{ path: "v1.txt" }] },
      });
      expect((await post("rebase", { branch: "v1" })).body).toMatchObject({ ok: true });
      expect(headOf(p)).toBe(tip);
      git(p, "reset", "-q", "--hard", "HEAD~1");
      expect((await post("merge", { branch: "v1" })).body).toMatchObject({ ok: true });
      expect(headOf(p)).toBe(tip);
      expect((await get("merge-preview", { branch: "absent" })).status).toBe(400);
    });
  });

  describe("for the agent", () => {
    it("files in conflict are named as they are, after a merge and in a query", async () => {
      clone();
      const names = ["é t.txt", 'q"uote.txt'];
      const all = (text: string): Record<string, string> => Object.fromEntries(names.map((n) => [n, text]));
      commitFiles(p, all("base\n"), "base");
      git(p, "switch", "-q", "-c", "side");
      commitFiles(p, all("side\n"), "side");
      git(p, "switch", "-q", "-c", "agent/x", "main");
      commitFiles(p, all("mine\n"), "mine");
      const r = await action({ action: "merge", branch: "side", strategy: "no-ff" });
      expect(r, JSON.stringify(r)).toMatchObject({ ok: false, conflicts: [...names].sort() });
      const query = { repo: "p", action: "conflicts", target: "", target2: "", pattern: "" };
      const numbers = { max_count: 20, ignore_case: false, start_line: 1, max_lines: 100 };
      expect(JSON.stringify(await gitQuery(account, { ...query, ...numbers }))).toContain("é t.txt");
      // Resolved with one's own side: nothing differs, and the merge still has to be finished.
      for (const n of names) writeFile(p, n, "mine\n");
      const c = await gitCommit(account, { repo: "p", message: "Merge side", scope: "auto", paths: [] });
      expect(c, JSON.stringify(c)).toMatchObject({ ok: true });
      expect(git(p, "log", "-1", "--format=%P").trim().split(" ")).toHaveLength(2);
      expect(
        await gitCommit(account, { repo: "p", message: "Again", scope: "auto", paths: [] }),
      ).toMatchObject({
        ok: false,
      });
    });

    it("brackets are part of a name: `[id].txt` is that file, not `i.txt`; a star still selects", async () => {
      clone();
      commitFiles(p, { "app/[id].txt": "1\n", "app/i.txt": "1\n" }, "base");
      for (const f of ["app/[id].txt", "app/i.txt"]) writeFile(p, f, "2\n");
      const staged = (): string[] => git(p, "diff", "--cached", "--name-only").split("\n").filter(Boolean);
      expect(await action({ action: "stage", paths: ["app/[id].txt"] })).toMatchObject({ ok: true });
      expect(staged()).toEqual(["app/[id].txt"]);
      await action({ action: "unstage", paths: ["app/[id].txt"] });
      expect(await action({ action: "restore", paths: ["app/[id].txt"] })).toMatchObject({ ok: true });
      expect(["app/[id].txt", "app/i.txt"].map((f) => readFile(p, f))).toEqual(["1\n", "2\n"]);
      writeFile(p, "app/[id].txt", "3\n");
      await action({ action: "stage", paths: ["app/*.txt"] });
      expect(staged()).toEqual(["app/[id].txt", "app/i.txt"]);
    });

    it("the branch of another work, whose name begins the same, is not taken again", async () => {
      clone();
      const start = (branch_intent: string): Promise<Dict> =>
        gitStartWork(account, { repo: "p", branch_intent, base: "" });
      const long = String((await start("fix-login-validation"))["branch"]);
      const short = await start("fix-login");
      expect(short["reused"]).not.toBe(true);
      expect(String(short["branch"])).toMatch(/^agent\/fix-login-[0-9a-f]{8}$/u);
      expect(await start("fix-login")).toMatchObject({ reused: true, branch: short["branch"] });
      git(p, "switch", "-q", long);
      expect(await start("fix-login-validation")).toMatchObject({ reused: true, branch: long });
    });

    it("the user's identity stays when the sandbox agent could not read it", async () => {
      clone();
      git(p, "config", "user.email", "me@corp");
      vi.spyOn(account.space, "git").mockRejectedValueOnce(new AgentError("unreachable", "down"));
      await ensureConfig(account, "p");
      expect(config("user.email")).toBe("me@corp");
      await ensureConfig(account, "p");
      expect([config("user.email"), config("user.name")]).toEqual(["me@corp", "alice (Elpis agent)"]);
    });

    it("a subject with a `|` and every remote are read whole", async () => {
      clone();
      commitFiles(p, { "b.txt": "b\n" }, "a | b | c");
      git(p, "remote", "add", "mirror", "https://h/with space.git");
      expect(await gitInspect(account, { repo: "p" })).toMatchObject({
        recent_commits: [{ subject: "a | b | c", author: "t" }, { subject: "a" }],
        remotes: [
          { name: "mirror", url: "https://h/with space.git" },
          { name: "origin", url: up.url },
        ],
      });
    });

    it("cloning a branch that does not exist: the advice is about the branch", async () => {
      const r = await gitClone(account, { url: up.url, into_path: "p", branch: "absent" });
      expect(r["ok"]).toBe(false);
      expect(String(r["fix"])).toMatch(
        / Pass a branch that exists there, or none to clone the default one\.$/u,
      );
    });
  });
});
