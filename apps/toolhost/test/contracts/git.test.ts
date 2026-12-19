// SPDX-License-Identifier: MIT
/** apps/toolhost/test/contracts/git.test.ts — contracts of the sandbox git routes replayed against the real tool host: Python agent without a container, real git, `git http-backend` upstream reached through a LAN address. */
import { mkdirSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import type { AddressInfo, Server } from "node:net";
import { networkInterfaces } from "node:os";
import path from "node:path";

import { AgentClient, arreterRelais, forgetLegacySeen } from "../../src/files";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dossierTemporaire } from "../aides";
import { BacTest, PYTHON } from "../files/aides";
import { demarrerAmont, git, JETON } from "../files/amont-git";
import type { Amont } from "../files/amont-git";
import { appelerHote, hoteTest, routesDuDomaine, verifierToolhost } from "./aides";
import type { HoteTest } from "./aides";

function lanIp(): string | null {
  for (const list of Object.values(networkInterfaces()))
    for (const a of list ?? [])
      if (
        a.family === "IPv4" &&
        !a.internal &&
        /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/u.test(a.address)
      )
        return a.address;
  return null;
}

const IP = lanIp();

/** TCP relay from `ip:port` to the loopback upstream (the git relay refuses loopback). */
async function tcpRelay(ip: string, port: number): Promise<{ port: number; close(): Promise<void> }> {
  const s: Server = createServer((c) => {
    const u = connect(port, "127.0.0.1");
    c.pipe(u);
    u.pipe(c);
    c.on("error", () => u.destroy());
    u.on("error", () => c.destroy());
  });
  await new Promise<void>((ok) => s.listen(0, ip, ok));
  return { port: (s.address() as AddressInfo).port, close: () => new Promise((ok) => s.close(() => ok())) };
}

let root = "";
let cleanup: () => void = () => undefined;
let sandbox: BacTest;
let h: HoteTest;
let work = "";
const covered = new Set<string>();

async function ok(method: "GET" | "POST", route: string, data: Record<string, unknown> = {}) {
  const url =
    `/api/sandbox/git/${route}` +
    (method === "GET" && Object.keys(data).length
      ? `?${new URLSearchParams(data as Record<string, string>).toString()}`
      : "");
  const r = await appelerHote(h, method, url, method === "POST" ? data : undefined);
  return { status: r.statut, body: verifierToolhost(method, url, r, covered) as Record<string, unknown> };
}

beforeEach(async () => {
  [root, cleanup] = dossierTemporaire("elpis-ct-git-");
  sandbox = new BacTest(root, "hugo");
  work = sandbox.sandboxPath;
  forgetLegacySeen();
  const agent = new AgentClient(sandbox);
  h = await hoteTest(undefined, { bacFichiers: { racine: async () => work, agent: async () => agent } });
});

afterEach(async () => {
  await h.fermer();
  await sandbox.arreter();
  await arreterRelais();
  cleanup();
});

/** `git init` through the route, initial branch `main`. */
async function initRepo(dir: string): Promise<void> {
  await ok("POST", "init", { dir });
  git(path.join(work, dir), "symbolic-ref", "HEAD", "refs/heads/main");
}

function writeAndCommit(repo: string, file: string, content: string, message: string): void {
  writeFileSync(path.join(work, repo, file), content);
  git(path.join(work, repo), "add", file);
  git(path.join(work, repo), "commit", "-q", "-m", message);
}

