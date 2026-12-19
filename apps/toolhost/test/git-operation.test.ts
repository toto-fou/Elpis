// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-operation.test.ts — a repository stopped in a Git operation, end to end (real git, real sandbox agent): state read, files resolved, operation continued or aborted without losing other work. */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { Dict } from "@elpis/common";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { creerAppToolhost } from "../src/app";
import { AgentClient } from "../src/files";
import { RAPPEL_ABSENT } from "../src/files/commun";
import { gitRoutes } from "../src/git/routes";
import { configTest, entetes, journalMuet } from "./aides";
import { BacTest, dossierTemporaire, PYTHON } from "./files/aides";
import { git } from "./files/amont-git";

let cleanup: () => void;
let sandbox: BacTest;
let app: FastifyInstance;
let work = "";
let p = "";

async function call(method: "GET" | "POST", route: string, data: Dict) {
  const query = method === "GET" ? `?${new URLSearchParams(data as Record<string, string>)}` : "";
  const r = await app.inject({
    method,
    url: `/api/sandbox/git/${route}${query}`,
    headers: {
      ...entetes(1, "alice"),
      ...(method === "POST" ? { "content-type": "application/json" } : {}),
    },
    ...(method === "POST" ? { payload: JSON.stringify(data) } : {}),
  });
  return { status: r.statusCode, body: r.json() as Dict };
}
const post = (route: string, data: Dict = {}) => call("POST", route, { repo: "p", ...data });
const state = async (repo = "p") => (await call("GET", "status", { repo })).body;

function write(name: string, text: string, cwd = p): void {
  mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
  writeFileSync(path.join(cwd, name), text);
}
const read = (name: string, cwd = p): string | null =>
  existsSync(path.join(cwd, name)) ? readFileSync(path.join(cwd, name), "utf-8") : null;

/** Writes files (`null`: removes one), commits everything, and gives the new head. */
function commit(files: Record<string, string | null>, message: string, cwd = p): string {
  for (const [name, text] of Object.entries(files))
    if (text === null) rmSync(path.join(cwd, name));
    else write(name, text, cwd);
  git(cwd, "add", "-A");
  git(cwd, "commit", "-q", "-m", message);
  return head(cwd);
}
const head = (cwd = p): string => git(cwd, "rev-parse", "HEAD").trim();
const changes = (): string[] => git(p, "status", "--porcelain").split("\n").filter(Boolean);
const stashes = (): number => git(p, "stash", "list").split("\n").filter(Boolean).length;
const parents = (): number => git(p, "log", "-1", "--format=%P").trim().split(" ").length;

/** A git command that stops on conflicts, as typed in the terminal. */
function stops(...args: string[]): void {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: p });
  expect(r.status, args.join(" ")).not.toBe(0);
}

/** Branch `side` and `main`, each with its own commit on top of the same base. */
function diverge(side: Record<string, string | null>, main: Record<string, string | null>): void {
  git(p, "switch", "-q", "-c", "side");
  commit(side, "side");
  git(p, "switch", "-q", "main");
  commit(main, "main");
}

beforeEach(async () => {
  let root: string;
  [root, cleanup] = dossierTemporaire("elpis-git-operation-");
  sandbox = new BacTest(root, "alice");
  work = sandbox.sandboxPath;
  const agent = new AgentClient(sandbox);
  app = await creerAppToolhost({
    tc: configTest(),
    familles: [
      {
        nom: "git",
        routes: gitRoutes({
          bac: { racine: async () => work, agent: async () => agent },
          rappel: RAPPEL_ABSENT,
          journal: journalMuet,
        }),
      },
    ],
    journal: journalMuet,
  });
  p = path.join(work, "p");
  git(work, "init", "-q", "-b", "main", "p");
  commit({ "f.txt": "base\n", "other.txt": "other\n", "clean.txt": "clean\n", "gone.txt": "gone\n" }, "base");
});

afterEach(async () => {
  await app.close();
  await sandbox.arreter();
  cleanup();
});

