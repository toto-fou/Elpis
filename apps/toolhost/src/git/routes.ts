// SPDX-License-Identifier: MIT
/** apps/toolhost/src/git/routes.ts — the editor's Git routes: git through the container's agent, network through the authenticating relay (token for the exact host), repositories of the sandbox. */
import { estErreurAgent } from "@elpis/sandbox";
import { HttpError, urlsplit, warnThrottled, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { GitOperation } from "@elpis/contracts";
import {
  gitCheckoutBodySchema,
  gitPathsBodySchema,
  gitCloneBodySchema,
  gitCommitBodySchema,
  gitFetchBodySchema,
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
import {
  agentHttp,
  findRepos,
  NOT_IN_INDEX,
  overwrittenBy,
  overwrittenByRebase,
  overwrittenByStash,
  pull,
  REMOTE_SCHEMES,
  remoteBlockReason,
  remoteUrl,
  remoteUrls,
  run,
  runNetwork,
  untrackedInPlaceOf,
} from "../files";
import type { AgentClient, EnteredCredentials, GitResult } from "../files";
import { intParam, parseBody, parseParams, textParam } from "@elpis/http";
import { resolveUsername } from "@elpis/security";
import type { FastifyRequest } from "fastify";
import type { z } from "zod";

import type { DefinitionRoute } from "../app";
import { arbre, reponseJson, TREE_MAX_ENTRIES, uidDe, une } from "../files/commun";
import type { ContexteFichiers } from "../files/commun";
import { redactedCause } from "../redacted-cause";
import { branchName, defaultBranch, isBranchName, SWITCH, tracking } from "./branches";
import { cloneArgs, cloneSource, removeFailedClone } from "./clone";
import {
  COMMIT_FORMAT,
  firstNames,
  inConflict,
  nulFields,
  outputLines,
  readCommits,
  readNameStatus,
  readNumstat,
  readRemotes,
  readRepoStatus,
  splitWords,
} from "./outputs";
import {
  abortOperation,
  conflictedFiles,
  continueOperation,
  currentOperation,
  refuseDuringOperation,
  resolveConflicts,
  stage,
  stagedInStash,
  unstage,
} from "./operation";
import {
  failureText,
  git,
  gitOnPaths,
  gitOrFail,
  gitSettings,
  identity,
  inTheWay,
  openRepo,
  refuseOverwriting,
  relativePath,
  relayed,
} from "./repo";
import type { Repo } from "./repo";

/** Network operations and clock, which tests can replace. */
export const gitNetwork = { runNetwork, pull, remoteBlockReason, now: (): number => Date.now() / 1000 };

const REF_RE = /^[A-Za-z0-9._/@~^+-]{1,255}$/u;
const HASH_RE = /^[0-9a-fA-F]{4,64}$/u;
/** Actions refused while an operation is stopped. */
const NOT_WHILE_STOPPED: ReadonlySet<string> = new Set([
  ...["checkout", "merge", "pull", "rebase", "restore-commit", "revert-last", "stash"],
]);
const TREE_MAX_DEPTH = 40;
const PUSH_KINDS: Readonly<Record<string, string>> = {
  " ": "updated",
  "*": "updated",
  "+": "forced",
  "-": "deleted",
  "!": "refused",
  "=": "up_to_date",
};

/** Credentials typed in a request, which take precedence over the connector's, and the server they were typed for. */
interface TypedCredentials {
  readonly cred_user?: string | undefined;
  readonly cred_token?: string | undefined;
  readonly cred_origin?: string | undefined;
}

/** Query parameter of the repository (empty: the sandbox root). */
const REPO_QUERY = { repo: textParam().default("") };

/** Name of a remote or a commit sent by the client; never an option (leading `-`). */
export function refArg(value: unknown, what = "reference"): string {
  const v = typeof value === "string" ? value.trim() : "";
  if (!v || v.startsWith("-") || !REF_RE.test(v)) throw new HttpError(400, `Invalid ${what}`);
  return v;
}

/** Name of a branch sent by the client, by git's rules: any script, `#`, commas. */
export function branchArg(value: unknown): string {
  const v = typeof value === "string" ? value.trim() : "";
  if (!isBranchName(v)) throw new HttpError(400, "Invalid branch");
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

/** Credentials typed in the request: without a server, they go nowhere. */
function typed(data: TypedCredentials): { auth?: EnteredCredentials } {
  const token = (data.cred_token ?? "").trim();
  if (!token || !data.cred_origin) return {};
  return { auth: { user: (data.cred_user ?? "").trim(), token, origin: data.cred_origin } };
}

/** Request refused by the relay (policy, not authentication): 409 with its reasons. */
function throwRelayRefusal(r: GitResult): void {
  if (r.refusals.length && !r.ok) throw new HttpError(409, safeSlice(r.refusals.join("\n"), 0, 500));
}

/** Network command to `url` through the relay; timeout: 504, refusal of the relay: 409. */
async function network(
  ctx: ContexteFichiers,
  d: Repo,
  args: readonly string[],
  o: { url: string; data: TypedCredentials; pushRefs?: Iterable<string>; timeoutS?: number },
): Promise<GitResult> {
  const r = await relayed(() =>
    gitNetwork.runNetwork(d.agent, d.rel, args, {
      uid: d.uid,
      username: resolveUsername(d.uid) ?? "",
      url: o.url,
      source: ctx.rappel,
      ...(o.pushRefs !== undefined ? { pushRefs: o.pushRefs } : {}),
      ...typed(o.data),
      timeoutS: o.timeoutS ?? 60,
      maxOut: gitSettings.maxOutput,
      env: identity(d.uid),
    }),
  );
  if (r.timed_out) throw new HttpError(504, `git ${args.find((a) => !/^-|=/u.test(a)) ?? ""}: timed out`);
  throwRelayRefusal(r);
  return r;
}

/** Why a forced push is refused when git does not know where the remote branch is, or finds it elsewhere than at the last fetch. */
async function staleReason(d: Repo, remote: string, branch: string): Promise<string> {
  if (!branch || (await refExists(d, `refs/remotes/${remote}/${branch}`)))
    return "The remote branch has commits you have not fetched: forcing would lose them";
  return `This clone does not follow '${branch}' on '${remote}': run "git remote set-branches --add ${remote} ${branch}" in the terminal, then fetch`;
}

/** Refs that `git push <args>` would update according to git itself; deletion, force not requested, rewritten tag: 409. */
async function pushedRefs(
  ctx: ContexteFichiers,
  d: Repo,
  args: readonly string[],
  o: { url: string; data: TypedCredentials; force: boolean; remote: string; branch: string },
): Promise<Set<string>> {
  const trial = await network(ctx, d, ["push", "--dry-run", "--porcelain", ...args], {
    url: o.url,
    data: o.data,
    pushRefs: [],
  });
  if (trial.returncode !== 0 && trial.returncode !== 1) throw new HttpError(400, failureText(trial));
  if (trial.stdout.includes("(stale info)"))
    throw new HttpError(409, await staleReason(d, o.remote, o.branch));
  const p = porcelainRefs(trial.stdout);
  const n = (k: string): string[] => p[k] ?? [];
  if (n("refused").length || (trial.returncode === 1 && !n("updated").length && !n("forced").length))
    throw new HttpError(400, failureText(trial));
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

async function refExists(d: Repo, ref: string): Promise<boolean> {
  return (await git(d, ["show-ref", "--verify", "-q", ref])).returncode === 0;
}

/** Remote of a branch that follows none: the only one, else origin. */
const usualRemote = (names: readonly string[]): string => (names.length === 1 ? names.join("") : "origin");

const remotes = async (d: Repo): Promise<string[]> => splitWords((await gitOrFail(d, ["remote"])).stdout);

/** Branch sent by the client, under the name git reads as it. */
const namedBranch = (d: Repo, value: unknown): Promise<string> =>
  branchName((args) => git(d, args), branchArg(value));

/** Arguments of `git switch`: a new branch, a local one, or a remote one through the local branch of the same name, created to follow it. */
async function switchArgs(
  d: Repo,
  branch: string,
  o: { create?: boolean | undefined; track?: boolean | undefined },
): Promise<string[]> {
  if (o.create) return [...SWITCH, "-c", branch];
  if (!o.track) return [...SWITCH, branch];
  // A remote's name can hold a slash: the longest one that fits.
  const remote = (await remotes(d))
    .filter((name) => branch.startsWith(`${name}/`))
    .sort((a, b) => b.length - a.length)[0];
  if (remote === undefined) throw new HttpError(400, `No remote for the branch ${branch}`);
  const local = branch.slice(remote.length + 1);
  const ref = `refs/heads/${local}`;
  const format = "--format=%(refname)%00%(upstream:lstrip=2)";
  const rows = outputLines((await gitOrFail(d, ["for-each-ref", format, ref])).stdout);
  const follows = rows.map((row) => row.split("\0")).find(([name]) => name === ref)?.[1];
  // Without `--track`: it fails on a branch that a clone of a single one does not follow.
  if (follows === undefined) return [...SWITCH, "-c", local, `refs/remotes/${branch}`];
  if (follows && follows !== branch)
    throw new HttpError(
      409,
      `The local branch '${local}' follows '${follows}', not '${branch}': rename it, or open that one under another name in the terminal (git switch -c <name> ${branch})`,
    );
  return [...SWITCH, local];
}

/** First pull of a repository without a commit: the remote's branch of the same name, else its default one, checked out and followed. */
async function firstPull(
  ctx: ContexteFichiers,
  d: Repo,
  remote: string,
  data: TypedCredentials,
): Promise<Dict> {
  if ((await gitOrFail(d, ["for-each-ref", "--count=1", "refs/heads"])).stdout)
    throw new HttpError(400, "This branch has no commit yet: commit first, or switch to another one");
  const url = await relayed(() => remoteUrl(d.agent, d.rel, remote));
  const run = (...args: string[]) => network(ctx, d, args, { url, data, timeoutS: 300 });
  const fetched = await run("fetch", "--no-recurse-submodules", "--end-of-options", remote);
  if (fetched.returncode !== 0) throw new HttpError(400, failureText(fetched));
  const branch = (await git(d, ["branch", "--show-current"])).stdout.trim();
  const name = (await refExists(d, `refs/remotes/${remote}/${branch}`))
    ? branch
    : await defaultBranch(
        (args) => git(d, args),
        remote,
        (args) => run(...args),
      );
  if (name === null) {
    const some = (await gitOrFail(d, ["for-each-ref", "--count=1", `refs/remotes/${remote}`])).stdout;
    const what = some
      ? "has no default branch: switch to one of its branches"
      : "has no branch yet: commit, then push";
    throw new HttpError(400, `'${remote}' ${what}`);
  }
  const r = await gitOrFail(d, [...SWITCH, "-c", name, `refs/remotes/${remote}/${name}`]);
  return { ok: true, message: shortMessage(r) };
}

const YES = ["true", "1", "yes", "on"];
const NO = ["false", "0", "no", "off"];

/** "Pull (rebase)" rebases; "Pull" follows the repository's `pull.rebase`/`pull.ff`, fast-forward only by default. */
async function pullMode(d: Repo, branch: string, rebase: boolean): Promise<string> {
  if (rebase) return "--rebase";
  const keys = "^(branch\\..*\\.rebase|pull\\.(rebase|ff))$";
  const settings = new Map<string, string>();
  for (const entry of (await git(d, ["config", "-z", "--get-regexp", keys])).stdout.split("\0")) {
    // A key without a value means true; the last one wins.
    const [key = "", value = "true"] = entry.split("\n");
    settings.set(key, value.trim().toLowerCase());
  }
  const value = settings.get(`branch.${branch}.rebase`) || settings.get("pull.rebase") || "";
  const ff = settings.get("pull.ff") ?? "";
  if ([...YES, "merges", "interactive", "i", "m"].includes(value)) return "--rebase";
  if (ff === "only") return "--ff-only";
  return [value, ff].some((v) => NO.includes(v)) || YES.includes(ff) ? "--no-rebase" : "--ff-only";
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

async function repoStatus(ctx: ContexteFichiers, uid: number, repo: string): Promise<Dict> {
  let d: Repo;
  try {
    d = await openRepo(ctx, uid, repo, true);
  } catch (e) {
    if (e instanceof HttpError && [400, 403, 404].includes(e.statusCode)) return { is_repo: false };
    throw e;
  }
  const [st, remote] = await Promise.all([
    git(d, ["status", "--porcelain=v2", "--branch", "-z", "-uall"], { passive: true }),
    git(d, ["remote", "-v"], { passive: true }),
  ]);
  if (st.returncode !== 0) throw new HttpError(500, failureText(st));
  const state = readRepoStatus(st.stdout);
  const staged: Dict[] = [];
  const modified: Dict[] = [];
  const untracked: Dict[] = [];
  const conflicted: Dict[] = [];
  for (const line of state.files) {
    const { index: x, worktree: y, path: fpath } = line;
    if (inConflict(line)) {
      conflicted.push({ path: fpath, status: x + y });
      continue;
    }
    // `T`: a file that became a link, or the reverse.
    if (["A", "M", "D", "R", "C", "T"].includes(x)) staged.push({ path: fpath, status: x === "T" ? "M" : x });
    if (["M", "D", "T"].includes(y)) modified.push({ path: fpath, status: y === "D" ? y : "M" });
    // `A` there: announced with `git add -N`, without its content.
    else if (y === "?" || y === "A") untracked.push({ path: fpath });
  }
  const readOperation = async (): Promise<GitOperation | null> => {
    try {
      const conflicts = conflicted.length ? await conflictedFiles(d, true) : new Map<string, never>();
      return await currentOperation(ctx, d, conflicts, true);
    } catch (e) {
      // A linked worktree whose repository is outside the sandbox: its operation cannot be read.
      if (e instanceof HttpError && e.statusCode === 403) return null;
      throw e;
    }
  };
  const addresses = readRemotes(remote.stdout);
  const count = async (list: Dict[], ...options: string[]): Promise<void> => {
    if (!list.length) return;
    const r = await git(d, ["diff", ...options, "--numstat", "-z"], { passive: true });
    const stats = new Map(readNumstat(r.stdout).map((f) => [f.path, f]));
    for (const f of list) {
      const s = stats.get(f["path"] as string);
      f["add"] = s?.add ?? 0;
      f["del"] = s?.del ?? 0;
    }
  };
  const [operation] = await Promise.all([readOperation(), count(staged, "--cached"), count(modified)]);
  return {
    is_repo: true,
    repo: repo || ".",
    branch: state.branch || "(detached HEAD)",
    ahead: state.ahead ?? 0,
    behind: state.behind ?? 0,
    remote_url: addresses.get(usualRemote([...addresses.keys()])) ?? "",
    staged,
    modified,
    untracked,
    conflicted,
    operation,
    truncated: st.truncated,
  };
}

/** Reply of an action that stopped on conflicts; `null` when no file is in conflict. */
function conflictsReply(files: readonly string[]): Dict | null {
  if (!files.length) return null;
  return {
    ok: false,
    conflicts: true,
    conflicted_files: files,
    message: `${files.length} file(s) in conflict`,
  };
}

/** Reply of an action that can stop on conflicts, or that git calls done though the changes it had set aside (autostash) came back with some. */
async function doneOrConflicts(d: Repo, r: GitResult, done: Dict): Promise<Dict> {
  const reply = conflictsReply([...(await conflictedFiles(d)).keys()]);
  if (reply) return reply;
  if (r.returncode !== 0) throw new HttpError(400, failureText(r));
  return { ok: true, ...done };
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
      const d = await openRepo(ctx, uid, data.repo ?? "");
      if (NOT_WHILE_STOPPED.has(name)) await refuseDuringOperation(ctx, d);
      return handle(d, data);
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
      repoStatus(ctx, uid, parseParams(q, { query: REPO_QUERY }).query.repo),
    ),
    route("GET", "branches", async (q, uid) => {
      const d = await openRepo(ctx, uid, parseParams(q, { query: REPO_QUERY }).query.repo);
      const fields = "--format=%(HEAD)%00%(symref)%00%(refname)";
      const r = await gitOrFail(d, ["for-each-ref", fields, "refs/heads", "refs/remotes"]);
      const local: string[] = [];
      const remote: string[] = [];
      let current = "";
      for (const line of outputLines(r.stdout)) {
        const [head, symref, ref = ""] = line.split("\0");
        // A symbolic ref (origin/HEAD) names another branch, it is not one.
        if (symref) continue;
        const name = ref.replace(/^refs\/(?:heads|remotes)\//u, "");
        (ref.startsWith("refs/heads/") ? local : remote).push(name);
        if (head === "*") current = name;
      }
      // A branch without a commit yet is current but not listed.
      if (!current) current = (await git(d, ["branch", "--show-current"])).stdout.trim();
      return { current, local, remote };
    }),
    route("GET", "log", async (q, uid) => {
      const p = parseParams(q, { query: { ...REPO_QUERY, n: intParam().default(30) } }).query;
      const d = await openRepo(ctx, uid, p.repo);
      const n = Math.max(1, Math.min(p.n, 100));
      const r = await git(d, ["log", `-${n}`, COMMIT_FORMAT]);
      if (r.returncode !== 0 && !r.stderr.includes("does not have any commits yet"))
        throw new HttpError(500, failureText(r));
      return { commits: readCommits(r.stdout) };
    }),
    route("GET", "diff", async (q, uid) => {
      const p = parseParams(q, {
        query: { ...REPO_QUERY, path: textParam().default(""), staged: textParam().default("") },
      }).query;
      const d = await openRepo(ctx, uid, p.repo);
      const file = p.path;
      const args = ["diff", "--no-color"];
      if (p.staged === "1") args.push("--cached");
      if (file) args.push("--", `:(literal)${file}`);
      const r = await git(d, args);
      return { diff: r.stdout, truncated: r.truncated };
    }),
    route("POST", "init", async (q, uid) => {
      const data = parseBody(q, gitInitBodySchema);
      const dir = (data.dir ?? "").trim();
      const agent = await ctx.bac.agent(uid);
      const d: Repo = {
        uid,
        agent,
        rel: dir ? await relativePath(ctx, uid, dir) : "",
        ownGitFolder: true,
      };
      if (d.rel) await relayed(() => d.agent.fsop("mkdir", { path: d.rel, parents: true }));
      const r = await git(d, ["init", "-b", "main"]);
      if (r.returncode !== 0) throw new HttpError(500, r.stderr.trim());
      return { ok: true, repo: d.rel || ".", message: r.stdout.trim() };
    }),
    route("POST", "clone", async (q, uid) => {
      const data = parseBody(q, gitCloneBodySchema);
      const { url, folder } = cloneSource(data.url);
      if (!url) throw new HttpError(400, "URL required");
      const dir = (data.dir ?? "").trim() || folder || "repo";
      // A hidden folder is not among the repositories listed.
      if (/[/\\]|^\./u.test(dir)) throw new HttpError(400, "Invalid folder name");
      const root: Repo = { uid, agent: await ctx.bac.agent(uid), rel: "", ownGitFolder: true };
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
        const r = await network(ctx, root, cloneArgs(url, rel), {
          url,
          data,
          timeoutS: gitSettings.cloneTimeoutS,
        });
        if (r.returncode !== 0) throw new HttpError(400, failureText(r));
        accepted = r.credentialsRequested;
      } catch (e) {
        if (e instanceof HttpError) await removeFailedClone(root.agent, rel, existed);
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
      await stage(d, pathsArg(data.paths ?? []));
      return { ok: true };
    }),
    withRepo("unstage", gitPathsBodySchema, async (d, data) => {
      await unstage(ctx, d, pathsArg(data.paths ?? []));
      return { ok: true };
    }),
    withRepo("discard", gitPathsBodySchema, async (d, data) => {
      const paths = pathsArg(data.paths ?? []);
      if (!paths.length) throw new HttpError(400, "paths required");
      const deleted = ["diff", "--name-only", "--no-renames", "--diff-filter=D", "-z"];
      await refuseOverwriting(inTheWay(d, await gitOnPaths(d, deleted, paths)));
      await gitOnPaths(d, ["checkout", "-q"], paths);
      return { ok: true };
    }),
    withRepo("commit", gitCommitBodySchema, async (d, data) => {
      const msg = data.message.trim();
      if (!msg) throw new HttpError(400, "Message required");
      const r = await git(d, ["commit", "-m", msg]);
      if (r.returncode !== 0) throw new HttpError(400, failureText(r));
      return { ok: true, message: safeSlice(r.stdout.trim(), 0, 200) };
    }),
    withRepo("push", gitPushBodySchema, async (d, data) => {
      const t = await tracking((args) => git(d, args));
      if (!t) throw new HttpError(400, "Nothing to push yet: commit first");
      const followed = t.pushRemote === "." ? "" : t.pushRemote;
      const remote = refArg(data.remote || followed || usualRemote(await remotes(d)), "remote");
      let branch = data.branch ? branchArg(data.branch) : "";
      const url = await relayed(() => remoteUrl(d.agent, d.rel, remote, { push: true }));
      const force = data.force === true;
      let args = force ? ["--force-with-lease"] : [];
      if (!branch && !t.upstream && t.branch) {
        const refspecs = await git(d, ["config", "--get-all", `remote.${remote}.push`]);
        if (!refspecs.stdout.trim()) {
          branch = t.branch;
          args = [...args, "--set-upstream"];
        }
      }
      // In full: a tag can have the same name.
      args = [...args, "--end-of-options", remote, ...(branch ? [`refs/heads/${branch}`] : [])];
      const refs = await pushedRefs(ctx, d, args, { url, data, force, remote, branch: branch || t.branch });
      if (!refs.size && !args.includes("--set-upstream")) return { ok: true, message: "Already up to date" };
      const r = await network(ctx, d, ["push", ...args], { url, data, pushRefs: refs });
      if (r.returncode !== 0) throw new HttpError(400, failureText(r));
      return { ok: true, message: safeSlice((r.stderr || r.stdout).trim(), 0, 200) };
    }),
    withRepo("pull", gitPullBodySchema, async (d, data) => {
      const t = await tracking((args) => git(d, args));
      const remote = refArg(t?.remote || usualRemote(await remotes(d)), "branch remote");
      if (!t) return firstPull(ctx, d, remote, data);
      if (!t.branch) throw new HttpError(400, "Detached HEAD: switch to a branch to pull");
      if (remote === "." && !t.upstream)
        throw new HttpError(400, `The local branch that '${t.branch}' follows no longer exists`);
      const mode = await pullMode(d, t.branch, data.rebase === true);
      // Without an upstream, the remote's branch of the same name, followed from then on.
      const named = t.upstream ? "" : t.branch;
      const r = await relayed(() =>
        gitNetwork.pull(d.agent, d.rel, remote, named, mode, {
          uid: d.uid,
          username: resolveUsername(d.uid) ?? "",
          source: ctx.rappel,
          timeoutS: 300,
          maxOut: gitSettings.maxOutput,
          env: identity(d.uid),
          ...typed(data),
        }),
      );
      if (r.timed_out) throw new HttpError(504, "git pull: timed out");
      throwRelayRefusal(r);
      if (named && /couldn't find remote ref/u.test(r.stderr))
        throw new HttpError(400, `No branch '${named}' on '${remote}' yet: push it first`);
      if (r.returncode !== 0 && t.upstream && !(await refExists(d, t.upstream)))
        throw new HttpError(400, `The branch that '${t.branch}' follows no longer exists on '${remote}'`);
      const ref = `refs/remotes/${remote}/${named}`;
      if (named && (await refExists(d, ref))) {
        const followed = await git(d, ["branch", "-q", `--set-upstream-to=${ref}`, named]);
        if (!followed.ok) warnThrottled("git: upstream of a pulled branch", new Error(failureText(followed)));
      }
      return doneOrConflicts(d, r, { message: shortMessage(r) });
    }),
    withRepo("fetch", gitFetchBodySchema, async (d, data) => {
      const names = await remotes(d);
      if (!names.length) throw new HttpError(400, "No remote repository: set its address first");
      const own = (await tracking((args) => git(d, args)))?.remote;
      const followed = own && own !== "." ? own : usualRemote(names);
      const skipped: { remote: string; reason: string }[] = [];
      // The followed remote first: typed credentials are for it alone, and only its failure is the action's.
      for (const name of names.sort((a, b) => Number(b === followed) - Number(a === followed))) {
        const known = !name.startsWith("-") && REF_RE.test(name);
        const [url = "", ...others] = known ? await relayed(() => remoteUrls(d.agent, d.rel, name)) : [];
        if (!url || others.length) skipped.push({ remote: name, reason: "urls" });
        else if (!REMOTE_SCHEMES.includes(urlsplit(url).scheme))
          skipped.push({ remote: name, reason: "scheme" });
        else
          try {
            const args = ["fetch", "--prune", "--no-recurse-submodules", "--end-of-options", name];
            const r = await network(ctx, d, args, { url, data: name === followed ? data : {} });
            if (!r.ok) throw new HttpError(400, failureText(r));
          } catch (e) {
            if (name === followed || !(e instanceof HttpError)) throw e;
            skipped.push({ remote: name, reason: String(e.detail) });
          }
      }
      return { ok: true, skipped };
    }),
    withRepo("checkout", gitCheckoutBodySchema, async (d, data) => {
      const r = await gitOrFail(d, await switchArgs(d, branchArg(data.branch), data));
      return { ok: true, message: shortMessage(r) };
    }),
    withRepo("merge", gitMergeBodySchema, async (d, data) => {
      const branch = await namedBranch(d, data.branch);
      await refuseOverwriting(overwrittenBy(d.agent, d.rel, branch));
      const strategy = data.strategy ?? "";
      const args = ["merge", "--no-edit"];
      if (strategy === "theirs" || strategy === "ours") args.push("-X", strategy);
      args.push("--end-of-options", branch);
      const r = await git(d, args);
      return doneOrConflicts(d, r, { conflicts: false, message: safeSlice(r.stdout.trim(), 0, 200) });
    }),
    withRepo("abort", gitRepoBodySchema, async (d) => {
      await abortOperation(ctx, d);
      return { ok: true };
    }),
    withRepo("continue", gitRepoBodySchema, async (d) => {
      return conflictsReply(await continueOperation(ctx, d)) ?? { ok: true };
    }),
    withRepo("merge-resolve", gitResolveBodySchema, async (d, data) => {
      const files = data.files ?? [];
      if (files.includes("")) throw new HttpError(400, "files: a list of paths");
      const { resolved, left } = await resolveConflicts(ctx, d, data.strategy, files);
      return { ok: true, resolved, all_resolved: !left.length, conflicted_files: left };
    }),
    route("GET", "merge-preview", async (q, uid) => {
      const p = parseParams(q, { query: { ...REPO_QUERY, branch: textParam().default("") } }).query;
      const d = await openRepo(ctx, uid, p.repo);
      const branch = await namedBranch(d, p.branch);
      const [rLog, rStat] = await Promise.all([
        gitOrFail(d, ["log", `HEAD..${branch}`, COMMIT_FORMAT]),
        gitOrFail(d, ["diff", "--numstat", "-z", `HEAD...${branch}`]),
      ]);
      const files = readNumstat(rStat.stdout);
      return {
        branch: p.branch,
        commits: readCommits(rLog.stdout),
        files,
        total_add: files.reduce((n, f) => n + f.add, 0),
        total_del: files.reduce((n, f) => n + f.del, 0),
      };
    }),
    withRepo("rebase", gitRebaseBodySchema, async (d, data) => {
      const branch = await namedBranch(d, data.branch);
      await refuseOverwriting(overwrittenByRebase(d.agent, d.rel, branch));
      const r = await git(d, ["rebase", "--end-of-options", branch]);
      return doneOrConflicts(d, r, { message: shortMessage(r) });
    }),
    withRepo("stash", gitStashBodySchema, async (d, data) => {
      if (data.action === "pop") {
        const staged = await stagedInStash(d);
        if (staged.length)
          throw new HttpError(
            409,
            `Staged and also in the stash: ${firstNames(staged)}. Commit or unstage them first.`,
          );
        await refuseOverwriting(overwrittenByStash(d.agent, d.rel));
        const r = await git(d, ["stash", "pop"]);
        return doneOrConflicts(d, r, { message: shortMessage(r) });
      }
      await refuseOverwriting(untrackedInPlaceOf(d.agent, d.rel, ["--diff-filter=D", "HEAD"]));
      const r = await gitOrFail(d, ["stash", "push"]);
      // git calls it a success, and makes no stash.
      if (r.stdout.startsWith("No local changes to save"))
        throw new HttpError(400, "Nothing to stash: no change in a tracked file");
      return { ok: true, message: shortMessage(r) };
    }),
    withRepo("remote", gitRemoteBodySchema, async (d, data) => {
      const { url } = cloneSource(data.url);
      if (!url) throw new HttpError(400, "URL required");
      const reason = await gitNetwork.remoteBlockReason(url);
      if (reason) throw new HttpError(403, `URL refused (SSRF protection): ${reason}`);
      const names = await remotes(d);
      const name = usualRemote(names);
      await gitOrFail(d, ["remote", names.includes(name) ? "set-url" : "add", name, url]);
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
      // A merge: what it brought to its branch.
      const args = ["diff-tree", "--root", "--no-commit-id", "-r", "--name-status", "-z"];
      const merges = ["--diff-merges=first-parent", "--end-of-options", hashArg(p.hash)];
      return { files: readNameStatus((await gitOrFail(d, [...args, ...merges])).stdout) };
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
      const cur = await git(d, ["rev-parse", "HEAD"]);
      const currentHead = cur.returncode === 0 ? cur.stdout.trim() : "";
      if (!currentHead) throw new HttpError(400, "Repository without a commit: nothing to restore.");
      const orCancel = async (what: string, args: readonly string[]): Promise<GitResult> => {
        const r = await git(d, args);
        if (r.returncode === 0) return r;
        throw new HttpError(500, `${what}; restore cancelled: ${failureText(r)}`);
      };
      const unread = "Could not check the state of the working tree";
      const st = await orCancel(unread, ["status", "--porcelain=v1", "-uall"]);
      // Files of that commit that the current one does not have, yet on disk: `git status` says nothing of the ignored ones.
      const absent = ["diff", "--name-only", "-z", "--no-renames", "--diff-filter=D", h, "HEAD"];
      const gone = nulFields((await orCancel(unread, absent)).stdout);
      const present = await inTheWay(d, gone);
      let backup = "";
      if (st.stdout.trim() || present.length) {
        if (data.force !== true)
          throw new HttpError(
            409,
            "The working tree holds uncommitted changes or ignored files that the restore would " +
              "overwrite. Commit them, discard them, or confirm the restore " +
              "(force): a backup will be created.",
          );
        backup = `restore-backup-${Math.trunc(gitNetwork.now())}`;
        const failed = "Backup of the working tree failed";
        const message = `Backup before the restore to ${h.slice(0, 8)}`;
        await orCancel(failed, ["add", "-A"]);
        try {
          await gitOnPaths(d, ["add", "-f"], present);
          await orCancel(failed, ["commit", "-m", message, "--allow-empty", "--no-verify"]);
          await orCancel(failed, ["tag", backup]);
        } finally {
          await gitOrFail(d, ["reset", "-q", currentHead]);
        }
      }
      const r = await git(d, ["restore", `--source=${h}`, "--staged", "--worktree", "--", "."]);
      if (r.returncode !== 0) throw new HttpError(400, failureText(r));
      const r2 = await git(d, ["commit", "-m", `Restore to ${h.slice(0, 8)}`, "--allow-empty"]);
      return {
        ok: true,
        message: r2.returncode === 0 ? safeSlice(r2.stdout.trim(), 0, 200) : "Files restored (not committed)",
        previous_head: currentHead,
        backup_ref: backup,
      };
    }),
    withRepo("revert-last", gitRepoBodySchema, async (d) => {
      await refuseOverwriting(untrackedInPlaceOf(d.agent, d.rel, [...NOT_IN_INDEX, "HEAD^"]));
      const merged = (await git(d, ["rev-parse", "-q", "--verify", "HEAD^2"])).returncode === 0;
      const r = await gitOrFail(d, ["revert", "HEAD", "--no-edit", ...(merged ? ["-m", "1"] : [])]);
      return { ok: true, message: safeSlice(r.stdout.trim(), 0, 200) };
    }),
  ];
}
