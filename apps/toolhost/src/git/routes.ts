// SPDX-License-Identifier: MIT
/** apps/toolhost/src/git/routes.ts — the editor's Git routes: git through the container's agent, network through the authenticating relay (token for the exact host), repositories of the sandbox. */
import { estErreurAgent } from "@elpis/sandbox";
import { HttpError, urlsplit, warnThrottled, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  gitCheckoutBodySchema,
  gitPathsBodySchema,
  gitCloneBodySchema,
  gitCommitBodySchema,
  gitConfigBodySchema,
  gitRepoBodySchema,
  gitMergeBodySchema,
  gitInitBodySchema,
  gitPushBodySchema,
  gitRebaseBodySchema,
  gitStashBodySchema,
  gitRemoteBodySchema,
  gitResolveBodySchema,
  gitRestoreCommitBodySchema,
  gitPullBodySchema,
} from "@elpis/contracts";
import { RelayRefused } from "@elpis/sandbox/shared";
import {
  AgentError,
  agentHttp,
  findRepos,
  pull,
  REMOTE_SCHEMES,
  remoteBlockReason,
  remoteUrl,
  remoteUrls,
  run,
  runNetwork,
} from "../files";
import type { AgentClient, GitResult, StatEntry } from "../files";
import { intParam, parseBody, parseParams, textParam } from "@elpis/http";
import { ErreurCheminBac, lexicalRel, resolveUsername } from "@elpis/security";
import type { FastifyRequest } from "fastify";
import type { z } from "zod";

import type { DefinitionRoute } from "../app";
import { arbre, reponseJson, TREE_MAX_ENTRIES, uidDe, une } from "../files/commun";
import type { ContexteFichiers } from "../files/commun";
import { redactedCause } from "../redacted-cause";
import {
  aheadBehind,
  inConflict,
  outputLines,
  readCommitInfo,
  readLog,
  readNameStatus,
  readNumstat,
  readShortLog,
  readStatus,
  splitWords,
} from "./outputs";

/** Output kept from one git command (diff, show…); tests can change it. */
export const gitSettings = { maxOutput: 8 << 20 };
/** Network operations and clock, which tests can replace. */
export const gitNetwork = { runNetwork, pull, remoteBlockReason, now: (): number => Date.now() / 1000 };

const REF_RE = /^[A-Za-z0-9._/@~^+-]{1,255}$/u;
const HASH_RE = /^[0-9a-fA-F]{4,64}$/u;
const CLONE_NAME = /\/([^/]+?)(?:\.git)?\/?$/u;
const TREE_MAX_DEPTH = 40;
const PUSH_KINDS: Readonly<Record<string, string>> = {
  " ": "updated",
  "*": "updated",
  "+": "forced",
  "-": "deleted",
  "!": "refused",
  "=": "up_to_date",
};

/** Credentials typed in a request, which take precedence over the connector's. */
interface TypedCredentials {
  readonly cred_user?: string | undefined;
  readonly cred_token?: string | undefined;
}

/** Query parameter of the repository (empty: the sandbox root). */
const REPO_QUERY = { repo: textParam().default("") };

/** Repository of a request: the agent of the account's sandbox and its path relative to /work (`""`: the root). */
interface Repo {
  readonly uid: number;
  readonly agent: AgentClient;
  readonly rel: string;
}

/** Name of a branch, remote or commit sent by the client; never an option (leading `-`). */
export function refArg(value: unknown, what = "reference"): string {
  const v = typeof value === "string" ? value.trim() : "";
  if (!v || v.startsWith("-") || !REF_RE.test(v)) throw new HttpError(400, `Invalid ${what}`);
  return v;
}

export function hashArg(value: unknown): string {
  const v = typeof value === "string" ? value.trim() : "";
  if (!HASH_RE.test(v)) throw new HttpError(400, "Invalid hash");
  return v;
}

export function pathsArg(paths: unknown): string[] {
  if (!Array.isArray(paths) || !paths.every((p) => typeof p === "string" && p !== ""))
    throw new HttpError(400, "paths: a list of paths");
  return paths as string[];
}