describe.skipIf(!PYTHON)("stash applied with conflicts", { timeout: 60_000 }, () => {
  /** Pops a stash that conflicts on `f.txt` and brings other changes along, next to the account's own work. */
  async function popInConflict() {
    write("f.txt", "stashed\n");
    write("clean.txt", "stashed clean\n");
    rmSync(path.join(p, "gone.txt"));
    write("added.txt", "added\n");
    write("loose/new.txt", "new\n");
    git(p, "add", "added.txt");
    git(p, "stash", "push", "-q", "-u");
    commit({ "f.txt": "head\n" }, "head");
    write("other.txt", "staged\n");
    git(p, "add", "other.txt");
    write("other.txt", "edited\n");
    write("mine.txt", "mine\n");
    const r = await post("stash", { action: "pop" });
    expect(r, JSON.stringify(r.body)).toMatchObject({
      status: 200,
      body: { ok: false, conflicts: true, conflicted_files: ["f.txt"] },
    });
  }

  it("aborting gives back the files it touched and nothing else; the stash is kept and applies again", async () => {
    await popInConflict();
    expect(await state()).toMatchObject({
      operation: "stash",
      conflicted: [{ path: "f.txt", status: "UU" }],
    });
    const r = await post("abort");
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(changes()).toEqual(["MM other.txt", "?? mine.txt"]);
    expect([read("other.txt"), git(p, "show", ":other.txt"), read("mine.txt")]).toEqual([
      "edited\n",
      "staged\n",
      "mine\n",
    ]);
    expect([read("f.txt"), read("clean.txt"), read("gone.txt")]).toEqual(["head\n", "clean\n", "gone\n"]);
    expect([read("added.txt"), read("loose/new.txt"), stashes()]).toEqual([null, null, 1]);
    expect((await state())["operation"]).toBeNull();
    expect((await post("stash", { action: "pop" })).body).toMatchObject({ conflicted_files: ["f.txt"] });
    expect(read("loose/new.txt")).toBe("new\n");
  });

  it("a file of the stash changed since: the abort is refused, names it, and moves nothing", async () => {
    await popInConflict();
    write("clean.txt", "my own edit\n");
    const before = changes();
    const r = await post("abort");
    expect(r.status).toBe(409);
    expect(r.body["detail"]).toContain("clean.txt");
    expect([read("clean.txt"), changes()]).toEqual(["my own edit\n", before]);
  });

  it("an untracked file of the stash edited since stays", async () => {
    await popInConflict();
    write("loose/new.txt", "my own edit\n");
    expect((await post("abort")).status).toBe(200);
    expect(read("loose/new.txt")).toBe("my own edit\n");
  });

  it("aborting after one file was resolved gives that file back too", async () => {
    commit({ "g.txt": "base\n" }, "g");
    write("f.txt", "stashed\n");
    write("g.txt", "stashed\n");
    git(p, "stash", "push", "-q");
    commit({ "f.txt": "head\n", "g.txt": "head\n" }, "head");
    await post("stash", { action: "pop" });
    expect((await post("merge-resolve", { strategy: "incoming", files: ["f.txt"] })).body).toEqual({
      ok: true,
      resolved: 1,
      all_resolved: false,
      conflicted_files: ["g.txt"],
    });
    expect(read("f.txt")).toBe("stashed\n");
    expect((await post("abort")).status).toBe(200);
    expect([read("f.txt"), read("g.txt"), changes()]).toEqual(["head\n", "head\n", []]);
  });

  it("resolved: no commit, the changes stay staged and the stash is kept", async () => {
    await popInConflict();
    const before = head();
    const r = await post("merge-resolve", { strategy: "incoming", files: ["f.txt"] });
    expect(r.body).toEqual({ ok: true, resolved: 1, all_resolved: true, conflicted_files: [] });
    expect([read("f.txt"), head(), stashes()]).toEqual(["stashed\n", before, 1]);
    expect(changes()).toContain("MM other.txt");
    expect((await state())["operation"]).toBeNull();
  });

  it("popping is refused while a staged file is also in the stash", async () => {
    write("clean.txt", "stashed clean\n");
    git(p, "stash", "push", "-q");
    write("clean.txt", "staged\n");
    git(p, "add", "clean.txt");
    const r = await post("stash", { action: "pop" });
    expect(r.status).toBe(409);
    expect(r.body["detail"]).toContain("clean.txt");
    expect([read("clean.txt"), stashes()]).toEqual(["staged\n", 1]);
  });

  it("popping without conflicts or without a stash answers as before", async () => {
    expect((await post("stash", { action: "pop" })).status).toBe(400);
    write("clean.txt", "stashed clean\n");
    git(p, "stash", "push", "-q");
    expect((await post("stash", { action: "pop" })).body).toMatchObject({ ok: true });
    expect([read("clean.txt"), stashes()]).toEqual(["stashed clean\n", 0]);
  });
});

