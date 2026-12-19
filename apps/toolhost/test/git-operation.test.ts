// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-operation.test.ts — a repository stopped in a Git operation, end to end (real git, real sandbox agent): state read, files resolved, operation continued or aborted without losing other work. */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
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
const subjects = (): string[] => git(p, "log", "--format=%s").trim().split("\n");
const parents = (): number => git(p, "log", "-1", "--format=%P").trim().split(" ").length;

/** A git command that stops on conflicts, as typed in the terminal. */
const stops = (...args: string[]): void => stopsIn(p, ...args);
function stopsIn(cwd: string, ...args: string[]): void {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd });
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

  it("a file the stash deletes, created again since: the abort is refused, and it stays", async () => {
    await popInConflict();
    write("gone.txt", "again\n");
    const r = await post("abort");
    expect([r.status, String(r.body["detail"]).includes("gone.txt")]).toEqual([409, true]);
    expect([read("gone.txt"), read("f.txt")?.includes("<<<<<<<")]).toEqual(["again\n", true]);
  });

  it("a file resolved by its removal is given back, an ignored one goes back into the stash", async () => {
    commit({ ".gitignore": "*.log\n" }, "ignore");
    write("f.txt", "stashed\n");
    write("run.log", "log\n");
    rmSync(path.join(p, "gone.txt"));
    git(p, "stash", "push", "-q", "-a");
    commit({ "f.txt": "head\n", "gone.txt": "changed\n" }, "head");
    expect((await post("stash", { action: "pop" })).body).toMatchObject({
      conflicted_files: ["f.txt", "gone.txt"],
    });
    await post("merge-resolve", { strategy: "incoming", files: ["gone.txt"] });
    expect([read("gone.txt"), read("run.log")]).toEqual([null, "log\n"]);
    expect((await post("abort")).body).toEqual({ ok: true });
    expect([read("f.txt"), read("gone.txt"), read("run.log")]).toEqual(["head\n", "changed\n", null]);
    expect([changes(), stashes()]).toEqual([[], 1]);
  });

  it("more files than one git command takes", async () => {
    for (let i = 0; i < 4200; i++) write(`many/${i}.txt`, `${i}\n`);
    write("f.txt", "stashed\n");
    git(p, "add", "-A");
    git(p, "stash", "push", "-q");
    commit({ "f.txt": "head\n" }, "head");
    await post("stash", { action: "pop" });
    expect((await post("abort")).body).toEqual({ ok: true });
    expect([read("many/0.txt"), read("many/4199.txt"), changes()]).toEqual([null, null, []]);
  });

  it("another action is refused, its conflicts are not taken for the ones of the stash", async () => {
    git(p, "branch", "feature");
    await popInConflict();
    const r = await post("merge", { branch: "feature" });
    expect([r.status, r.body["detail"]]).toEqual([
      400,
      "A stash is in progress: finish it or abort it first",
    ]);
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

  it("nothing to keep: refused, since git makes no stash", async () => {
    write("new.txt", "new\n");
    expect([(await post("stash")).status, stashes(), read("new.txt")]).toEqual([400, 0, "new\n"]);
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
  const signed = (): string[] => git(p, "log", "--format=%an %s").trim().split("\n");

  it("the current branch is the one being rebased; the commits keep their author", async () => {
    expect((await post("rebase", { branch: "main" })).body).toMatchObject(conflicted);
    expect(await state()).toMatchObject({ operation: "rebase", conflicted: [{ path: "f.txt" }] });
    const r = await post("merge-resolve", { strategy: "current", files: ["f.txt"] });
    expect(r.body).toEqual({ ok: true, resolved: 1, all_resolved: true, conflicted_files: [] });
    expect([read("f.txt"), git(p, "branch", "--show-current").trim()]).toEqual(["two\n", "topic"]);
    expect(signed()).toEqual(["t two", "t one", "t main", "t base"]);
    expect((await state())["operation"]).toBeNull();
  });

  it("the next commit can stop too: its conflicts are given, until the end", async () => {
    await post("rebase", { branch: "main" });
    const r = await post("merge-resolve", { strategy: "incoming", files: ["f.txt"] });
    expect(r.body).toEqual({ ok: true, resolved: 1, all_resolved: false, conflicted_files: ["f.txt"] });
    expect((await state())["operation"]).toBe("rebase");
    expect((await post("merge-resolve", { strategy: "current" })).body).toMatchObject({ all_resolved: true });
    expect([read("f.txt"), signed()]).toEqual(["two\n", ["t two", "t main", "t base"]]);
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

  it("held back by an edit elsewhere: that file is named, then it goes on", async () => {
    await post("rebase", { branch: "main" });
    write("other.txt", "edited\n");
    const r = await post("merge-resolve", { strategy: "current" });
    expect([r.status, r.body["detail"]]).toEqual([400, "Stage or discard these changes first: other.txt"]);
    await post("discard", { paths: ["other.txt"] });
    expect((await post("continue")).body).toEqual({ ok: true });
  });

  it("the next commit refused for a file created since: aborted once it is moved away", async () => {
    commit({ "new.txt": "new\n" }, "new");
    const before = head();
    await post("rebase", { branch: "main" });
    write("new.txt", "mine\n");
    const r = await post("merge-resolve", { strategy: "current" });
    expect([r.status, String(r.body["detail"]).includes("new.txt")]).toEqual([400, true]);
    expect([(await post("abort")).status, read("new.txt")]).toEqual([409, "mine\n"]);
    rmSync(path.join(p, "new.txt"));
    expect((await post("abort")).body).toEqual({ ok: true });
    expect([head(), changes()]).toEqual([before, []]);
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
    expect((await post("merge", { branch: "side" })).body["detail"]).toBe(
      "Files are in conflict: resolve them first",
    );
    expect(read("f.txt")).toBe(marked);
    expect((await post("merge-resolve", { strategy: "incoming" })).body).toMatchObject({
      all_resolved: true,
    });
    expect([read("f.txt"), head(), changes()]).toEqual(["side\n", before, ["M  f.txt"]]);
  });

  it("a conflict on a file the last stash touches too is not its", async () => {
    write("f.txt", "stashed\n");
    git(p, "stash", "push", "-q");
    diverge({ "f.txt": "side\n" }, { "f.txt": "main\n" });
    stops("merge", "--squash", "side");
    expect([(await state())["operation"], (await post("abort")).status]).toEqual([null, 409]);
  });

  it("a sequence whose next commit git refuses: said, that commit is not skipped, and undoing the last one leaves it", async () => {
    git(p, "switch", "-q", "-c", "side");
    commit({ "f.txt": "A\n" }, "A");
    commit({ "other.txt": "B\n" }, "B");
    commit({ "new.txt": "C\n" }, "C");
    git(p, "switch", "-q", "main");
    commit({ "f.txt": "main\n" }, "main");
    write("other.txt", "my work\n");
    stops("cherry-pick", "side~2", "side~1", "side");
    const r = await post("merge-resolve", { strategy: "incoming" });
    expect([r.status, String(r.body["detail"]).includes("other.txt")]).toEqual([400, true]);
    const todo = read(".git/sequencer/todo");
    expect([subjects(), / B$/mu.test(todo ?? "")]).toEqual([["A", "main", "base"], true]);
    await post("stage", { paths: ["other.txt"] });
    expect((await post("revert-last")).status).toBe(400);
    expect([subjects(), read("other.txt"), read(".git/sequencer/todo")]).toEqual([
      ["A", "main", "base"],
      "my work\n",
      todo,
    ]);
  });

  it("a patch of `git am` is not a rebase: the current version is the one of the branch", async () => {
    diverge({ "f.txt": "side\n" }, { "f.txt": "main\n" });
    const patch = path.join(work, "side.patch");
    writeFileSync(patch, git(p, "format-patch", "-1", "--stdout", "side"));
    stops("am", "-3", patch);
    expect(await state()).toMatchObject({ operation: null, conflicted: [{ path: "f.txt" }] });
    await post("merge-resolve", { strategy: "current" });
    expect([read("f.txt"), existsSync(path.join(p, ".git/rebase-apply/applying"))]).toEqual(["main\n", true]);
  });

  it("changes a rebase had set aside, back with conflicts: given, and undone as a stash", async () => {
    diverge({ "f.txt": "side\n" }, { "f.txt": "main\n", "other.txt": "main\n" });
    git(p, "switch", "-q", "side");
    write("other.txt", "my work\n");
    stops("rebase", "--autostash", "main");
    const r = await post("merge-resolve", { strategy: "current" });
    expect(r.body).toMatchObject({ all_resolved: false, conflicted_files: ["other.txt"] });
    expect(await state()).toMatchObject({ operation: "stash", branch: "side" });
    expect((await post("abort")).body).toEqual({ ok: true });
    expect([read("other.txt"), stashes(), subjects()]).toEqual(["main\n", 1, ["side", "main", "base"]]);
  });

  it.each([
    ["current", "3"],
    ["incoming", "2"],
  ])("a submodule in conflict, %s taken: the commit of that side", async (strategy, expected) => {
    const link = (digit: string): void => {
      git(p, "update-index", "--add", "--cacheinfo", `160000,${digit.repeat(40)},sub`);
      git(p, "commit", "-q", "-m", digit);
    };
    mkdirSync(path.join(p, "sub"));
    link("1");
    git(p, "switch", "-q", "-c", "side");
    link("2");
    git(p, "switch", "-q", "main");
    link("3");
    stops("merge", "side");
    expect((await post("merge-resolve", { strategy })).body).toMatchObject({ all_resolved: true });
    expect(git(p, "rev-parse", "HEAD:sub").trim()).toBe(expected.repeat(40));
  });

  it.each(["merge", "rebase"])(
    "%s done, the changes it had set aside back with conflicts: not a plain success",
    async (operation) => {
      diverge({ "f.txt": "side\n" }, { "other.txt": "main\n" });
      git(p, "switch", "-q", "side");
      git(p, "config", `${operation}.autostash`, "true");
      write("other.txt", "my work\n");
      const r = await post(operation, { branch: "main" });
      expect(r.body).toMatchObject({ ok: false, conflicts: true, conflicted_files: ["other.txt"] });
      expect(await state()).toMatchObject({ operation: "stash", branch: "side" });
    },
  );

  it("nothing in progress: abort and continue are refused, uncommitted work stays", async () => {
    write("f.txt", "my work\n");
    expect([(await post("abort")).status, (await post("continue")).status]).toEqual([409, 409]);
    expect([read("f.txt"), (await state())["operation"]]).toEqual(["my work\n", null]);
  });
});

describe.skipIf(!PYTHON)("work done while an operation is stopped", { timeout: 60_000 }, () => {
  const LINES = "1\n2\n3\n4\n5\n6\n7\n8\n";
  const FIRST = LINES.replace("1", "one");

  /** Stops `operation` on `f.txt`, `auto.txt` being merged by itself. */
  function stop(operation: string): void {
    commit({ "auto.txt": LINES }, "auto");
    if (operation === "revert") {
      commit({ "f.txt": "side\n", "auto.txt": FIRST }, "first");
      commit({ "f.txt": "main\n", "auto.txt": FIRST.replace("8", "eight") }, "last");
      stops("revert", "--no-edit", "HEAD~1");
      return;
    }
    diverge(
      { "f.txt": "side\n", "auto.txt": FIRST },
      { "f.txt": "main\n", "auto.txt": LINES.replace("8", "eight") },
    );
    stops(operation, "side");
  }

  it.each(["merge", "cherry-pick", "revert"])(
    "%s aborted after everything was staged: new files, edits and deletions stay",
    async (operation) => {
      stop(operation);
      const before = head();
      write("notes.txt", "notes\n");
      write("other.txt", "edited\n");
      write("auto.txt", `${read("auto.txt")}more\n`);
      rmSync(path.join(p, "gone.txt"));
      write("f.txt", "by hand\n");
      expect((await post("stage")).status).toBe(200);
      expect(await state()).toMatchObject({ operation, conflicted: [] });
      expect((await post("abort")).body).toEqual({ ok: true });
      expect([head(), read("f.txt"), (await state())["operation"]]).toEqual([before, "main\n", null]);
      expect([read("notes.txt"), read("other.txt"), read("gone.txt")]).toEqual(["notes\n", "edited\n", null]);
      expect(read("auto.txt")?.endsWith("more\n")).toBe(true);
    },
  );

  it("an edit of a file the merge changed stays too; without one that file goes back", async () => {
    stop("merge");
    write("auto.txt", "mine\n");
    expect((await post("abort")).body).toEqual({ ok: true });
    expect([read("auto.txt"), read("f.txt"), changes()]).toEqual(["mine\n", "main\n", [" M auto.txt"]]);
    git(p, "checkout", "-q", "--", "auto.txt");
    stops("merge", "side");
    expect((await post("abort")).body).toEqual({ ok: true });
    expect(changes()).toEqual([]);
  });

  it("a rebase: new files stay; a change it would overwrite is named, and nothing moves", async () => {
    diverge({ "f.txt": "side\n" }, { "f.txt": "main\n" });
    git(p, "switch", "-q", "side");
    const before = head();
    await post("rebase", { branch: "main" });
    write("notes.txt", "notes\n");
    write("other.txt", "edited\n");
    await post("stage", { paths: ["notes.txt"] });
    const refused = await post("abort");
    expect([refused.status, String(refused.body["detail"]).includes("other.txt")]).toEqual([409, true]);
    expect([read("other.txt"), (await state())["operation"]]).toEqual(["edited\n", "rebase"]);
    await post("discard", { paths: ["other.txt"] });
    expect((await post("abort")).body).toEqual({ ok: true });
    expect([head(), changes(), read("notes.txt")]).toEqual([before, ["?? notes.txt"], "notes\n"]);
  });

  it.each([
    ["merge", "p", ["side"]],
    ["rebase", "p", ["side"]],
    ["rebase", "linked", ["side"]],
    ["cherry-pick", "p", ["side~1", "side"]],
  ])(
    "%s in %s: an ignored file written where the abort puts one back is named, and stays",
    async (operation, repo, commits) => {
      commit({ ".env": "default\n" }, "env");
      git(p, "switch", "-q", "-c", "side");
      commit({ ".env": null, ".gitignore": ".env\n" }, "ignored");
      commit({ "f.txt": "side\n" }, "side");
      git(p, "switch", "-q", "main");
      commit({ "f.txt": "main\n" }, "main");
      const cwd = path.join(work, repo);
      if (repo !== "p") git(p, "worktree", "add", "-q", "-b", "topic", cwd);
      stopsIn(cwd, operation, ...commits);
      write(".env", "my secrets\n", cwd);
      const r = await post("abort", { repo });
      expect([r.status, String(r.body["detail"]).includes(".env")]).toEqual([409, true]);
      expect([read(".env", cwd), (await state(repo))["operation"]]).toEqual(["my secrets\n", operation]);
      rmSync(path.join(cwd, ".env"));
      expect((await post("abort", { repo })).body).toEqual({ ok: true });
      expect([read(".env", cwd), git(cwd, "status", "--porcelain")]).toEqual(["default\n", ""]);
    },
  );

  it("switching, stashing, unstaging everything and the like are refused, and the merge stays whole", async () => {
    write("clean.txt", "stashed\n");
    git(p, "stash", "push", "-q");
    git(p, "branch", "other");
    stop("merge");
    write("f.txt", "by hand\n");
    await post("stage", { paths: ["f.txt"] });
    for (const [route, data] of [
      ["checkout", { branch: "other" }],
      ["checkout", { branch: "new", create: true }],
      ["merge", { branch: "other" }],
      ["rebase", { branch: "other" }],
      ["pull", {}],
      ["stash", {}],
      ["stash", { action: "pop" }],
      ["stash", { action: "drop" }],
      ["unstage", {}],
      ["restore-commit", { hash: head(), force: true }],
      ["revert-last", {}],
    ] as const) {
      const r = await post(route, data);
      const answer = [400, "A merge is in progress: finish it or abort it first"];
      expect([r.status, r.body["detail"]], `${route} ${JSON.stringify(data)}`).toEqual(answer);
    }
    expect((await post("continue")).body).toEqual({ ok: true });
    expect([parents(), read("f.txt"), stashes()]).toEqual([2, "by hand\n", 1]);
  });

  it.each(["merge", "cherry-pick"])(
    "%s: a resolved file unstaged goes back to the conflict, with its text; another one is only unstaged",
    async (operation) => {
      stop(operation);
      write("f.txt", "by hand\n");
      write("other.txt", "edited\n");
      await post("stage", { paths: ["f.txt", "other.txt"] });
      expect((await post("unstage", { paths: ["f.txt", "other.txt"] })).status).toBe(200);
      expect(await state()).toMatchObject({
        conflicted: [{ path: "f.txt", status: "UU" }],
        modified: [{ path: "other.txt" }],
        untracked: [],
      });
      expect((await post("continue")).body).toMatchObject({ ok: false, conflicted_files: ["f.txt"] });
      expect(read("f.txt")).toBe("by hand\n");
    },
  );

  it("a resolved file that one side deletes stays resolved: git cannot put that conflict back", async () => {
    diverge({ "gone.txt": null }, { "gone.txt": "main\n" });
    stops("cherry-pick", "side");
    await post("stage", { paths: ["gone.txt"] });
    const before = await state();
    const r = await post("unstage", { paths: ["gone.txt"] });
    expect([r.status, String(r.body["detail"]).includes("gone.txt")]).toEqual([400, true]);
    expect(await state()).toEqual(before);
  });

  it("reading the state leaves the index alone: an action run meanwhile would fail on its lock", async () => {
    const index = () => statSync(path.join(p, ".git/index"), { bigint: true });
    utimesSync(path.join(p, "f.txt"), 1, 1);
    const { ino, mtimeNs } = index();
    expect((await state())["modified"]).toEqual([]);
    expect([index().ino, index().mtimeNs]).toEqual([ino, mtimeNs]);
  });

  it("a file that still holds conflict markers is not staged", async () => {
    stop("merge");
    for (const data of [{}, { paths: ["f.txt"] }]) {
      const r = await post("stage", data);
      expect([r.status, r.body["detail"]]).toEqual([400, "Conflict markers left in: f.txt"]);
    }
    write("f.txt", "by hand\n");
    expect((await post("stage")).status).toBe(200);
  });

  it("discarding: a change goes; a file in conflict, an untracked one and no file at all are refused", async () => {
    stop("merge");
    const marked = read("f.txt");
    write("other.txt", "edited\n");
    write("notes.txt", "notes\n");
    for (const data of [{ paths: ["f.txt"] }, { paths: ["notes.txt"] }, {}])
      expect((await post("discard", data)).status, JSON.stringify(data)).toBe(400);
    expect((await post("discard", { paths: ["other.txt"] })).status).toBe(200);
    expect([read("f.txt"), read("notes.txt"), read("other.txt")]).toEqual([marked, "notes\n", "other\n"]);
  });
});

describe.skipIf(!PYTHON)("restoring a commit", { timeout: 60_000 }, () => {
  it("ignored files it would overwrite are saved first", async () => {
    const target = commit({ ".env": "old\n", data: "a file\n" }, "tracked");
    commit({ ".env": null, data: null, ".gitignore": ".env\ndata/\n" }, "ignored");
    write(".env", "mine\n");
    write("data/kept.txt", "kept\n");
    expect(changes()).toEqual([]);
    expect((await post("restore-commit", { hash: target })).status).toBe(409);
    expect([read(".env"), read("data/kept.txt")]).toEqual(["mine\n", "kept\n"]);
    const r = await post("restore-commit", { hash: target, force: true });
    expect([r.status, read(".env"), read("data")]).toEqual([200, "old\n", "a file\n"]);
    const backup = String(r.body["backup_ref"]);
    expect([git(p, "show", `${backup}:.env`), git(p, "show", `${backup}:data/kept.txt`)]).toEqual([
      "mine\n",
      "kept\n",
    ]);
  });

  it("an ignored file in place of its folder is saved first, an empty folder in place of its file goes", async () => {
    const target = commit({ "conf/app.ini": "old\n", data: "a file\n" }, "tracked");
    commit({ "conf/app.ini": null, data: null, ".gitignore": "conf\n" }, "ignored");
    rmSync(path.join(p, "conf"), { recursive: true, force: true });
    write("conf", "mine\n");
    mkdirSync(path.join(p, "data"));
    expect((await post("restore-commit", { hash: target })).status).toBe(409);
    const r = await post("restore-commit", { hash: target, force: true });
    expect([r.status, read("conf/app.ini"), read("data"), changes()]).toEqual([200, "old\n", "a file\n", []]);
    expect(git(p, "show", `${String(r.body["backup_ref"])}:conf`)).toBe("mine\n");
  });

  it.skipIf(process.getuid?.() === 0).each([
    ["a file that cannot be read", "secret.txt", 0o000],
    ["a tag that cannot be written", ".git/refs/tags", 0o500],
  ])("a backup that fails cancels it: %s", async (_why, name, mode) => {
    const target = head();
    const last = commit({ "f.txt": "two\n" }, "two");
    write("f.txt", "my work\n");
    write("secret.txt", "secret\n");
    chmodSync(path.join(p, name), mode);
    const r = await post("restore-commit", { hash: target, force: true });
    chmodSync(path.join(p, name), 0o700);
    expect([r.status, String(r.body["detail"]).includes("restore cancelled")]).toEqual([500, true]);
    expect([head(), read("f.txt"), read("secret.txt")]).toEqual([last, "my work\n", "secret\n"]);
  });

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
