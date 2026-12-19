// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-routes.test.ts — end-to-end tests of the host Git routes: real Python agent without a container, real git, TS relay, `git http-backend` upstream reached through a LAN address. */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { createServer, connect } from "node:net";
import type { AddressInfo, Server } from "node:net";
import { networkInterfaces } from "node:os";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { AgentClient, arreterRelais, forgetLegacySeen } from "../src/files";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { BacTest, dossierTemporaire, PYTHON } from "./files/aides";
import { BASIC, demarrerAmont, git, JETON } from "./files/amont-git";
import type { Amont } from "./files/amont-git";
import { creerAppToolhost } from "../src/app";
import { RAPPEL_ABSENT } from "../src/files/commun";
import type { RappelFichiers } from "../src/files/commun";
import { gitSettings } from "../src/git/repo";
import { gitRoutes } from "../src/git/routes";
import { configTest, entetes, journalMuet } from "./aides";

/** Private IPv4 address of the machine: the relay refuses loopback and allows the LAN. */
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

/** TCP relay from `ip:port` to the loopback upstream. */
async function tcpRelay(ip: string, port: number): Promise<{ port: number; close(): Promise<void> }> {
  const s: Server = createServer((c) => {
    const u = connect(port, "127.0.0.1");
    c.pipe(u);
    u.pipe(c);
    c.on("error", () => u.destroy());
    u.on("error", () => c.destroy());
  });
  await new Promise<void>((ok) => s.listen(0, ip, ok));
  return {
    port: (s.address() as AddressInfo).port,
    close: () => new Promise((ok) => s.close(() => ok())),
  };
}

let root: string;
let cleanup: () => void;
let sandbox: BacTest;
let app: FastifyInstance;
let work: string;
let callback: RappelFichiers;
const recorded: unknown[][] = [];

async function mountApp(b: BacTest, r: Partial<RappelFichiers> = {}): Promise<FastifyInstance> {
  const agent = new AgentClient(b);
  callback = {
    ...RAPPEL_ABSENT,
    enregistrerIdentifiantGit: async (account, ...a) => {
      recorded.push([account.user_id, ...a]);
      return account.username !== "";
    },
    ...r,
  };
  const a = await creerAppToolhost({
    tc: configTest(),
    familles: [
      {
        nom: "git",
        routes: gitRoutes({
          bac: { racine: async () => b.sandboxPath, agent: async () => agent },
          rappel: callback,
          journal: journalMuet,
        }),
      },
    ],
    journal: journalMuet,
  });
  return a;
}

async function call(
  method: "GET" | "POST",
  route: string,
  data?: Dict,
): Promise<{ status: number; body: Dict }> {
  const url =
    `/api/sandbox/git/${route}` +
    (method === "GET" && data ? `?${new URLSearchParams(data as Record<string, string>).toString()}` : "");
  const r = await app.inject({
    method: method,
    url,
    headers: {
      ...entetes(1, "alice"),
      ...(method === "POST" ? { "content-type": "application/json" } : {}),
    },
    ...(method === "POST" ? { payload: JSON.stringify(data ?? {}) } : {}),
  });
  return { status: r.statusCode, body: r.json() as Dict };
}

function refs(repo: string): string[] {
  return spawnSync("git", ["for-each-ref", "--format=%(refname)"], { cwd: repo, encoding: "utf-8" })
    .stdout.split(/\s+/u)
    .filter(Boolean);
}

function localRepo(name = "p"): string {
  git(work, "init", "-q", "-b", "main", name);
  const p = path.join(work, name);
  writeFileSync(path.join(p, "a.txt"), "a\n");
  git(p, "add", "a.txt");
  git(p, "commit", "-q", "-m", "a");
  return p;
}

beforeEach(async () => {
  [root, cleanup] = dossierTemporaire("elpis-git-routes-");
  sandbox = new BacTest(root, "alice");
  work = sandbox.sandboxPath;
  recorded.length = 0;
  forgetLegacySeen();
  app = await mountApp(sandbox);
});