describe.skipIf(!PYTHON)("rebase stopped on conflicts", { timeout: 60_000 }, () => {
  beforeEach(() => {
    git(p, "switch", "-q", "-c", "topic");
    commit({ "f.txt": "one\n" }, "one");
    commit({ "f.txt": "two\n" }, "two");
    git(p, "switch", "-q", "main");
    commit({ "f.txt": "main\n" }, "main");
    git(p, "switch", "-q", "topic");
  });
  const conflicted = { ok: false, conflicts: true, conflicted_files: ["f.txt"] };
  const subjects = (): string[] => git(p, "log", "--format=%an %s").trim().split("\n");

  it("the current branch is the one being rebased; the commits keep their author", async () => {
    expect((await post("rebase", { branch: "main" })).body).toMatchObject(conflicted);
    expect(await state()).toMatchObject({ operation: "rebase", conflicted: [{ path: "f.txt" }] });
    const r = await post("merge-resolve", { strategy: "current", files: ["f.txt"] });
    expect(r.body).toEqual({ ok: true, resolved: 1, all_resolved: true, conflicted_files: [] });
    expect([read("f.txt"), git(p, "branch", "--show-current").trim()]).toEqual(["two\n", "topic"]);
    expect(subjects()).toEqual(["t two", "t one", "t main", "t base"]);
    expect((await state())["operation"]).toBeNull();
  });

  it("the next commit can stop too: its conflicts are given, until the end", async () => {
    await post("rebase", { branch: "main" });
    const r = await post("merge-resolve", { strategy: "incoming", files: ["f.txt"] });
    expect(r.body).toEqual({ ok: true, resolved: 1, all_resolved: false, conflicted_files: ["f.txt"] });
    expect((await state())["operation"]).toBe("rebase");
    expect((await post("merge-resolve", { strategy: "current" })).body).toMatchObject({ all_resolved: true });
    expect([read("f.txt"), subjects()]).toEqual(["two\n", ["t two", "t main", "t base"]]);
  });

  it("aborted: the branch is back where it was", async () => {
    const before = head();
    await post("rebase", { branch: "main" });
    expect((await post("continue")).body).toMatchObject(conflicted);
    expect((await post("abort")).body).toEqual({ ok: true });
    expect([head(), read("f.txt"), git(p, "branch", "--show-current").trim()]).toEqual([
      before,
      "two\n",
      "topic",
    ]);
  });

  it("a pull that rebases stops the same way", async () => {
    git(p, "branch", "-q", "--set-upstream-to=main");
    expect((await post("pull", { rebase: true })).body).toMatchObject(conflicted);
    expect((await state())["operation"]).toBe("rebase");
  });
});