describe.skipIf(!PYTHON)("REST contracts: sandbox git, local routes (real tool host)", () => {
  it("repos, status, branches, log, diffs, tree, reading a file of a commit", async () => {
    expect((await ok("GET", "status", { repo: "absent" })).body).toEqual({ is_repo: false });
    await initRepo("p");
    writeAndCommit("p", "a.txt", "a\n", "premier");
    writeAndCommit("p", "b.txt", "b\n", "second");
    git(path.join(work, "p"), "branch", "dev");
    writeFileSync(path.join(work, "p", "a.txt"), "a2\n");
    writeFileSync(path.join(work, "p", "nouveau.txt"), "n\n");
    writeFileSync(path.join(work, "p", "b.txt"), "b2\n");
    git(path.join(work, "p"), "add", "b.txt");
    expect((await ok("GET", "repos")).body["repos"]).toHaveLength(1);
    const status = (await ok("GET", "status", { repo: "p" })).body;
    expect(status).toMatchObject({ is_repo: true, branch: "main" });
    expect((await ok("GET", "branches", { repo: "p" })).body).toMatchObject({
      current: "main",
      local: ["dev", "main"],
    });
    const journal = (await ok("GET", "log", { repo: "p", n: "5" })).body["commits"] as { hash: string }[];
    expect(journal).toHaveLength(2);
    await ok("GET", "diff", { repo: "p", path: "a.txt" });
    await ok("GET", "diff", { repo: "p", staged: "1" });
    const hash = journal[0]?.hash ?? "";
    expect((await ok("GET", "commit-diff", { repo: "p", hash })).body["files"]).toHaveLength(1);
    expect((await ok("GET", "show-file", { repo: "p", hash, path: "a.txt" })).body).toEqual({
      content: "a\n",
    });
    expect((await ok("GET", "tree", { repo: "p" })).body["items"]).toHaveLength(3);
    expect((await ok("GET", "show-file", { repo: "p", hash })).status).toBe(400);
  }, 60_000);

  it("index, commit, branches, conflicting merge then resolution, stash, rebase, restore", async () => {
    await initRepo("q");
    git(path.join(work, "q"), "config", "user.name", "Moi");
    git(path.join(work, "q"), "config", "user.email", "moi@example.org");
    writeAndCommit("q", "f.txt", "base\n", "base");
    writeFileSync(path.join(work, "q", "g.txt"), "g\n");
    await ok("POST", "stage", { repo: "q", paths: ["g.txt"] });
    await ok("POST", "unstage", { repo: "q", paths: ["g.txt"] });
    await ok("POST", "discard", { repo: "q", paths: ["g.txt"] });
    writeFileSync(path.join(work, "q", "g.txt"), "g\n");
    await ok("POST", "stage", { repo: "q" });
    expect((await ok("POST", "commit", { repo: "q", message: "ajout g" })).body["ok"]).toBe(true);
    expect((await ok("POST", "commit", { repo: "q", message: "" })).status).toBe(400);
    await ok("POST", "checkout", { repo: "q", branch: "autre", create: true });
    writeAndCommit("q", "f.txt", "autre\n", "côté autre");
    await ok("POST", "checkout", { repo: "q", branch: "main" });
    writeAndCommit("q", "f.txt", "principal\n", "côté main");
    const preview = (await ok("GET", "merge-preview", { repo: "q", branch: "autre" })).body;
    expect(preview["commits"]).toHaveLength(1);
    const merge = (await ok("POST", "merge", { repo: "q", branch: "autre" })).body;
    expect(merge).toMatchObject({ ok: false, conflicts: true, conflicted_files: ["f.txt"] });
    await ok("POST", "abort", { repo: "q" });
    await ok("POST", "merge", { repo: "q", branch: "autre" });
    writeFileSync(path.join(work, "q", "f.txt"), "à la main\n");
    await ok("POST", "stage", { repo: "q", paths: ["f.txt"] });
    expect((await ok("GET", "status", { repo: "q" })).body).toMatchObject({ operation: "merge" });
    expect((await ok("POST", "continue", { repo: "q" })).body).toEqual({ ok: true });
    git(path.join(work, "q"), "reset", "-q", "--hard", "HEAD~1");
    await ok("POST", "merge", { repo: "q", branch: "autre" });
    expect((await ok("POST", "merge-resolve", { repo: "q", strategy: "incoming" })).body).toMatchObject({
      resolved: 1,
      all_resolved: true,
    });
    await ok("POST", "checkout", { repo: "q", branch: "neuve", create: true });
    writeAndCommit("q", "h.txt", "h\n", "sur neuve");
    await ok("POST", "checkout", { repo: "q", branch: "main" });
    expect((await ok("POST", "merge", { repo: "q", branch: "neuve" })).body).toMatchObject({
      ok: true,
      conflicts: false,
    });
    writeFileSync(path.join(work, "q", "f.txt"), "modifié\n");
    expect((await ok("POST", "stash", { repo: "q", action: "push" })).status).toBe(200);
    await ok("POST", "stash", { repo: "q", action: "pop" });
    git(path.join(work, "q"), "checkout", "--", "f.txt");
    await ok("POST", "checkout", { repo: "q", branch: "autre" });
    writeAndCommit("q", "i.txt", "i\n", "sur autre");
    await ok("POST", "rebase", { repo: "q", branch: "main" });
    const last = (await ok("GET", "log", { repo: "q", n: "3" })).body["commits"] as { hash: string }[];
    await ok("POST", "restore-commit", { repo: "q", hash: last[2]?.hash ?? "" });
    await ok("POST", "revert-last", { repo: "q" });
    git(path.join(work, "q"), "remote", "add", "local", path.join(work, "p"));
    expect((await ok("POST", "fetch", { repo: "q" })).body).toEqual({
      ok: true,
      skipped: [{ remote: "local", reason: "scheme" }],
    });
    await ok("POST", "remote", { repo: "q", url: "http://192.0.2.50/x.git", name: "origin" });
  }, 90_000);

  it("cloning into an existing non-empty folder is refused", async () => {
    mkdirSync(path.join(work, "plein"));
    writeFileSync(path.join(work, "plein", "x"), "x");
    expect((await ok("POST", "clone", { url: "http://192.0.2.50/x.git", dir: "plein" })).status).toBe(409);
  }, 30_000);
});