/** `p` (relative to the repository) as a path relative to /work when it stays in the repository (`..` resolved on the text). */
export function insideRepo(rel: string, p: string): string | null {
  if (!p || p.startsWith("/") || p.includes("\0")) return null;
  const parts: string[] = [];
  for (const c of p.split("/")) {
    if (c === "" || c === ".") continue;
    if (c === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(c);
  }
  if (!parts.length) return null;
  return (rel ? [rel, ...parts] : parts).join("/");
}

/** Refs of a `push --dry-run --porcelain`, sorted by flag. */
export function porcelainRefs(output: string): Record<string, string[]> {
  const result: Record<string, string[]> = {
    up_to_date: [],
    forced: [],
    updated: [],
    refused: [],
    deleted: [],
  };
  for (const line of outputLines(output)) {
    const kind = Object.hasOwn(PUSH_KINDS, line.charAt(0)) ? PUSH_KINDS[line.charAt(0)] : undefined;
    if (Array.from(line).length <= 2 || line.charAt(1) !== "\t" || kind === undefined) continue;
    const field = line.slice(2).split("\t", 1)[0] ?? "";
    const dst = field.slice(field.lastIndexOf(":") + 1);
    if (dst.startsWith("refs/")) result[kind]?.push(dst);
  }
  return result;
}

/** Folder name of a clone from its URL (`…/name.git` → `name`), `repo` by default. */
export function cloneName(url: string): string {
  return CLONE_NAME.exec(url)?.[1] ?? "repo";
}

/** Author of the panel's commits: the name of the identity envelope (the host has no account database). */
function author(uid: number): string {
  const name = resolveUsername(uid) || "user";
  return `${name} <${name}@elpis>`;
}

/** Identity of the panel's actions: the account, author and committer, even in a repository without one (new, cloned) or with the assistant's. */
function identity(uid: number): Record<string, string> {
  const name = resolveUsername(uid) || "user";
  const email = `${name}@elpis`;
  return {
    GIT_AUTHOR_NAME: name,
    GIT_AUTHOR_EMAIL: email,
    GIT_COMMITTER_NAME: name,
    GIT_COMMITTER_EMAIL: email,
  };
}

/** A refusal of the relay (403 for the guard, else 400) or of the agent, as an HTTP error. */
async function relayed<T>(op: () => Promise<T>): Promise<T> {
  try {
    return await op();
  } catch (e) {
    if (e instanceof RelayRefused) throw new HttpError(e.code === "blocked_remote" ? 403 : 400, e.message);
    if (estErreurAgent(e)) throw agentHttp(e, "Git");
    throw e;
  }
}

/** Received path relative to /work, without reading the disk (`~` is a name); outside the sandbox: 403. */
async function relativePath(ctx: ContexteFichiers, uid: number, path: string): Promise<string> {
  try {
    return lexicalRel(await ctx.bac.racine(uid), path, { tilde: false });
  } catch (e) {
    if (e instanceof ErreurCheminBac) throw new HttpError(403, "Path outside the sandbox");
    throw e;
  }
}

function pair(entries: readonly StatEntry[]): [StatEntry, StatEntry] {
  const [a, b] = entries;
  if (entries.length !== 2 || a === undefined || b === undefined)
    throw new AgentError("bad_response", `stat answered ${entries.length} entries for 2 paths`);
  return [a, b];
}

/** Repository `repo` of the account, or the root when it is one; 400 (not a repository), 403 (outside the sandbox), 404. */
async function openRepo(ctx: ContexteFichiers, uid: number, repo: string, passive = false): Promise<Repo> {
  const agent = await ctx.bac.agent(uid);
  const rel = repo ? await relativePath(ctx, uid, repo) : "";
  const [folder, marker] = pair(
    await relayed(() => agent.stat([rel, rel ? `${rel}/.git` : ".git"], { passive })),
  );
  if (
    (folder.kind === "link" && folder.outside === true) ||
    (folder.kind === "error" && folder.error === "outside_root")
  )
    throw new HttpError(403, "Path outside the sandbox");
  if (folder.kind !== "dir") throw new HttpError(404, `Folder not found: ${repo}`);
  if (marker.kind === "missing" || marker.kind === "error")
    throw new HttpError(
      400,
      repo ? `'${repo}' is not a Git repository` : "Parameter 'repo' required (path of the repository)",
    );
  return { uid, agent, rel };
}

/** `git <args>` in the repository; timeout: 504. */
async function git(d: Repo, args: readonly string[], o: { timeoutS?: number; passive?: boolean } = {}) {
  const r = await relayed(() =>
    run(d.agent, d.rel, args, {
      timeoutS: o.timeoutS ?? 30,
      maxOut: gitSettings.maxOutput,
      env: identity(d.uid),
      passive: o.passive ?? false,
    }),
  );
  if (r.timed_out) throw new HttpError(504, `git ${args[0] ?? ""}: timed out`);
  return r;
}

/** Credentials typed in the request, which take precedence over the connector's. */
function auth(data: TypedCredentials): [string, string] | null {
  const token = (data.cred_token ?? "").trim();
  return token ? [(data.cred_user ?? "").trim(), token] : null;
}

/** Request refused by the relay (policy, not authentication): 409 with its reasons. */
function throwRelayRefusal(r: GitResult): void {
  if (r.refus.length && !r.ok) throw new HttpError(409, safeSlice(r.refus.join("\n"), 0, 500));
}

function outputText(r: GitResult): string {
  return (r.stderr || r.stdout || "").trim();
}

/** Network command to `url` through the relay; timeout: 504, refusal of the relay: 409. */
async function network(
  ctx: ContexteFichiers,
  d: Repo,
  args: readonly string[],
  o: { url: string; data: TypedCredentials; pushRefs?: Iterable<string>; timeoutS?: number },
): Promise<GitResult> {
  const a = auth(o.data);
  const r = await relayed(() =>
    gitNetwork.runNetwork(d.agent, d.rel, args, {
      uid: d.uid,
      username: resolveUsername(d.uid) ?? "",
      url: o.url,
      source: ctx.rappel,
      ...(o.pushRefs !== undefined ? { pushRefs: o.pushRefs } : {}),
      ...(a ? { auth: a } : {}),
      timeoutS: o.timeoutS ?? 60,
      maxOut: gitSettings.maxOutput,
      env: identity(d.uid),
    }),
  );
  if (r.timed_out) throw new HttpError(504, `git ${args[0] ?? ""}: timed out`);
  throwRelayRefusal(r);
  return r;
}

/** 403 when `url` is not an allowed remote repository. */
async function checkUrl(ctx: ContexteFichiers, url: string, uid: number): Promise<void> {
  if (!url) throw new HttpError(400, "URL missing");
  const reason = await gitNetwork.remoteBlockReason(
    url,
    { user_id: uid, username: resolveUsername(uid) ?? "" },
    ctx.rappel,
  );
  if (reason) throw new HttpError(403, `URL refused (SSRF protection): ${reason}`);
}

/** Refs that `git push <args>` would update according to git itself; deletion, force not requested, rewritten tag: 409. */
async function pushedRefs(
  ctx: ContexteFichiers,
  d: Repo,
  args: readonly string[],
  o: { url: string; data: TypedCredentials; force: boolean },
): Promise<Set<string>> {
  const trial = await network(ctx, d, ["push", "--dry-run", "--porcelain", ...args], {
    url: o.url,
    data: o.data,
    pushRefs: [],
  });
  if (trial.returncode !== 0 && trial.returncode !== 1)
    throw new HttpError(400, safeSlice(outputText(trial), 0, 500));
  const p = porcelainRefs(trial.stdout);
  const n = (k: string): string[] => p[k] ?? [];
  if (n("refused").length || (trial.returncode === 1 && !n("updated").length && !n("forced").length))
    throw new HttpError(400, safeSlice(outputText(trial), 0, 500) || "Push refused by the remote repository");
  if (n("deleted").length)
    throw new HttpError(409, `Git relay: deletion of ${n("deleted").slice(0, 5).join(", ")} refused`);
  if (n("forced").length && !o.force)
    throw new HttpError(
      409,
      `Git relay: forced update of ${n("forced").slice(0, 5).join(", ")} not requested`,
    );
  const tags = n("forced").filter((r) => r.startsWith("refs/tags/"));
  if (tags.length)
    throw new HttpError(409, `Git relay: existing tag rewritten (${tags.slice(0, 5).join(", ")})`);
  return new Set([...n("updated"), ...n("forced")]);
}

/** Remote of the current branch, else origin; `.`: the branch tracks a local branch. */
async function trackedRemote(d: Repo): Promise<string> {
  const b = (await git(d, ["branch", "--show-current"])).stdout.trim();
  if (b) {
    const r = await git(d, ["config", "--get", `branch.${b}.remote`]);
    const name = r.stdout.trim();
    if (r.ok && name === ".") return ".";
    if (r.ok && name) return refArg(name, "branch remote");
  }
  return "origin";
}

/** "Pull (rebase)" rebases; "Pull" follows the repository's `pull.rebase`/`pull.ff`, fast-forward only by default. */
async function pullMode(d: Repo, rebase: boolean): Promise<string> {
  if (rebase) return "--rebase";
  const b = (await git(d, ["branch", "--show-current"])).stdout.trim();
  let value = "";
  for (const key of [...(b ? [`branch.${b}.rebase`] : []), "pull.rebase"]) {
    const r = await git(d, ["config", "--get", key]);
    if (r.ok && r.stdout.trim()) {
      value = r.stdout.trim().toLowerCase();
      break;
    }
  }
  if (["true", "merges", "interactive", "i", "m", "1", "yes", "on"].includes(value)) return "--rebase";
  const ff = await git(d, ["config", "--get", "pull.ff"]);
  const ffv = ff.ok ? ff.stdout.trim().toLowerCase() : "";
  if (ffv === "only") return "--ff-only";
  if (
    ["false", "0", "no", "off"].includes(value) ||
    ["false", "0", "no", "off", "true", "1", "yes", "on"].includes(ffv)
  )
    return "--no-rebase";
  return "--ff-only";
}

const DECODER = new TextDecoder("utf-8", { ignoreBOM: true });

/** The `.git/HEAD` files read in one request, `git branch --show-current` when HEAD is not a file of the repository. */
async function currentBranches(agent: AgentClient, repos: readonly string[]): Promise<Map<string, string>> {
  const heads = new Map(repos.map((p) => [p, p ? `${p}/.git/HEAD` : ".git/HEAD"] as const));
  const contents = await agent.readMany([...heads.values()], {
    maxFile: 4096,
    maxTotal: 1 << 20,
    passive: true,
  });
  const result = new Map<string, string>();
  for (const [p, f] of heads) {
    const raw = contents.get(f) ?? null;
    if (raw !== null) {
      const t = DECODER.decode(raw).trim();
      result.set(p, t.startsWith("ref: refs/heads/") ? t.slice("ref: refs/heads/".length) : "");
    } else {
      const r = await run(agent, p, ["branch", "--show-current"], {
        timeoutS: 10,
        maxOut: 4096,
        passive: true,
      });
      result.set(p, r.ok ? r.stdout.trim() : "");
    }
  }
  return result;
}

/** No folder between the repository and `target` is a link (the agent follows those of the parents). */
async function parentsWithoutLink(d: Repo, target: string): Promise<boolean> {
  const base = d.rel ? `${d.rel}/` : "";
  const parts = target.slice(base.length).split("/").slice(0, -1);
  const parents = parts.map((_, i) => base + parts.slice(0, i + 1).join("/"));
  if (!parents.length) return true;
  const entries = await relayed(() => d.agent.stat(parents));
  return entries.every((e) => e.kind === "dir" && !e.link);
}

const STATUS_ARGS: readonly (readonly string[])[] = [
  ["branch", "--show-current"],
  ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"],
  ["status", "--porcelain=v1", "-uall"],
  ["remote", "get-url", "origin"],
  ["diff", "--cached", "--numstat"],
  ["diff", "--numstat"],
];

async function readRepoStatus(ctx: ContexteFichiers, uid: number, repo: string): Promise<Dict> {
  let d: Repo;
  try {
    d = await openRepo(ctx, uid, repo, true);
  } catch (e) {
    if (e instanceof HttpError && [400, 403, 404].includes(e.statusCode)) return { is_repo: false };
    throw e;
  }
  const [branch, ab, st, remote, ns, ns2] = (await Promise.all(
    STATUS_ARGS.map((a) => git(d, a, { passive: true })),
  )) as [GitResult, GitResult, GitResult, GitResult, GitResult, GitResult];
  const [ahead, behind] = ab.returncode === 0 ? aheadBehind(ab.stdout) : [0, 0];
  const staged: Dict[] = [];
  const modified: Dict[] = [];
  const untracked: Dict[] = [];
  const conflicted: Dict[] = [];
  for (const line of readStatus(st.stdout)) {
    const { index: x, worktree: y } = line;
    const fpath = line.path.includes(" -> ") ? (line.path.split(" -> ").at(-1) ?? "") : line.path;
    if (inConflict(line)) {
      conflicted.push({ path: fpath, status: x + y });
      continue;
    }
    if (["A", "M", "D", "R", "C"].includes(x)) staged.push({ path: fpath, status: x });
    if (y === "M" || y === "D") modified.push({ path: fpath, status: y });
    else if (y === "?" && x === "?") untracked.push({ path: fpath });
  }
  const remoteText = remote.returncode === 0 ? remote.stdout.trim() : "";
  const index = new Map(readNumstat(ns.stdout).map((f) => [f.path, f]));
  const worktree = new Map(readNumstat(ns2.stdout).map((f) => [f.path, f]));
  for (const [list, stats] of [
    [staged, index],
    [modified, worktree],
  ] as const)
    for (const f of list) {
      const s = stats.get(f["path"] as string);
      f["add"] = s?.add ?? 0;
      f["del"] = s?.del ?? 0;
    }
  return {
    is_repo: true,
    repo: repo || ".",
    branch: branch.stdout.trim() || "(detached HEAD)",
    ahead,
    behind,
    remote_url: remoteText,
    staged,
    modified,
    untracked,
    conflicted,
    truncated: st.truncated,
  };
}

/** Conflicted files of a porcelain status (rule of `api_git_merge`). */
function mergeConflicts(output: string): string[] {
  const result: string[] = [];
  for (const line of outputLines(output)) {
    const chars = Array.from(line);
    if (
      (chars.length >= 4 && chars[0] === "U") ||
      (chars.length >= 4 && chars[1] === "U") ||
      ["AA", "DD"].includes(chars.slice(0, 2).join(""))
    )
      result.push(chars.slice(3).join(""));
  }
  return result;
}

function statusConflicts(output: string): string[] {
  return readStatus(output)
    .filter(inConflict)
    .map((l) => l.path);
}

function shortMessage(r: GitResult, n = 200): string {
  return safeSlice((r.stdout || r.stderr).trim(), 0, n);
}

export function gitRoutes(ctx: ContexteFichiers): DefinitionRoute[] {
  const route = (
    method: "GET" | "POST",
    name: string,
    handle: (q: FastifyRequest, uid: number) => Promise<unknown>,
  ): DefinitionRoute => ({
    methode: method,
    chemin: `/api/sandbox/git/${name}`,
    processus: ["toolhost"],
    acces: "enveloppe",
    traiter: async (q, r) => reponseJson(r, await handle(q, uidDe(q))),
  });
  const withRepo = <S extends z.ZodType<{ readonly repo?: string | undefined }>>(
    name: string,
    schema: S,
    handle: (d: Repo, data: z.output<S>) => Promise<unknown>,
  ): DefinitionRoute =>
    route("POST", name, async (q, uid) => {
      const data = parseBody(q, schema);
      return handle(await openRepo(ctx, uid, data.repo ?? ""), data);
    });

  return [
    route("GET", "repos", async (_q, uid) => {
      const agent = await ctx.bac.agent(uid);
      let repos: string[];
      let branches: Map<string, string>;
      try {
        const root = une(await agent.stat([".git"], { passive: true }));
        repos = (await findRepos(agent, { depth: 2, limit: 500, passive: true })).filter(
          (p) => !p.split("/").some((c) => c.startsWith(".")),
        );
        const kind = root.kind;
        if (kind === "dir" || kind === "file") repos.unshift("");
        branches = await currentBranches(agent, repos);
      } catch (e) {
        if (estErreurAgent(e)) throw agentHttp(e, "Git repositories");
        throw e;
      }
      const root = await ctx.bac.racine(uid);
      const rootName = root.slice(root.lastIndexOf("/") + 1);
      return {
        repos: repos.map((p) => ({
          path: p || ".",
          name: p ? p.slice(p.lastIndexOf("/") + 1) : rootName,
          branch: branches.get(p) || "(HEAD)",
        })),
      };
    }),
    route("GET", "status", (q, uid) =>
      readRepoStatus(ctx, uid, parseParams(q, { query: REPO_QUERY }).query.repo),
    ),
    route("GET", "branches", async (q, uid) => {
      const d = await openRepo(ctx, uid, parseParams(q, { query: REPO_QUERY }).query.repo);
      const r = await git(d, ["branch", "--format=%(refname:short)|%(HEAD)"]);
      const local: string[] = [];
      let current = "";
      for (const line of outputLines(r.stdout)) {
        const parts = line.split("|");
        const name = (parts[0] ?? "").trim();
        if (parts.length > 1 && (parts[1] ?? "").trim() === "*") current = name;
        local.push(name);
      }
      if (!current) current = (await git(d, ["branch", "--show-current"])).stdout.trim();
      const rr = await git(d, ["branch", "-r", "--format=%(refname:short)"]);
      const remote = outputLines(rr.stdout)
        .filter((b) => b.trim() && !b.includes("HEAD"))
        .map((x) => x.trim());
      return { current, local, remote };
    }),
    route("GET", "log", async (q, uid) => {
      const p = parseParams(q, { query: { ...REPO_QUERY, n: intParam().default(30) } }).query;
      const d = await openRepo(ctx, uid, p.repo);
      const n = Math.max(1, Math.min(p.n, 100));
      const r = await git(d, ["log", `-${n}`, "--format=%H%x00%h%x00%an%x00%ae%x00%at%x00%s"]);
      return { commits: readLog(r.stdout) };
    }),
    route("GET", "diff", async (q, uid) => {
      const p = parseParams(q, {
        query: { ...REPO_QUERY, path: textParam().default(""), staged: textParam().default("") },
      }).query;
      const d = await openRepo(ctx, uid, p.repo);
      const file = p.path;
      const args = ["diff", "--no-color"];
      if (p.staged === "1") args.push("--cached");
      if (file) args.push("--", file);
      const r = await git(d, args);
      return { diff: r.stdout, truncated: r.truncated };
    }),
    route("POST", "init", async (q, uid) => {
      const data = parseBody(q, gitInitBodySchema);
      const dir = (data.dir ?? "").trim();
      const agent = await ctx.bac.agent(uid);
      const d: Repo = { uid, agent, rel: dir ? await relativePath(ctx, uid, dir) : "" };
      if (d.rel) await relayed(() => d.agent.fsop("mkdir", { path: d.rel, parents: true }));
      const r = await git(d, ["init"]);
      if (r.returncode !== 0) throw new HttpError(500, r.stderr.trim());
      const name = (data.user_name ?? "").trim();
      const email = (data.user_email ?? "").trim();
      if (name) await git(d, ["config", "user.name", name]);
      if (email) await git(d, ["config", "user.email", email]);
      return { ok: true, repo: dir || ".", message: r.stdout.trim() };
    }),
    route("POST", "clone", async (q, uid) => {
      const data = parseBody(q, gitCloneBodySchema);
      const url = data.url.trim();
      if (!url) throw new HttpError(400, "URL required");
      await checkUrl(ctx, url, uid);
      let dir = (data.dir ?? "").trim();
      if (!dir) dir = cloneName(url);
      if (dir.includes("/") || dir.includes("\\") || dir.split("/").includes(".."))
        throw new HttpError(400, "Invalid folder name");
      const root: Repo = { uid, agent: await ctx.bac.agent(uid), rel: "" };
      const rel = await relativePath(ctx, uid, dir);
      if (!rel) throw new HttpError(400, "Invalid folder name");
      const target = une(await relayed(() => root.agent.stat([rel])));
      const existed = target.kind !== "missing";
      if (
        existed &&
        (target.kind !== "dir" ||
          (await relayed(() => root.agent.list(rel, { depth: 1, maxEntries: 1, hidden: true }))).entries
            .length)
      )
        throw new HttpError(409, `Folder '${dir}' already exists and is not empty`);
      let accepted: boolean;
      try {
        const r = await network(ctx, root, ["clone", "--progress", "--", url, rel], {
          url,
          data,
          timeoutS: 120,
        });
        if (r.returncode !== 0) throw new HttpError(400, safeSlice(outputText(r), 0, 500));
        accepted = r.identifiantsDemandes;
      } catch (e) {
        if (e instanceof HttpError) {
          try {
            await root.agent.fsop("remove", { path: rel, recursive: true, missing_ok: true });
            if (existed) await root.agent.fsop("mkdir", { path: rel, parents: true });
          } catch (ex) {
            if (!estErreurAgent(ex)) throw ex;
          }
        }
        throw e;
      }
      // Only credentials the upstream asked for (and accepted: the clone succeeded) are saved; a public repository never saw them.
      let saved = false;
      const token = (data.cred_token ?? "").trim();
      if (accepted && token) {
        try {
          saved = await ctx.rappel.enregistrerIdentifiantGit(
            { user_id: uid, username: q.identite?.username ?? "" },
            url,
            (data.cred_user ?? "").trim(),
            token,
            (data.provider_type ?? "").trim(),
            data.cred_scope === undefined ? null : data.cred_scope.trim(),
          );
        } catch (e) {
          warnThrottled("git: saving the pushed credentials", redactedCause(e));
          saved = false;
        }
      }
      return { ok: true, repo: dir, message: `Cloned into ${dir}/`, credentials_saved: saved };
    }),
    withRepo("stage", gitPathsBodySchema, async (d, data) => {
      const paths = pathsArg(data.paths ?? []);
      const r = await git(d, paths.length ? ["add", "--", ...paths] : ["add", "-A"]);
      if (r.returncode !== 0) throw new HttpError(400, r.stderr.trim());
      return { ok: true };
    }),
    withRepo("unstage", gitPathsBodySchema, async (d, data) => {
      const paths = pathsArg(data.paths ?? []);
      const r = await git(d, paths.length ? ["reset", "HEAD", "--", ...paths] : ["reset", "HEAD"]);
      if (r.returncode !== 0) throw new HttpError(400, r.stderr.trim());
      return { ok: true };
    }),
    withRepo("discard", gitPathsBodySchema, async (d, data) => {
      const paths = data.paths ?? [];
      if (!paths.length) {
        await git(d, ["checkout", "--", "."]);
        await git(d, ["clean", "-fd"]);
      } else
        for (const p of pathsArg(paths)) {
          const target = insideRepo(d.rel, p);
          if (target === null) continue;
          const r = await git(d, ["checkout", "--", p]);
          if (r.returncode !== 0 && (await parentsWithoutLink(d, target)))
            await relayed(() => d.agent.fsop("remove", { path: target, recursive: true, missing_ok: true }));
        }
      return { ok: true };
    }),
    withRepo("commit", gitCommitBodySchema, async (d, data) => {
      const msg = data.message.trim();
      if (!msg) throw new HttpError(400, "Message required");
      const r = await git(d, ["commit", "-m", msg, "--author", author(d.uid)]);
      if (r.returncode !== 0) throw new HttpError(400, safeSlice(r.stderr.trim() || r.stdout.trim(), 0, 500));
      return { ok: true, message: safeSlice(r.stdout.trim(), 0, 200) };
    }),
    withRepo("push", gitPushBodySchema, async (d, data) => {
      const remote = refArg(data.remote || "origin", "remote");
      let branch = data.branch ? refArg(data.branch, "branch") : "";
      const url = await relayed(() => remoteUrl(d.agent, d.rel, remote, { push: true }));
      const force = data.force === true;
      let args = force ? ["--force-with-lease"] : [];
      if (!branch) {
        const upstream = await git(d, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]);
        const config = await git(d, ["config", "--get-all", `remote.${remote}.push`]);
        const current = (await git(d, ["branch", "--show-current"])).stdout.trim();
        if (!upstream.ok && !config.stdout.trim() && current) {
          branch = refArg(current, "branch");
          args = [...args, "--set-upstream"];
        }
      }
      args = [...args, "--end-of-options", remote, ...(branch ? [branch] : [])];
      const refs = await pushedRefs(ctx, d, args, { url, data, force });
      if (!refs.size) return { ok: true, message: "Already up to date" };
      const r = await network(ctx, d, ["push", ...args], { url, data, pushRefs: refs });
      if (r.returncode !== 0) throw new HttpError(400, safeSlice(outputText(r), 0, 500));
      return { ok: true, message: safeSlice((r.stderr || r.stdout).trim(), 0, 200) };
    }),
    withRepo("pull", gitPullBodySchema, async (d, data) => {
      const mode = await pullMode(d, data.rebase === true);
      const remote = await trackedRemote(d);
      const a = auth(data);
      const r = await relayed(() =>
        gitNetwork.pull(d.agent, d.rel, remote, "", mode, {
          uid: d.uid,
          username: resolveUsername(d.uid) ?? "",
          source: ctx.rappel,
          timeoutS: 60,
          maxOut: gitSettings.maxOutput,
          ...(a ? { auth: a } : {}),
        }),
      );
      if (r.timed_out) throw new HttpError(504, "git pull: timed out");
      throwRelayRefusal(r);
      if (r.returncode !== 0) throw new HttpError(400, safeSlice(outputText(r), 0, 500));
      return { ok: true, message: shortMessage(r) };
    }),
    withRepo("fetch", gitRepoBodySchema, async (d) => {
      const skipped: string[] = [];
      for (const name of splitWords((await git(d, ["remote"])).stdout)) {
        const urls =
          name.startsWith("-") || !REF_RE.test(name)
            ? []
            : await relayed(() => remoteUrls(d.agent, d.rel, name));
        if (urls.length !== 1 || !REMOTE_SCHEMES.includes(urlsplit(urls[0] as string).scheme)) {
          skipped.push(name);
          continue;
        }
        const r = await network(
          ctx,
          d,
          ["fetch", "--prune", "--no-recurse-submodules", "--end-of-options", name],
          { url: urls[0] as string, data: {} },
        );
        if (r.returncode !== 0) throw new HttpError(400, safeSlice((r.stderr || "").trim(), 0, 300));
      }
      return { ok: true, ...(skipped.length ? { skipped: skipped } : {}) };
    }),
    withRepo("checkout", gitCheckoutBodySchema, async (d, data) => {
      const branch = refArg(data.branch, "branch");
      const args =
        data.create === true ? ["checkout", "-b", branch] : ["checkout", "--end-of-options", branch];
      const r = await git(d, args);
      if (r.returncode !== 0) throw new HttpError(400, safeSlice(outputText(r), 0, 500));
      return { ok: true, message: safeSlice((r.stderr || r.stdout).trim(), 0, 200) };
    }),
    withRepo("merge", gitMergeBodySchema, async (d, data) => {
      const branch = refArg(data.branch, "branch");
      const strategy = data.strategy ?? "";
      const args = ["merge", "--no-edit"];
      if (strategy === "theirs" || strategy === "ours") args.push("-X", strategy);
      args.push("--end-of-options", branch);
      const r = await git(d, args);
      if (r.returncode === 0)
        return { ok: true, conflicts: false, message: safeSlice(r.stdout.trim(), 0, 200) };
      const conflicts = mergeConflicts((await git(d, ["status", "--porcelain=v1"])).stdout);
      if (conflicts.length)
        return {
          ok: false,
          conflicts: true,
          conflicted_files: conflicts,
          message: `${conflicts.length} file(s) in conflict`,
        };
      const err = outputText(r);
      await git(d, ["merge", "--abort"]);
      throw new HttpError(400, safeSlice(err, 0, 500));
    }),
    withRepo("merge-abort", gitRepoBodySchema, async (d) => {
      if ((await git(d, ["merge", "--abort"])).returncode !== 0) await git(d, ["reset", "--hard", "HEAD"]);
      return { ok: true };
    }),
    withRepo("merge-resolve", gitResolveBodySchema, async (d, data) => {
      const strategy = data.strategy ?? "theirs";
      const files = [...(data.files ?? [])];
      if (files.includes("")) throw new HttpError(400, "files: a list of paths");
      if (!files.length) files.push(...statusConflicts((await git(d, ["status", "--porcelain=v1"])).stdout));
      for (const f of files) {
        await git(d, ["checkout", `--${strategy}`, "--", f]);
        await git(d, ["add", "--", f]);
      }
      const unresolved = statusConflicts((await git(d, ["status", "--porcelain=v1"])).stdout).length > 0;
      if (!unresolved) await git(d, ["commit", "--no-edit", "--author", author(d.uid)]);
      return { ok: true, resolved: files.length, all_resolved: !unresolved };
    }),
    route("GET", "merge-preview", async (q, uid) => {
      const p = parseParams(q, { query: { ...REPO_QUERY, branch: textParam().default("") } }).query;
      const d = await openRepo(ctx, uid, p.repo);
      const branch = refArg(p.branch, "branch");
      const rLog = await git(d, ["log", "--oneline", `HEAD..${branch}`, "--format=%h%x00%s%x00%an"]);
      const commits = readShortLog(rLog.stdout.trim());
      const rStat = await git(d, ["diff", "--numstat", `HEAD...${branch}`]);
      const files = readNumstat(rStat.stdout.trim());
      return {
        branch: branch,
        commits,
        files,
        total_add: files.reduce((n, f) => n + f.add, 0),
        total_del: files.reduce((n, f) => n + f.del, 0),
      };
    }),
    withRepo("rebase", gitRebaseBodySchema, async (d, data) => {
      const branch = (data.branch ?? "").trim();
      let r: GitResult;
      if (data.abort === true) r = await git(d, ["rebase", "--abort"]);
      else if (data.continue === true) r = await git(d, ["rebase", "--continue"]);
      else if (branch) r = await git(d, ["rebase", "--end-of-options", refArg(branch, "branch")]);
      else throw new HttpError(400, "Branch required");
      if (r.returncode !== 0) throw new HttpError(400, safeSlice(outputText(r), 0, 500));
      return { ok: true, message: shortMessage(r) };
    }),
    withRepo("stash", gitStashBodySchema, async (d, data) => {
      const action = data.action ?? "push";
      let r: GitResult;
      if (action === "push") {
        const msg = data.message ?? "";
        r = await git(d, ["stash", "push", ...(msg ? ["-m", msg] : [])]);
      } else if (action === "pop") r = await git(d, ["stash", "pop"]);
      else if (action === "list") {
        r = await git(d, ["stash", "list"]);
        return { ok: true, stashes: outputLines(r.stdout.trim()) };
      } else r = await git(d, ["stash", "drop"]);
      if (r.returncode !== 0) throw new HttpError(400, safeSlice(outputText(r), 0, 500));
      return { ok: true, message: shortMessage(r) };
    }),
    withRepo("remote", gitRemoteBodySchema, async (d, data) => {
      const url = data.url.trim();
      const name = refArg(data.name || "origin", "remote name");
      if (!url) throw new HttpError(400, "URL required");
      await checkUrl(ctx, url, d.uid);
      let r = await git(d, ["remote", "set-url", name, url]);
      if (r.returncode !== 0) r = await git(d, ["remote", "add", name, url]);
      if (r.returncode !== 0) throw new HttpError(400, safeSlice((r.stderr || "").trim(), 0, 300));
      return { ok: true };
    }),
    withRepo("config", gitConfigBodySchema, async (d, data) => {
      for (const key of ["user.name", "user.email"] as const) {
        const val = (data[key] ?? "").trim();
        if (val) await git(d, ["config", key, val]);
      }
      return { ok: true };
    }),
    route("GET", "tree", async (q, uid) => {
      const d = await openRepo(ctx, uid, parseParams(q, { query: REPO_QUERY }).query.repo, true);
      const list = await relayed(() =>
        d.agent.list(d.rel, {
          depth: TREE_MAX_DEPTH + 1,
          hidden: false,
          maxEntries: TREE_MAX_ENTRIES,
          passive: true,
        }),
      );
      const n = d.rel ? d.rel.length + 1 : 0;
      return {
        items: arbre(list.entries.map((e) => ({ ...e, path: e.path.slice(n) }))),
        truncated: list.truncated,
      };
    }),
    route("GET", "commit-diff", async (q, uid) => {
      const p = parseParams(q, { query: { ...REPO_QUERY, hash: textParam().default("") } }).query;
      const d = await openRepo(ctx, uid, p.repo);
      const h = hashArg(p.hash);
      const filesResult = await git(d, [
        "diff-tree",
        "--root",
        "--no-commit-id",
        "-r",
        "--name-status",
        "--end-of-options",
        h,
      ]);
      const files = readNameStatus(filesResult.stdout.trim());
      const r2 = await git(d, ["show", "--no-color", "--format=", "--end-of-options", h]);
      const diff = r2.returncode === 0 ? r2.stdout : "";
      const rInfo = await git(d, ["log", "-1", "--format=%s%x00%an%x00%at", "--end-of-options", h]);
      const info = rInfo.returncode === 0 ? readCommitInfo(rInfo.stdout.trim()) : null;
      const { message: msg, author, timestamp: ts } = info ?? { message: "", author: "", timestamp: 0 };
      return {
        files,
        diff,
        message: msg,
        author,
        timestamp: ts,
        truncated: r2.truncated || filesResult.truncated,
      };
    }),
    route("GET", "show-file", async (q, uid) => {
      const p = parseParams(q, {
        query: { ...REPO_QUERY, hash: textParam().default(""), path: textParam().default("") },
      }).query;
      const d = await openRepo(ctx, uid, p.repo);
      const h = p.hash;
      const file = p.path;
      if (!h || !file) throw new HttpError(400, "hash and path required");
      const r = await git(d, ["show", "--end-of-options", `${refArg(h, "hash")}:${file}`]);
      if (r.returncode !== 0) throw new HttpError(404, safeSlice(r.stderr.trim(), 0, 200));
      if (r.truncated)
        throw new HttpError(413, `File larger than ${gitSettings.maxOutput >> 20} MiB: not shown`);
      return { content: r.stdout };
    }),
    withRepo("restore-commit", gitRestoreCommitBodySchema, async (d, data) => {
      const h = hashArg(data.hash);
      const force = data.force === true;
      const cur = await git(d, ["rev-parse", "HEAD"]);
      const currentHead = cur.returncode === 0 ? cur.stdout.trim() : "";
      if (!currentHead) throw new HttpError(400, "Repository without a commit: nothing to restore.");
      const st = await git(d, ["status", "--porcelain=v1", "-uall"]);
      if (st.returncode !== 0)
        throw new HttpError(
          500,
          "Could not check the state of the working tree; restore cancelled: " +
            safeSlice((st.stderr || "").trim(), 0, 200),
        );
      let backup = "";
      if (st.stdout.trim()) {
        if (!force)
          throw new HttpError(
            409,
            "The working tree holds uncommitted changes that the restore would " +
              "overwrite. Commit them, discard them, or confirm the restore " +
              "(force): a backup will be created.",
          );
        backup = `restore-backup-${Math.trunc(gitNetwork.now())}`;
        await git(d, ["add", "-A"]);
        const bk = await git(d, [
          "commit",
          "-m",
          `Backup before the restore to ${h.slice(0, 8)}`,
          "--author",
          author(d.uid),
          "--allow-empty",
          "--no-verify",
        ]);
        if (bk.returncode !== 0)
          throw new HttpError(
            500,
            "Backup of the working tree failed; restore cancelled: " +
              safeSlice((bk.stderr || "").trim(), 0, 200),
          );
        await git(d, ["tag", backup]);
        await git(d, ["reset", currentHead]);
      }
      const r = await git(d, ["checkout", h, "--", "."]);
      if (r.returncode !== 0) throw new HttpError(400, safeSlice((r.stderr || "").trim(), 0, 300));
      const r2 = await git(d, [
        "commit",
        "-m",
        `Restore to ${h.slice(0, 8)}`,
        "--author",
        author(d.uid),
        "--allow-empty",
      ]);
      return {
        ok: true,
        message: r2.returncode === 0 ? safeSlice(r2.stdout.trim(), 0, 200) : "Files restored (not committed)",
        previous_head: currentHead,
        backup_ref: backup,
      };
    }),
    withRepo("revert-last", gitRepoBodySchema, async (d) => {
      const r = await git(d, ["revert", "HEAD", "--no-edit"]);
      if (r.returncode !== 0) {
        const err = (r.stderr || "").trim();
        await git(d, ["revert", "--abort"]);
        throw new HttpError(400, safeSlice(err, 0, 300));
      }
      return { ok: true, message: safeSlice((r.stdout || "").trim(), 0, 200) };
    }),
  ];
}