describe.skipIf(!PYTHON)("merge stopped on conflicts", { timeout: 60_000 }, () => {
  it.each([
    ["current", "main\n"],
    ["incoming", "side\n"],
  ])("both changed, %s taken: merged with that version", async (strategy, expected) => {
    diverge({ "f.txt": "side\n" }, { "f.txt": "main\n" });
    write("other.txt", "my work\n");
    expect((await post("merge", { branch: "side" })).body).toMatchObject({ conflicted_files: ["f.txt"] });
    expect((await state())["operation"]).toBe("merge");
    const r = await post("merge-resolve", { strategy });
    expect(r.body).toMatchObject({ all_resolved: true });
    expect([read("f.txt"), parents(), changes()]).toEqual([expected, 2, [" M other.txt"]]);
  });

  it.each([
    ["current", "main\n"],
    ["incoming", null],
  ])("deleted on the other branch, %s taken", async (strategy, expected) => {
    diverge({ "f.txt": null }, { "f.txt": "main\n" });
    await post("merge", { branch: "side" });
    expect((await state())["conflicted"]).toEqual([{ path: "f.txt", status: "UD" }]);
    expect((await post("merge-resolve", { strategy })).body).toMatchObject({ all_resolved: true });
    expect([read("f.txt"), parents(), changes()]).toEqual([expected, 2, []]);
  });

  it.each([
    ["current", null],
    ["incoming", "side\n"],
  ])("deleted on the current branch, %s taken", async (strategy, expected) => {
    diverge({ "f.txt": "side\n" }, { "f.txt": null });
    await post("merge", { branch: "side" });
    expect((await state())["conflicted"]).toEqual([{ path: "f.txt", status: "DU" }]);
    expect((await post("merge-resolve", { strategy })).body).toMatchObject({ all_resolved: true });
    expect([read("f.txt"), parents(), changes()]).toEqual([expected, 2, []]);
  });

  it.each([
    ["current", ["base\n", null]],
    ["incoming", [null, "base\n"]],
  ])("renamed on both sides, %s taken: one name is left", async (strategy, expected) => {
    diverge({ "f.txt": null, "side.txt": "base\n" }, { "f.txt": null, "main.txt": "base\n" });
    const r = await post("merge", { branch: "side" });
    expect([...(r.body["conflicted_files"] as string[])].sort()).toEqual(["f.txt", "main.txt", "side.txt"]);
    expect((await post("merge-resolve", { strategy })).body).toMatchObject({ all_resolved: true });
    expect([read("main.txt"), read("side.txt")]).toEqual(expected);
    expect([read("f.txt"), changes()]).toEqual([null, []]);
  });

  it("a name with spaces, quotes or pattern characters resolves that file only", async () => {
    const odd = `é [f]*"t".txt`;
    commit({ [odd]: "base\n" }, "odd");
    diverge({ [odd]: "side\n", "f.txt": "side\n" }, { [odd]: "main\n", "f.txt": "main\n" });
    const r = await post("merge", { branch: "side" });
    expect([...(r.body["conflicted_files"] as string[])].sort()).toEqual(["f.txt", odd].sort());
    expect((await post("merge-resolve", { strategy: "incoming", files: [odd] })).body).toMatchObject({
      all_resolved: false,
      conflicted_files: ["f.txt"],
    });
    expect([read(odd), read("f.txt")?.includes("<<<<<<<")]).toEqual(["side\n", true]);
  });

  it("aborted: the branch is back, work in progress elsewhere stays", async () => {
    diverge({ "f.txt": "side\n" }, { "f.txt": "main\n" });
    write("other.txt", "my work\n");
    await post("merge", { branch: "side" });
    expect((await post("abort")).body).toEqual({ ok: true });
    expect([read("f.txt"), changes()]).toEqual(["main\n", [" M other.txt"]]);
  });

  it("resolved by hand: continued with that text, signed by the account; another merge does not throw it away", async () => {
    diverge({ "f.txt": "side\n" }, { "f.txt": "main\n" });
    await post("merge", { branch: "side" });
    write("f.txt", "by hand\n");
    await post("stage", { paths: ["f.txt"] });
    expect(await state()).toMatchObject({ operation: "merge", conflicted: [] });
    for (const [route, data] of [
      ["merge", { branch: "side" }],
      ["rebase", { branch: "side" }],
      ["restore-commit", { hash: head(), force: true }],
      ["revert-last", {}],
    ] as const)
      expect((await post(route, data)).status, route).toBe(400);
    expect([read("f.txt"), (await state())["operation"]]).toEqual(["by hand\n", "merge"]);
    expect((await post("continue")).body).toEqual({ ok: true });
    expect([read("f.txt"), parents()]).toEqual(["by hand\n", 2]);
    expect(git(p, "log", "-1", "--format=%an").trim()).toBe("alice");
  });

  it("a step git refuses is reported, and the file stays in conflict", async () => {
    diverge({ "f.txt": "side\n" }, { "f.txt": "main\n" });
    await post("merge", { branch: "side" });
    write(".git/index.lock", "");
    const r = await post("merge-resolve", { strategy: "current" });
    expect(r.status).toBe(400);
    expect(r.body["detail"]).toContain("index.lock");
    rmSync(path.join(p, ".git", "index.lock"));
    expect(await state()).toMatchObject({ operation: "merge", conflicted: [{ path: "f.txt" }] });
  });

  it("a file that is not in conflict is refused", async () => {
    diverge({ "f.txt": "side\n" }, { "f.txt": "main\n" });
    await post("merge", { branch: "side" });
    const r = await post("merge-resolve", { strategy: "current", files: ["other.txt"] });
    expect([r.status, r.body["detail"]]).toEqual([409, "Not in conflict: other.txt"]);
  });

  it("in a linked worktree", async () => {
    const w = path.join(work, "w");
    git(p, "worktree", "add", "-q", "-b", "side", w);
    commit({ "f.txt": "side\n" }, "side", w);
    commit({ "f.txt": "main\n" }, "main");
    expect((await call("POST", "merge", { repo: "w", branch: "main" })).body).toMatchObject({
      conflicted_files: ["f.txt"],
    });
    expect([(await state("w"))["operation"], (await state())["operation"]]).toEqual(["merge", null]);
    expect((await call("POST", "abort", { repo: "w" })).body).toEqual({ ok: true });
    expect(read("f.txt", w)).toBe("side\n");
  });
});