describe.skipIf(!PYTHON || !IP)(
  "REST contracts: sandbox git, network through the relay (upstream on the local network)",
  () => {
    let upstream: Amont;
    let relay: { port: number; close(): Promise<void> };
    let url = "";

    beforeEach(async () => {
      upstream = await demarrerAmont(root);
      relay = await tcpRelay(IP as string, Number(new URL(upstream.url).port));
      url = `http://${IP}:${relay.port}/depot.git`;
    });

    afterEach(async () => {
      await relay.close();
      await upstream.fermer();
    });

    it("clone, pull, push, fetch", async () => {
      const credentials = { cred_user: "u", cred_token: JETON, cred_origin: new URL(url).origin };
      expect((await ok("POST", "clone", { url, dir: "copie", ...credentials })).body).toMatchObject({
        ok: true,
        repo: "copie",
      });
      writeFileSync(path.join(upstream.src, "c.txt"), "c\n");
      git(upstream.src, "add", "c.txt");
      git(upstream.src, "commit", "-q", "-m", "c");
      git(upstream.src, "push", "-q", path.join(upstream.racine, "depot.git"), "main");
      expect((await ok("POST", "pull", { repo: "copie", ...credentials, rebase: false })).status).toBe(200);
      writeFileSync(path.join(work, "copie", "b.txt"), "b\n");
      await ok("POST", "stage", { repo: "copie" });
      await ok("POST", "commit", { repo: "copie", message: "b" });
      expect((await ok("POST", "push", { repo: "copie", ...credentials })).body).toMatchObject({
        ok: true,
      });
      expect((await ok("POST", "push", { repo: "copie", ...credentials })).body).toEqual({
        ok: true,
        message: "Already up to date",
      });
      git(path.join(work, "copie"), "remote", "add", "local", upstream.src);
    }, 90_000);

    it("every route of the domain has been queried", () => {
      const expected = routesDuDomaine("sandbox-git");
      expect([...covered].filter((k) => expected.includes(k)).sort()).toEqual([...expected].sort());
    });
  },
);