afterEach(async () => {
  gitSettings.maxOutput = 8 << 20;
  await app.close();
  await sandbox.arreter();
  await arreterRelais();
  cleanup();
});

describe.skipIf(!PYTHON || !IP)("network through the relay (upstream on the local network)", () => {
  let upstream: Amont;
  let relay: { port: number; close(): Promise<void> };
  let url = "";
  /** Credentials typed for the server of the test. */
  const creds = () => ({ cred_user: "u", cred_token: JETON, cred_origin: new URL(url).origin });

  beforeEach(async () => {
    upstream = await demarrerAmont(root);
    relay = await tcpRelay(IP as string, Number(new URL(upstream.url).port));
    url = `http://${IP}:${relay.port}/depot.git`;
  });

  afterEach(async () => {
    await relay.close();
    await upstream.fermer();
  });

  it("clone, pull, push, fetch: credentials typed after the 401, never written; saved for the host, with the chosen scope", async () => {
    let r = await call("POST", "clone", { url, dir: "copie", ...creds() });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual({
      ok: true,
      repo: "copie",
      message: "Cloned into copie/",
      credentials_saved: true,
    });
    expect(recorded).toEqual([[1, url, "u", JETON, null]]);
    const config = readFileSync(path.join(work, "copie", ".git", "config"), "utf-8");
    expect(config).toContain(url);
    expect(config).not.toContain(JETON);
    expect(upstream.vus[0]?.[2]).toBeUndefined();
    expect(upstream.vus.slice(1).every(([, , a]) => a === BASIC)).toBe(true);
    const scoped = await call("POST", "clone", {
      url,
      dir: "copie-bornee",
      ...creds(),
      cred_scope: " equipe ",
    });
    expect(scoped.status, JSON.stringify(scoped.body)).toBe(200);
    expect(recorded.at(-1)).toEqual([1, url, "u", JETON, "equipe"]);

    writeFileSync(path.join(upstream.src, "c.txt"), "c\n");
    git(upstream.src, "add", "c.txt");
    git(upstream.src, "commit", "-q", "-m", "c");
    git(upstream.src, "push", "-q", path.join(upstream.racine, "depot.git"), "main");
    r = await call("POST", "pull", { repo: "copie", ...creds() });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(readFileSync(path.join(work, "copie", "c.txt"), "utf-8")).toBe("c\n");

    writeFileSync(path.join(work, "copie", "b.txt"), "b\n");
    expect((await call("POST", "stage", { repo: "copie" })).status).toBe(200);
    r = await call("POST", "commit", { repo: "copie", message: "b" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    r = await call("POST", "push", { repo: "copie", ...creds() });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const log = spawnSync("git", ["log", "-1", "--format=%s|%an", "main"], {
      cwd: path.join(upstream.racine, "depot.git"),
      encoding: "utf-8",
    });
    expect(log.stdout.trim()).toBe("b|alice");

    git(path.join(work, "copie"), "remote", "add", "local", upstream.src);
    upstream.vus.length = 0;
    r = await call("POST", "fetch", { repo: "copie" });
    expect(r.status, JSON.stringify(r.body)).toBe(400);
    expect(upstream.vus.length).toBeGreaterThan(0);
    expect(upstream.vus.every(([, , a]) => a === undefined)).toBe(true);
    const skippedReply = {
      status: 200,
      body: { ok: true, skipped: [{ remote: "local", reason: "scheme" }] },
    };
    expect(await call("POST", "fetch", { repo: "copie", ...creds() })).toEqual(skippedReply);
    await app.close();
    app = await mountApp(sandbox, {
      gitCredential: async () => ({ username: "u", token: JETON, host: `${IP}:${relay.port}` }),
    });
    expect(await call("POST", "fetch", { repo: "copie" })).toEqual(skippedReply);
  }, 90_000);

  it("public repo: typed credentials are never presented to it, so never saved", async () => {
    const folder = path.join(root, "public");
    mkdirSync(folder);
    const publicUpstream = await demarrerAmont(folder, false);
    const tcp = await tcpRelay(IP as string, Number(new URL(publicUpstream.url).port));
    try {
      const r = await call("POST", "clone", {
        url: `http://${IP}:${tcp.port}/depot.git`,
        dir: "publique",
        ...creds(),
        cred_scope: "",
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({ ok: true, repo: "publique", credentials_saved: false });
      expect(recorded).toEqual([]);
      expect(publicUpstream.vus.length).toBeGreaterThan(0);
      expect(publicUpstream.vus.every(([, , a]) => a === undefined)).toBe(true);
    } finally {
      await tcp.close();
      await publicUpstream.fermer();
    }
  });

  it("push: git configuration followed, nothing new → 'Already up to date'", async () => {
    expect((await call("POST", "clone", { url, dir: "copie", ...creds() })).status).toBe(200);
    const c = path.join(work, "copie");
    git(c, "branch", "autre");
    git(c, "config", "remote.origin.push", "refs/heads/*:refs/heads/revue/*");
    git(c, "tag", "-a", "v1", "-m", "v1");
    git(c, "config", "push.followTags", "true");
    let r = await call("POST", "push", { repo: "copie", ...creds() });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(refs(path.join(upstream.racine, "depot.git"))).toEqual([
      "refs/heads/main",
      "refs/heads/revue/autre",
      "refs/heads/revue/main",
      "refs/tags/v1",
    ]);
    r = await call("POST", "push", { repo: "copie", ...creds() });
    expect(r).toEqual({ status: 200, body: { ok: true, message: "Already up to date" } });
  }, 90_000);

  it("push: deletion refused with 409, upstream rejection with 400, unrequested rewrite with 409", async () => {
    expect((await call("POST", "clone", { url, dir: "copie", ...creds() })).status).toBe(200);
    const c = path.join(work, "copie");
    git(c, "config", "remote.origin.push", ":refs/heads/main");
    let r = await call("POST", "push", { repo: "copie", ...creds() });
    expect(r.status).toBe(409);
    expect(r.body["detail"]).toContain("deletion of refs/heads/main refused");
    expect(refs(path.join(upstream.racine, "depot.git"))).toEqual(["refs/heads/main"]);
    git(c, "config", "--unset", "remote.origin.push");

    writeFileSync(path.join(upstream.src, "z.txt"), "z\n");
    git(upstream.src, "add", "z.txt");
    git(upstream.src, "commit", "-q", "-m", "z");
    git(upstream.src, "push", "-q", path.join(upstream.racine, "depot.git"), "main");
    writeFileSync(path.join(c, "b.txt"), "b\n");
    git(c, "add", "b.txt");
    git(c, "commit", "-q", "-m", "b");
    r = await call("POST", "push", { repo: "copie", ...creds() });
    expect(r.status, JSON.stringify(r.body)).toBe(400);
    expect(r.body["detail"]).toContain("rejected");
    git(c, "config", "remote.origin.push", "+refs/heads/main:refs/heads/main");
    r = await call("POST", "push", { repo: "copie", ...creds() });
    expect(r.status).toBe(409);
    expect(r.body["detail"]).toContain("forced");
  }, 90_000);

  it("clone: occupied target 409, failure 400 leaving nothing behind, invalid name 400; new branch pushed and tracked", async () => {
    mkdirSync(path.join(work, "plein"));
    writeFileSync(path.join(work, "plein", "x"), "x");
    expect((await call("POST", "clone", { url, dir: "plein", ...creds() })).status).toBe(409);
    const r = await call("POST", "clone", { url: url.replace("depot.git", "absent.git"), ...creds() });
    expect(r.status).toBe(400);
    expect(existsSync(path.join(work, "absent"))).toBe(false);
    expect((await call("POST", "clone", { url, dir: "../x", ...creds() })).status).toBe(400);

    expect((await call("POST", "clone", { url, dir: "copie", ...creds() })).status).toBe(200);
    expect((await call("POST", "checkout", { repo: "copie", branch: "neuve", create: true })).status).toBe(
      200,
    );
    expect((await call("POST", "push", { repo: "copie", ...creds() })).status).toBe(200);
    expect(refs(path.join(upstream.racine, "depot.git"))).toContain("refs/heads/neuve");
    const tracked = spawnSync("git", ["rev-parse", "--abbrev-ref", "neuve@{upstream}"], {
      cwd: path.join(work, "copie"),
      encoding: "utf-8",
    }).stdout.trim();
    expect(tracked).toBe("origin/neuve");
  }, 90_000);
});

describe.skipIf(!PYTHON)("local routes through the agent", () => {
  it("refusals of the relay and the guard: no remote 400, metadata 403, file:// 403", async () => {
    localRepo();
    let r = await call("POST", "push", { repo: "p" });
    expect(r.status).toBe(400);
    expect(r.body["detail"]).toContain("not found");
    git(path.join(work, "p"), "remote", "add", "origin", "http://169.254.169.254/x.git");
    r = await call("POST", "push", { repo: "p" });
    expect(r.status).toBe(403);
    expect(r.body["detail"]).toContain("SSRF protection");
    expect((await call("POST", "remote", { repo: "p", url: "file:///etc/passwd" })).status).toBe(403);
    expect((await call("POST", "remote", { repo: "p", url: "http://127.0.0.1:9/x.git" })).status).toBe(403);
  }, 60_000);

  it("sandbox repos and current branch (detached HEAD, worktree, repo inside a repo)", async () => {
    git(work, "init", "-q", "-b", "main", "a");
    git(path.join(work, "a"), "commit", "-q", "--allow-empty", "-m", "x");
    git(path.join(work, "a"), "checkout", "-q", "--detach");
    git(work, "init", "-q", "-b", "dev", "g/b");
    git(path.join(work, "a"), "worktree", "add", "-q", "-b", "arbre", path.join(work, "w", "arbre"));
    const r = await call("GET", "repos");
    expect(r.status).toBe(200);
    const repos = Object.fromEntries((r.body["repos"] as Dict[]).map((x) => [x["path"], x["branch"]]));
    expect(repos).toEqual({ a: "(HEAD)", "g/b": "dev", "w/arbre": "arbre" });
  }, 60_000);

  it("init in a subfolder; discarding changes: an untracked file, outside the repo or behind a link, is never deleted", async () => {
    let r = await call("POST", "init", { dir: "neuf/sous" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(existsSync(path.join(work, "neuf", "sous", ".git"))).toBe(true);
    writeFileSync(path.join(work, "neuf", "sous", "tmp.txt"), "x");
    writeFileSync(path.join(work, "garde.txt"), "x");
    r = await call("POST", "discard", { repo: "neuf/sous", paths: ["tmp.txt", "../../garde.txt"] });
    expect(r.status).toBe(400);
    expect(existsSync(path.join(work, "neuf", "sous", "tmp.txt"))).toBe(true);
    expect(existsSync(path.join(work, "garde.txt"))).toBe(true);

    const p = localRepo("r");
    mkdirSync(path.join(work, "autre"));
    writeFileSync(path.join(work, "autre", "precieux.txt"), "x");
    symlinkSync("../autre", path.join(p, "lnk"));
    mkdirSync(path.join(p, "vrai"));
    writeFileSync(path.join(p, "vrai", "neuf.txt"), "x");
    for (const relPath of ["lnk/precieux.txt", "vrai/neuf.txt"])
      expect((await call("POST", "discard", { repo: "r", paths: [relPath] })).status, relPath).toBe(400);
    expect(existsSync(path.join(work, "autre", "precieux.txt"))).toBe(true);
    expect(existsSync(path.join(p, "vrai", "neuf.txt"))).toBe(true);
  }, 60_000);

  it("panel actions signed by the account, no identity to type: fresh repo without identity, and repo carrying the assistant's (it stays in its configuration)", async () => {
    const signatures = (d: string, n = 1): string[] =>
      spawnSync("git", ["log", `-${n}`, "--format=%an <%ae> | %cn <%ce>"], { cwd: d, encoding: "utf-8" })
        .stdout.trim()
        .split("\n");
    const localIdentity = (d: string): string =>
      spawnSync("git", ["config", "--local", "--get-regexp", "^user\\."], {
        cwd: d,
        encoding: "utf-8",
      }).stdout.trim();
    let r = await call("POST", "init", { dir: "sans-identite" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const fresh = path.join(work, "sans-identite");
    expect(localIdentity(fresh)).toBe("");
    writeFileSync(path.join(fresh, "a.txt"), "a\n");
    r = await call("POST", "stage", { repo: "sans-identite", paths: ["a.txt"] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    r = await call("POST", "commit", { repo: "sans-identite", message: "premier" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(signatures(fresh)).toEqual(["alice <alice@elpis> | alice <alice@elpis>"]);
    expect(localIdentity(fresh)).toBe("");
    // The assistant's identity is set in the repo, but a panel action stays the account's.
    spawnSync("git", ["config", "--local", "user.name", "alice (Elpis agent)"], { cwd: fresh });
    spawnSync("git", ["config", "--local", "user.email", "alice@elpis.local"], { cwd: fresh });
    writeFileSync(path.join(fresh, "a.txt"), "b\n");
    await call("POST", "stage", { repo: "sans-identite", paths: ["a.txt"] });
    r = await call("POST", "commit", { repo: "sans-identite", message: "second" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    r = await call("POST", "revert-last", { repo: "sans-identite" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(signatures(fresh, 2)).toEqual([
      "alice <alice@elpis> | alice <alice@elpis>",
      "alice <alice@elpis> | alice <alice@elpis>",
    ]);
    expect(localIdentity(fresh)).toContain("alice (Elpis agent)");
  });

  it("`~` is a repo name; status, branches, log, diff, tree, commit-diff, show-file", async () => {
    git(work, "init", "-q", "-b", "main", "~");
    let r = await call("GET", "status", { repo: "~" });
    expect(r.body["is_repo"]).toBe(true);
    expect(r.body["branch"]).toBe("main");
    expect((await call("GET", "status")).body).toEqual({ is_repo: false });

    const p = localRepo();
    const h = spawnSync("git", ["rev-parse", "HEAD"], { cwd: p, encoding: "utf-8" }).stdout.trim();
    r = await call("GET", "commit-diff", { repo: "p", hash: h });
    expect(r.body).toEqual({ files: [{ status: "A", path: "a.txt" }] });
    writeFileSync(path.join(p, "gros.txt"), "x".repeat(5000));
    git(p, "add", "gros.txt");
    git(p, "commit", "-q", "-m", "gros");
    gitSettings.maxOutput = 1000;
    r = await call("GET", "show-file", { repo: "p", hash: "HEAD", path: "gros.txt" });
    expect(r.status).toBe(413);
    writeFileSync(path.join(p, "gros.txt"), "y".repeat(5000));
    expect((await call("GET", "diff", { repo: "p" })).body["truncated"]).toBe(true);
    gitSettings.maxOutput = 8 << 20;
    r = await call("GET", "status", { repo: "p" });
    expect(r.body["modified"]).toEqual([{ path: "gros.txt", status: "M", add: 1, del: 1 }]);
    r = await call("GET", "log", { repo: "p", n: "1" });
    expect((r.body["commits"] as Dict[]).map((c) => c["message"])).toEqual(["gros"]);
    r = await call("GET", "tree", { repo: "p" });
    expect((r.body["items"] as Dict[]).map((i) => i["name"])).toEqual(["a.txt", "gros.txt"]);
    expect((await call("POST", "checkout", { repo: "p", branch: "feat", create: true })).status).toBe(200);
    expect((await call("GET", "branches", { repo: "p" })).body["current"]).toBe("feat");
    expect((await call("POST", "checkout", { repo: "p", branch: "-x", create: true })).status).toBe(400);
  }, 60_000);

  it("pull of a branch tracking a local branch: merge only, no network", async () => {
    const p = localRepo();
    git(p, "checkout", "-q", "-b", "feature", "--track", "main");
    git(p, "checkout", "-q", "main");
    writeFileSync(path.join(p, "b.txt"), "b\n");
    git(p, "add", "b.txt");
    git(p, "commit", "-q", "-m", "b");
    git(p, "checkout", "-q", "feature");
    const r = await call("POST", "pull", { repo: "p" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(existsSync(path.join(p, "b.txt"))).toBe(true);
  }, 60_000);

  it("commit restore: dirty → 409, forced → tagged backup; revert of the last commit", async () => {
    const p = localRepo();
    const first = spawnSync("git", ["rev-parse", "HEAD"], { cwd: p, encoding: "utf-8" }).stdout.trim();
    writeFileSync(path.join(p, "a.txt"), "deux\n");
    git(p, "commit", "-q", "-am", "deux");
    writeFileSync(path.join(p, "a.txt"), "sale\n");
    let r = await call("POST", "restore-commit", { repo: "p", hash: first });
    expect(r.status).toBe(409);
    r = await call("POST", "restore-commit", { repo: "p", hash: first, force: true });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(String(r.body["backup_ref"])).toMatch(/^restore-backup-\d+$/u);
    expect(readFileSync(path.join(p, "a.txt"), "utf-8")).toBe("a\n");
    expect(refs(p)).toContain(`refs/tags/${String(r.body["backup_ref"])}`);
    r = await call("POST", "revert-last", { repo: "p" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(readFileSync(path.join(p, "a.txt"), "utf-8")).toBe("deux\n");
  }, 60_000);

  it("passive refresh: stopped container → 503, neither restarted nor agent started", async () => {
    localRepo();
    let wakeups = 0;
    const stopped = new (class extends BacTest {
      override async ensureRunning() {
        wakeups++;
        return super.ensureRunning();
      }
    })(root, "alice");
    stopped.running = false;
    await app.close();
    app = await mountApp(stopped);
    for (const [route, q] of [
      ["status", { repo: "p" }],
      ["repos", {}],
      ["tree", { repo: "p" }],
    ] as const)
      expect((await call("GET", route, q)).status, route).toBe(503);
    expect(wakeups).toBe(0);
    expect(stopped.demarrages).toBe(0);
  }, 60_000);
});

describe.skipIf(!PYTHON)("log and merge-preview with separators inside a field", () => {
  function commit(cwd: string, author: string, subject: string, date: string): string {
    const env = {
      ...process.env,
      GIT_AUTHOR_NAME: author,
      GIT_AUTHOR_EMAIL: "a@x",
      GIT_AUTHOR_DATE: `${date} +0000`,
      GIT_COMMITTER_NAME: "c",
      GIT_COMMITTER_EMAIL: "c@x",
      GIT_COMMITTER_DATE: `${date} +0000`,
    };
    spawnSync("git", ["commit", "-q", "--allow-empty", "-m", subject], { cwd, env });
    return spawnSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf-8" }).stdout.trim();
  }

  it("a `|`, a tab or a quote in an author or a subject is kept", async () => {
    git(work, "init", "-q", "-b", "main", "p");
    const p = path.join(work, "p");
    commit(p, "A | B", "first | with pipe", "1700000000");
    commit(p, "C", 'tab\there "quoted"', "1700000100");
    git(p, "switch", "-q", "-c", "dev");
    commit(p, "D | E", "side | change", "1700000200");
    git(p, "switch", "-q", "main");
    const log = await call("GET", "log", { repo: "p" });
    expect(log.body["commits"]).toMatchObject([
      { author: "C", message: 'tab\there "quoted"' },
      { author: "A | B", message: "first | with pipe" },
    ]);
    const preview = await call("GET", "merge-preview", { repo: "p", branch: "dev" });
    expect(preview.body["commits"]).toMatchObject([{ message: "side | change", author: "D | E" }]);
  }, 60_000);
});