describe.skipIf(!PYTHON)("operations started in the terminal", { timeout: 60_000 }, () => {
  it("cherry-pick: aborted, or skipped when the choice leaves nothing to commit", async () => {
    diverge({ "f.txt": "side\n" }, { "f.txt": "main\n" });
    const before = head();
    stops("cherry-pick", "side");
    expect((await state())["operation"]).toBe("cherry-pick");
    expect((await post("abort")).body).toEqual({ ok: true });
    expect([head(), changes()]).toEqual([before, []]);
    stops("cherry-pick", "side");
    expect((await post("merge-resolve", { strategy: "current" })).body).toMatchObject({ all_resolved: true });
    expect([head(), (await state())["operation"]]).toEqual([before, null]);
    stops("cherry-pick", "side");
    expect((await post("merge-resolve", { strategy: "incoming" })).body).toMatchObject({
      all_resolved: true,
    });
    expect([read("f.txt"), git(p, "log", "-1", "--format=%an %s").trim()]).toEqual(["side\n", "t side"]);
  });

  it("revert: read, then aborted or continued", async () => {
    const one = commit({ "f.txt": "one\n" }, "one");
    const before = commit({ "f.txt": "two\n" }, "two");
    stops("revert", "--no-edit", one);
    expect((await state())["operation"]).toBe("revert");
    expect((await post("abort")).body).toEqual({ ok: true });
    expect(head()).toBe(before);
    stops("revert", "--no-edit", one);
    expect((await post("merge-resolve", { strategy: "incoming" })).body).toMatchObject({
      all_resolved: true,
    });
    expect([read("f.txt"), (await state())["operation"]]).toEqual(["base\n", null]);
  });

  it("conflicts of another origin: never taken for a stash, not aborted, still resolved one by one", async () => {
    write("clean.txt", "stashed clean\n");
    git(p, "stash", "push", "-q");
    diverge({ "f.txt": "side\n" }, { "f.txt": "main\n" });
    const before = head();
    stops("merge", "--squash", "side");
    expect(await state()).toMatchObject({ operation: null, conflicted: [{ path: "f.txt" }] });
    const marked = read("f.txt");
    expect([(await post("abort")).status, (await post("continue")).status]).toEqual([409, 409]);
    expect(read("f.txt")).toBe(marked);
    expect((await post("merge-resolve", { strategy: "incoming" })).body).toMatchObject({
      all_resolved: true,
    });
    expect([read("f.txt"), head(), changes()]).toEqual(["side\n", before, ["M  f.txt"]]);
  });

  it("nothing in progress: abort and continue are refused, uncommitted work stays", async () => {
    write("f.txt", "my work\n");
    expect([(await post("abort")).status, (await post("continue")).status]).toEqual([409, 409]);
    expect([read("f.txt"), (await state())["operation"]]).toEqual(["my work\n", null]);
  });
});

describe.skipIf(!PYTHON)("restoring a commit", { timeout: 60_000 }, () => {
  it("gives exactly the files of that commit, the untracked ones stay; a forced one is saved first", async () => {
    const target = head();
    commit({ "f.txt": "two\n", "since.txt": "since\n", "gone.txt": null }, "two");
    write("mine.txt", "mine\n");
    write("f.txt", "my work\n");
    expect((await post("restore-commit", { hash: target })).status).toBe(409);
    expect(read("f.txt")).toBe("my work\n");
    const r = await post("restore-commit", { hash: target, force: true });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(git(p, "diff", "--name-only", target, "HEAD")).toBe("");
    expect([read("f.txt"), read("since.txt"), read("gone.txt"), read("mine.txt")]).toEqual([
      "base\n",
      null,
      "gone\n",
      "mine\n",
    ]);
    const backup = String(r.body["backup_ref"]);
    expect([git(p, "show", `${backup}:f.txt`), git(p, "show", `${backup}:mine.txt`)]).toEqual([
      "my work\n",
      "mine\n",
    ]);
  });
});
