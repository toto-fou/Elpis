// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-untracked-files.test.ts — files that git does not track, or ignores, are never lost by an action of the panel or of the agent's tools (real git, real sandbox agent, real upstream). */
import { lstatSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { gitAction } from "../src/mcp/git/action";
import { gitAbandon, gitStartWork } from "../src/mcp/git/work";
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
import type { RealHost } from "./git-real-host";

describe.skipIf(!PYTHON || !LAN_ADDRESS)("files git does not track", { timeout: 60_000 }, () => {
  let host: RealHost;
  let p = "";

  beforeEach(async () => {
    host = await realHost();
    p = path.join(host.work, "p");
    git(host.work, "init", "-q", "-b", "main", "p");
    commitFiles(p, { "a.txt": "a\n", config: "old\n", "d/one.txt": "1\n", ".gitignore": "*.key\n" }, "base");
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await host.close();
  });

  const post = (route: string, data: Dict = {}) => host.call("POST", route, { repo: "p", ...data });
  const action = (a: {
    action: string;
    branch?: string;
    paths?: string[];
    strategy?: string;
  }): Promise<Dict> =>
    gitAction(agentAccount(host), {
      ...{ repo: "p", branch: "", paths: [], create: false, message: "", target: "", strategy: "" },
      dry_run: false,
      ...a,
    });

  /** The tracked file `config` became a folder of new files, the folder `d` a new file. */
  function replaced(): void {
    rmSync(path.join(p, "config"));
    writeFile(p, "config/prod.yml", "prod\n");
    writeFile(p, "config/my.key", "key\n");
    rmSync(path.join(p, "d"), { recursive: true });
    writeFile(p, "d", "work\n");
  }
  const work = (): (string | null)[] => ["config/prod.yml", "config/my.key", "d"].map((f) => readFile(p, f));
  const INTACT = ["prod\n", "key\n", "work\n"];

  /** `app.key`, shared by a former commit (the branch `older`) then ignored, with other content on disk. */
  function stoppedTracking(): void {
    writeFile(p, "app.key", "shared\n");
    git(p, "add", "-f", "app.key");
    git(p, "commit", "-q", "-m", "tracked");
    git(p, "branch", "older");
    git(p, "rm", "-q", "--cached", "app.key");
    git(p, "commit", "-q", "-m", "untracked");
    writeFile(p, "app.key", "mine\n");
  }

  it("the panel discards no change in the place of which there is another file, and names it", async () => {
    replaced();
    writeFile(p, "a.txt", "changed\n");
    for (const [file, named] of [
      ["config", "config/my.key, config/prod.yml"],
      ["d/one.txt", "d"],
    ])
      expect(await post("discard", { paths: ["a.txt", file] })).toEqual({
        status: 409,
        body: {
          detail: `Git does not track these files and would overwrite them: ${named}. Move or rename them first.`,
        },
      });
    expect([...work(), readFile(p, "a.txt")]).toEqual([...INTACT, "changed\n"]);
    expect((await post("discard", { paths: ["a.txt"] })).status).toBe(200);
    expect(readFile(p, "a.txt")).toBe("a\n");
  });

  it("a file deleted, or replaced by an empty folder, comes back", async () => {
    rmSync(path.join(p, "config"));
    mkdirSync(path.join(p, "config"));
    rmSync(path.join(p, "d"), { recursive: true });
    expect((await post("discard", { paths: ["config", "d/one.txt"] })).status).toBe(200);
    expect(["config", "d/one.txt"].map((f) => readFile(p, f))).toEqual(["old\n", "1\n"]);
  });

  it("the panel's stash, which leaves new files out, refuses to take their place", async () => {
    replaced();
    expect(await post("stash")).toMatchObject({ status: 409 });
    expect(work()).toEqual(INTACT);
  });

  it("the agent: a restore refuses, also for a whole folder; a stash only for what it would not keep", async () => {
    replaced();
    for (const paths of [["config"], ["."]])
      expect(await action({ action: "restore", paths })).toMatchObject({
        ok: false,
        error: "would_overwrite",
      });
    expect(await action({ action: "stash" })).toMatchObject({ ok: false, files: ["config/my.key"] });
    expect(work()).toEqual(INTACT);
    rmSync(path.join(p, "config/my.key"));
    expect(await action({ action: "stash" })).toMatchObject({ ok: true });
    expect(readFile(p, "config")).toBe("old\n");
    const stashed = ["config/prod.yml", "d"].map((f) => git(p, "show", `stash@{0}^3:${f}`));
    expect(stashed).toEqual(["prod\n", "work\n"]);
  });

  it("abandoning a branch refuses to lose an ignored file, and nothing is discarded", async () => {
    const account = agentAccount(host);
    await gitStartWork(account, { repo: "p", branch_intent: "fix-it", base: "" });
    replaced();
    const r = await gitAbandon(account, { repo: "p", keep_branch: false });
    expect(r).toMatchObject({ ok: false, error: "would_overwrite" });
    expect(work()).toEqual(INTACT);
    expect(git(p, "for-each-ref", "refs/elpis").trim()).toBe("");
  });

  it("keeping one's side of a conflict does not replace a folder of new files", async () => {
    git(p, "switch", "-q", "-c", "side");
    commitFiles(p, { config: "theirs\n" }, "side");
    git(p, "switch", "-q", "main");
    commitFiles(p, { config: "ours\n" }, "main");
    expect((await post("merge", { branch: "side" })).body).toMatchObject({ conflicts: true });
    rmSync(path.join(p, "config"));
    writeFile(p, "config/prod.yml", "prod\n");
    expect((await post("merge-resolve", { strategy: "current" })).status).toBe(409);
    expect(readFile(p, "config/prod.yml")).toBe("prod\n");
  });

  /** Branch `side` starts tracking `local.key`, which is ignored and has another content here. */
  function trackedElsewhere(): void {
    git(p, "switch", "-q", "-c", "side");
    writeFile(p, "local.key", "theirs\n");
    git(p, "add", "-f", "local.key");
    git(p, "commit", "-q", "-m", "side");
    git(p, "switch", "-q", "main");
    writeFile(p, "local.key", "mine\n");
  }

  it("an ignored file that the other branch tracks: merge and rebase refuse, ahead or not, in the panel and for the agent", async () => {
    trackedElsewhere();
    for (const diverged of [false, true]) {
      if (diverged) commitFiles(p, { "b.txt": "b\n" }, "main");
      const head = headOf(p);
      expect((await post("merge", { branch: "side" })).status).toBe(409);
      expect((await post("rebase", { branch: "side" })).status).toBe(409);
      git(p, "switch", "-q", "-C", "agent/x");
      expect(await action({ action: "merge", branch: "side", strategy: "no-ff" })).toMatchObject({
        error: "would_overwrite",
      });
      git(p, "switch", "-q", "main");
      expect([headOf(p), readFile(p, "local.key")]).toEqual([head, "mine\n"]);
    }
    rmSync(path.join(p, "local.key"));
    expect((await post("merge", { branch: "side" })).body).toMatchObject({ ok: true });
    expect(readFile(p, "local.key")).toBe("theirs\n");
  });

  it("a file this branch stopped tracking does not prevent a merge, which leaves it alone; a rebase would write it", async () => {
    stoppedTracking();
    git(p, "switch", "-q", "older");
    commitFiles(p, { "b.txt": "b\n" }, "older");
    git(p, "switch", "-q", "main");
    writeFile(p, "app.key", "mine\n");
    expect((await post("rebase", { branch: "older" })).status).toBe(409);
    expect((await post("merge", { branch: "older" })).body).toMatchObject({ ok: true, conflicts: false });
    expect([readFile(p, "app.key"), readFile(p, "b.txt")]).toEqual(["mine\n", "b\n"]);
  });

  it("undoing the last commit does not bring a file back over an ignored one; a merge is undone as a whole", async () => {
    stoppedTracking();
    expect((await post("revert-last")).status).toBe(409);
    expect(readFile(p, "app.key")).toBe("mine\n");
    git(p, "switch", "-q", "-c", "side");
    commitFiles(p, { "b.txt": "b\n", "c.txt": "c\n" }, "side");
    git(p, "switch", "-q", "main");
    git(p, "merge", "-q", "--no-ff", "--no-edit", "side");
    const diff = await host.call("GET", "commit-diff", { repo: "p", hash: headOf(p) });
    expect(diff.body["files"]).toEqual([
      { status: "A", path: "b.txt" },
      { status: "A", path: "c.txt" },
    ]);
    expect((await post("revert-last")).status).toBe(200);
    expect([readFile(p, "b.txt"), readFile(p, "c.txt")]).toEqual([null, null]);
  });

  it("a rebase also writes what each commit it replays had: a file of one of them is not lost", async () => {
    git(p, "branch", "side");
    stoppedTracking();
    git(p, "switch", "-q", "side");
    commitFiles(p, { "b.txt": "b\n" }, "side");
    git(p, "switch", "-q", "main");
    const r = await post("rebase", { branch: "side" });
    expect([r.status, r.body["detail"]]).toEqual([409, expect.stringContaining("overwrite them: app.key.")]);
    expect((await post("merge", { branch: "side" })).body).toMatchObject({ ok: true, conflicts: false });
    expect(readFile(p, "app.key")).toBe("mine\n");
  });

  it("a branch that has the name of a folder is read as the branch", async () => {
    commitFiles(p, { "docs/x.md": "x\n" }, "docs");
    git(p, "switch", "-q", "-c", "docs");
    writeFile(p, "local.key", "theirs\n");
    git(p, "add", "-f", "local.key");
    git(p, "commit", "-q", "-m", "theirs");
    git(p, "switch", "-q", "main");
    writeFile(p, "local.key", "mine\n");
    for (const route of ["merge", "rebase"])
      expect((await post(route, { branch: "docs" })).status, route).toBe(409);
    expect(readFile(p, "local.key")).toBe("mine\n");
  });

  it("more files than the sandbox agent reads at a time: all are checked, and they are merged", async () => {
    git(p, "switch", "-q", "-c", "many");
    const files = Array.from({ length: 10_001 }, (_, i): [string, string] => [`many/${i}.txt`, "x\n"]);
    for (const [name, text] of files) writeFile(p, name, text);
    writeFile(p, "many/z.key", "theirs\n");
    git(p, "add", "-f", "many");
    git(p, "commit", "-q", "-m", "many");
    git(p, "switch", "-q", "main");
    writeFile(p, "many/z.key", "mine\n");
    const r = await post("merge", { branch: "many" });
    expect([r.status, r.body["detail"]]).toEqual([409, expect.stringContaining("them: many/z.key.")]);
    rmSync(path.join(p, "many"), { recursive: true });
    expect((await post("merge", { branch: "many" })).body).toMatchObject({ ok: true, conflicts: false });
    expect(readFile(p, "many/10000.txt")).toBe("x\n");
  });

  it("the stash does not put a file back over an ignored one, for the panel nor for the agent", async () => {
    writeFile(p, "app.key", "stashed\n");
    git(p, "add", "-f", "app.key");
    expect((await post("stash", { action: "push" })).status).toBe(200);
    writeFile(p, "app.key", "mine\n");
    expect((await post("stash", { action: "pop" })).status).toBe(409);
    expect(await action({ action: "stash_pop" })).toMatchObject({ error: "would_overwrite" });
    expect(readFile(p, "app.key")).toBe("mine\n");
    rmSync(path.join(p, "app.key"));
    expect((await post("stash", { action: "pop" })).status).toBe(200);
    expect(readFile(p, "app.key")).toBe("stashed\n");
  });

  it("on a branch without a commit, a merge does not bring a file over an ignored one", async () => {
    writeFile(p, ".git/info/exclude", "*.key\n");
    stoppedTracking();
    git(p, "switch", "-q", "--orphan", "empty");
    writeFile(p, "app.key", "mine\n");
    expect((await post("merge", { branch: "older" })).status).toBe(409);
    expect(readFile(p, "app.key")).toBe("mine\n");
    rmSync(path.join(p, "app.key"));
    expect((await post("merge", { branch: "older" })).body).toMatchObject({ ok: true });
  });

  it("a link to a folder in the place of a tracked folder is kept", async () => {
    rmSync(path.join(p, "d"), { recursive: true });
    writeFile(p, "elsewhere/one.txt", "other\n");
    symlinkSync("elsewhere", path.join(p, "d"));
    expect((await post("discard", { paths: ["d/one.txt"] })).status).toBe(409);
    expect(lstatSync(path.join(p, "d")).isSymbolicLink()).toBe(true);
  });

  it("a submodule that comes where its repository already is keeps the files of that folder", async () => {
    git(p, "init", "-q", "-b", "main", "lib");
    const tip = commitFiles(path.join(p, "lib"), { "x.txt": "x\n" }, "lib");
    git(p, "switch", "-q", "-c", "with-lib");
    git(p, "update-index", "--add", "--cacheinfo", `160000,${tip},lib`);
    git(p, "commit", "-q", "-m", "submodule");
    git(p, "switch", "-q", "main");
    expect((await post("merge", { branch: "with-lib" })).body).toMatchObject({ ok: true, conflicts: false });
    expect(readFile(p, "lib/x.txt")).toBe("x\n");
  });

  it("a rebase or a pull with nothing to bring is not refused", async () => {
    const up = await upstream(host.root);
    up.publish("main", { "app.key": "shared\n" });
    git(host.work, "clone", "-q", up.bare, "q");
    const q = path.join(host.work, "q");
    git(q, "remote", "set-url", "origin", up.url);
    git(q, "rm", "-q", "--cached", "app.key");
    writeFile(q, ".gitignore", "*.key\n");
    git(q, "add", ".gitignore");
    git(q, "commit", "-q", "-m", "untracked");
    const on = (route: string, data: Dict) => host.call("POST", route, { repo: "q", ...data });
    expect((await on("rebase", { branch: "origin/main" })).status).toBe(200);
    for (const rebase of [true, false]) expect((await on("pull", { rebase })).status).toBe(200);
    up.publish("main", { "new.txt": "new\n" });
    expect((await on("pull", { rebase: true })).status).toBe(400);
    expect(readFile(q, "app.key")).toBe("shared\n");
    await up.close();
  });

  it("a pull, in every mode, leaves an ignored file and says which", async () => {
    const up = await upstream(host.root);
    git(host.work, "clone", "-q", up.bare, "q");
    const q = path.join(host.work, "q");
    git(q, "remote", "set-url", "origin", up.url);
    commitFiles(q, { ".gitignore": "*.key\n" }, "mine");
    up.publish("main", { "new.key": "theirs\n" });
    writeFile(q, "new.key", "mine\n");
    for (const mode of ["ff-only", "no-rebase", "rebase"]) {
      git(q, "config", "pull.rebase", mode === "no-rebase" ? "false" : "");
      const r = await host.call("POST", "pull", { repo: "q", rebase: mode === "rebase" });
      expect(r.status, mode).toBe(400);
      expect(r.body["detail"], mode).toContain("would overwrite them: new.key.");
    }
    expect(readFile(q, "new.key")).toBe("mine\n");
    git(q, "switch", "-q", "-c", "agent/x");
    git(q, "branch", "-q", "--set-upstream-to=origin/main");
    expect(
      await gitAction(agentAccount(host), {
        ...{ repo: "q", action: "pull", branch: "", paths: [], create: false, message: "", target: "" },
        ...{ strategy: "merge", dry_run: false },
      }),
    ).toMatchObject({ ok: false });
    expect(readFile(q, "new.key")).toBe("mine\n");
    await up.close();
  });
});
