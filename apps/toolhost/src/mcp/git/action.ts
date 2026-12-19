// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/git/action.ts — `git_action`: init, clone, switch, stage, unstage, restore, fetch, pull, stash, merge, cherry_check; no commit and no push here. */
import type { Dict } from "@elpis/common";
import { AgentError } from "../../files";
import { ok } from "@elpis/mcp-tools";

import { agentEnAnglais } from "../anglais";
import { avecChangements } from "../changements";
import { tracking } from "../../git/branches";
import { ToolRefusal } from "../../tool-refusal";
import {
  containerCwd,
  ensureConfig,
  gitError,
  gitFailure,
  gitLines,
  INIT_SCAFFOLD_MSG,
  isProtected,
  output,
  readCurrentBranch,
  repoGit,
  repoPolicy,
  runGit,
  runGitNetwork,
  runGitPull,
  runGitReadOnly,
  runGitRemote,
  safePath,
  safeRef,
  safeRepo,
  strExc,
  succeeded,
  validBranch,
} from "./common";
import type { GitAccount } from "./common";

interface GitActionArgs {
  repo: string;
  action: string;
  branch: string;
  paths: string[];
  create: boolean;
  message: string;
  target: string;
  strategy: string;
  dry_run: boolean;
}

/** Actions that change the working tree: snapshotted before and after for the history and the chat diffs. */
const MUTATING_ACTIONS: ReadonlySet<string> = new Set([
  "switch",
  "restore",
  "pull",
  "stash",
  "stash_pop",
  "merge",
  "cherry_check",
]);

/** Snapshot of the changes around a mutating action outside `dry_run` (a tool without `action`: always). */
export function changesSnapshot(
  c: GitAccount,
  action: string | undefined,
  dryRun: boolean,
): (() => Promise<readonly [number | null, string] | null>) | null {
  if (action !== undefined && (!MUTATING_ACTIONS.has(action) || dryRun)) return null;
  if (!c.username) return null;
  return async () => [(await c.uid()) || null, c.username];
}

/** Advice for an action that failed with an unrecognized cause. */
const ADVICE: Readonly<Record<string, string>> = {
  switch: "List the branches with git_query(action='branches'); pass create=True to create a new one.",
  stage: "Check the paths with git_query(action='status'); paths are relative to the repo root.",
  unstage: "Check the paths with git_query(action='status'); paths are relative to the repo root.",
  restore: "Check the paths with git_query(action='status'); paths are relative to the repo root.",
  stash_pop:
    "List the stashes with git_action(action='stash_list'); on conflicts, fix the files with git_write, then stage them.",
  merge: "Check the branch name with git_query(action='branches').",
};

/** Advice to resume a merge stopped on conflicts. */
const MERGE_CONFLICT_ADVICE =
  "Resolve each file listed in 'conflicts' with git_write, stage it with git_action(action='stage'), then git_commit. To give up instead, run `git reset --merge` with execute_shell.";

/** `--ff-only` refused: the branches diverged, nothing changed. */
function isNotFastForward(r: Dict): boolean {
  return /not possible to fast-forward/iu.test(`${output(r)}\n${String(r["stderr"] ?? "")}`);
}

/** Failed merge: fast-forward impossible, conflicts listed, or the cause given by git. */
async function mergeFailure(c: GitAccount, rp: string, b: string, current: string, r: Dict): Promise<Dict> {
  const headName = current || "HEAD";
  if (isNotFastForward(r))
    return gitFailure(
      r,
      "not_fast_forward",
      `${JSON.stringify(headName)} and ${JSON.stringify(b)} have diverged, so a fast-forward is impossible; nothing was changed. Either create a merge commit: git_action(action='merge', branch=${JSON.stringify(b)}, strategy='no-ff') (or strategy='squash', then git_commit), or rebase ${JSON.stringify(headName)} onto ${JSON.stringify(b)} instead of merging (\`git rebase ${b}\` with execute_shell).`,
      { branch: b, current_branch: headName },
    );
  const unmerged = await runGitReadOnly(c, rp, ["diff", "--name-only", "--diff-filter=U"]);
  const conflicts = gitLines(output(unmerged)).filter((l) => l.trim());
  if (conflicts.length)
    return gitFailure(r, "merge_conflict", MERGE_CONFLICT_ADVICE, {
      branch: b,
      current_branch: headName,
      conflicts,
    });
  return gitFailure(r, "merge_failed", ADVICE["merge"], { branch: b, current_branch: headName });
}

/** Refusal for an invalid name of the folder to create at the sandbox root (`init`, `clone`); `null` if valid. */
function repoNameRefusal(repo: string): Dict | null {
  if (!repo)
    return gitError(
      "repo required",
      "Pass repo='<n>' — a folder name to create at your sandbox root (/work).",
    );
  if (repo.includes("/") || repo.includes("\\") || repo.includes(".."))
    return gitError(
      `invalid repo name: ${JSON.stringify(repo)}`,
      "Repo name must be a single folder name (no slashes, no '..').",
    );
  if (!/^[A-Za-z0-9._-]+$/u.test(repo))
    return gitError(
      `invalid repo name: ${JSON.stringify(repo)}`,
      "Allowed chars: letters, digits, dot, dash, underscore.",
    );
  if (repo.startsWith("-"))
    return gitError(`invalid repo name: ${JSON.stringify(repo)}`, "Cannot start with '-'.");
  if (repo.startsWith(".") || repo === ".git")
    return gitError(
      `invalid repo name: ${JSON.stringify(repo)}`,
      "Cannot start with '.' or be named '.git'.",
    );
  return null;
}

async function initOrClone(c: GitAccount, act: string, a: GitActionArgs): Promise<Dict> {
  const refusal = repoNameRefusal(a.repo);
  if (refusal) return refusal;
  const repo = a.repo;
  let exists: boolean;
  try {
    exists = (await c.space.stat(repo))["kind"] !== "missing";
  } catch (e) {
    if (!(e instanceof AgentError)) throw e;
    return gitError(e.code, agentEnAnglais(e.code, e.message));
  }
  if (act === "init") {
    if (exists)
      return gitError(
        `repo_exists: ${repo}`,
        `Folder already exists. Use a different repo name or remove it first via manage_files(action='delete', path=${JSON.stringify(repo)}, recursive=True).`,
      );
    const branch = a.branch ? validBranch(a.branch) : "main";
    const cmd = ["git", "init", "-q", "-b", branch, "--", repo];
    if (a.dry_run)
      return ok({ dry_run: true, action: "init", repo, would_run: cmd, would_create: containerCwd(repo) });
    const lookalike = await c.space.jumeauUnicode(repo);
    const r = await runGit(c, "", cmd);
    if (succeeded(r)) {
      await ensureConfig(c, repo);
      const scaffold = await runGit(c, repo, ["git", "commit", "--allow-empty", "-m", INIT_SCAFFOLD_MSG]);
      r["repo"] = repo;
      r["repo_path"] = containerCwd(repo);
      r["initial_branch"] = branch;
      r["branch_materialized"] = succeeded(scaffold);
      r["hint"] =
        `Repo initialized — branch '${branch}' exists (scaffold commit). Add files with git_write(repo='${repo}', action='write', path='...', content='...'), then commit with git_commit (the FIRST real commit is allowed directly on '${branch}'; afterwards use git_start_work).`;
      if (lookalike) r["warning"] = lookalike;
    }
    return r;
  }
  if (!a.target)
    return gitError(
      "target required",
      "Pass target='<https-url>' (https:// only). Example: target='https://github.com/user/repo.git'",
    );
  const url = a.target.trim();
  if (exists)
    return gitError(
      `repo_exists: ${repo}`,
      `Folder already exists at ${repo}. Pick another repo name or delete it first.`,
    );
  const cmd = ["git", "clone", "--depth", "50"];
  if (a.branch) cmd.push("--branch", validBranch(a.branch), "--single-branch");
  cmd.push("--", url, repo);
  if (a.dry_run)
    return ok({
      dry_run: true,
      action: "clone",
      repo,
      url,
      would_run: cmd,
      would_create: containerCwd(repo),
    });
  const lookalike = await c.space.jumeauUnicode(repo);
  const r = await runGitNetwork(c, "", cmd.slice(1), { url, timeout: 120 });
  if (r["error"] === "git_rule") return gitError(`git_rule_refused: ${String(r["fix"] || r["message"])}`);
  if (["blocked_remote", "scheme_not_relayed", "malformed_url"].includes(String(r["error"])))
    return gitError(
      `clone_url_blocked: ${String(r["fix"] || r["message"])}`,
      "Only http(s) URLs are accepted: no ssh/file, no embedded credentials, and the host must not resolve to a loopback or link-local address (SSRF protection).",
    );
  if (!succeeded(r)) {
    const detail = String(r["stderr"] || r["stdout"] || r["fix"] || r["error"] || "");
    return gitError("clone_failed", `git clone failed: ${[...detail].slice(0, 400).join("")}`, {
      remote: url,
      repo,
      returncode: r["returncode"] ?? null,
    });
  }
  r["repo"] = repo;
  r["repo_path"] = containerCwd(repo);
  r["url"] = url;
  r["hint"] =
    `Cloned successfully. List files with git_query(repo='${repo}', action='files') or browse with list_files(path='${repo}').`;
  if (lookalike) r["warning"] = lookalike;
  return r;
}

async function cherryCheck(c: GitAccount, rp: string, target: string): Promise<Dict> {
  if (!target) return gitError("target required (ref to pick)");
  const ref = safeRef(target);
  const st = await runGitReadOnly(c, rp, ["status", "--porcelain=v1"], { timeout: 6, maxOut: 10_000 });
  if (st["ok"] !== true) return st;
  const dirtyLines = gitLines(output(st)).filter((l) => l.trim());
  if (dirtyLines.length)
    return gitError(
      "dirty_tree",
      "cherry_check undoes its trial pick with 'reset --hard', which would also discard your uncommitted changes. Commit or stash them first (action='stash'), then retry.",
      { action: "cherry_check", target: ref, dirty: dirtyLines.slice(0, 50) },
    );
  const r = await runGit(c, rp, ["git", "cherry-pick", "--no-commit", ref]);
  const unmerged = await runGitReadOnly(c, rp, ["diff", "--name-only", "--diff-filter=U"]);
  const conflicts = gitLines(output(unmerged)).filter((l) => l.trim());
  await runGit(c, rp, ["git", "cherry-pick", "--abort"]);
  await runGit(c, rp, ["git", "reset", "--hard", "HEAD"]);
  if (!conflicts.length && !succeeded(r))
    return gitFailure(
      r,
      "cherry_check_failed",
      "Pass a single non-merge commit as target (SHA, tag, branch); list them with git_query(action='log').",
      { action: "cherry_check", target: ref },
    );
  return ok({
    action: "cherry_check",
    target: ref,
    would_apply_cleanly: !conflicts.length,
    conflicts,
    note: "This was a simulation. No changes were kept.",
    raw: r,
  });
}

async function repoAction(c: GitAccount, act: string, a: GitActionArgs): Promise<Dict> {
  const rp = await safeRepo(c.space, a.repo);
  const run = (cmd: string[], freePositions?: ReadonlySet<number>): Promise<Dict> =>
    a.dry_run
      ? Promise.resolve(ok({ dry_run: true, would_run: cmd }))
      : runGit(c, rp, cmd, freePositions ? { freePositions } : {});
  switch (act) {
    case "switch": {
      if (!a.branch) return gitError("branch required");
      const b = validBranch(a.branch);
      return run(a.create ? ["git", "switch", "-c", b] : ["git", "switch", b]);
    }
    case "stage":
      return run(a.paths.length ? ["git", "add", "--", ...a.paths.map(safePath)] : ["git", "add", "-A"]);
    case "unstage":
      return run(["git", "reset", "HEAD", "--", ...a.paths.map(safePath)]);
    case "restore":
      if (!a.paths.length) return gitError("paths required", "paths=[...] to restore.");
      return run(["git", "restore", "--", ...a.paths.map(safePath)]);
    case "fetch":
    case "pull": {
      const remote = a.target || "origin";
      safeRef(remote);
      const b = a.branch ? validBranch(a.branch) : "";
      if (act === "fetch") {
        const cmd = ["git", "fetch", "--no-recurse-submodules", remote, ...(b ? [b] : [])];
        if (a.dry_run) return ok({ dry_run: true, would_run: cmd });
        return runGitRemote(c, rp, remote, cmd.slice(1), 60);
      }
      const mode = (
        { "ff-only": "--ff-only", rebase: "--rebase", merge: "--no-rebase" } as Record<string, string>
      )[(a.strategy || "ff-only").toLowerCase()];
      if (mode === undefined) return gitError("bad strategy", "ff-only|merge|rebase");
      const state = await tracking(repoGit(c, rp));
      const currentBranch = state ? state.branch : (await readCurrentBranch(c, rp)) || "";
      if (b && b !== currentBranch && isProtected(currentBranch, await repoPolicy(c, rp)))
        return gitError(
          `protected_branch: HEAD is on protected branch ${JSON.stringify(currentBranch)}; git_action never pulls another branch into it (any strategy, dry_run included)`,
          `Pull into your own work branch instead: git_start_work(repo, branch_intent), then git_action(action="pull", branch=${JSON.stringify(b)}); changes reach a protected branch through git_submit. Only if the user explicitly asks for it, run \`git pull ${remote} ${b}\` with execute_shell.`,
          { branch: currentBranch, pull_branch: b },
        );
      // The upstream belongs to one remote: from another one, or without it, the branch of the same name.
      const follows = !b && !!state?.upstream;
      const own = state?.remote && (follows || state.remote !== ".") ? state.remote : "origin";
      const source = a.target || own;
      const pulled = follows && source === own ? "" : b || currentBranch;
      if (a.dry_run)
        return ok({ dry_run: true, would_run: ["git", "pull", mode, source, ...(pulled ? [pulled] : [])] });
      const r = await runGitPull(c, rp, safeRef(source), pulled, mode, 60);
      if (!isNotFastForward(r)) return r;
      return gitFailure(
        r,
        "not_fast_forward",
        "Your branch and the remote have diverged, so a fast-forward is impossible; nothing was changed. Retry with strategy='rebase' (replays your commits on top of the remote) or strategy='merge' (creates a merge commit).",
      );
    }
    case "stash": {
      const cmd = ["git", "stash", "push", "-u"];
      let freePositions: ReadonlySet<number> | undefined;
      if (a.message) {
        if ([...a.message].length > 200) return gitError("message too long (max 200)");
        cmd.push("-m", a.message);
        freePositions = new Set([cmd.length - 1]);
      }
      return run(cmd, freePositions);
    }
    case "stash_pop":
      return run(["git", "stash", "pop"]);
    case "stash_list":
      return runGitReadOnly(c, rp, ["stash", "list"]);
    case "merge": {
      if (!a.branch) return gitError("branch required");
      const b = validBranch(a.branch);
      const option = (
        { "ff-only": "--ff-only", "no-ff": "--no-ff", squash: "--squash" } as Record<string, string>
      )[(a.strategy || "ff-only").toLowerCase()];
      if (option === undefined) return gitError("bad strategy", "ff-only|no-ff|squash");
      const currentBranch = (await readCurrentBranch(c, rp)) || "";
      if (isProtected(currentBranch, await repoPolicy(c, rp)))
        return gitError(
          `protected_branch: HEAD is on protected branch ${JSON.stringify(currentBranch)}; git_action never merges into it (any strategy, dry_run included)`,
          `Changes reach a protected branch through review: from the agent branch, git_submit(repo, title, body) pushes it and opens a pull request. Only if the user explicitly asks for a local merge, run \`git merge ${b}\` with execute_shell.`,
          { branch: currentBranch, merge_branch: b },
        );
      const cmd = ["git", "merge", option, b];
      if (a.dry_run)
        return ok({
          dry_run: true,
          would_run: cmd,
          hint: "Merge is destructive; inspect 'conflicts' action after if strategy!=ff-only.",
        });
      const r = await runGit(c, rp, cmd);
      return r["ok"] === true && !succeeded(r) ? mergeFailure(c, rp, b, currentBranch, r) : r;
    }
    case "cherry_check":
      return cherryCheck(c, rp, a.target);
    default:
      return gitError(
        "unknown action",
        "switch|stage|unstage|restore|fetch|pull|stash|stash_pop|stash_list|merge|cherry_check",
      );
  }
}

/** `git_action`, under the changes snapshot of mutating actions; a command that failed is never a success. */
export function gitAction(c: GitAccount, a: GitActionArgs): Promise<Dict> {
  return avecChangements("git", changesSnapshot(c, a.action, a.dry_run), async () => {
    try {
      const act = (a.action || "").trim().toLowerCase();
      const r =
        act === "init" || act === "clone" ? await initOrClone(c, act, a) : await repoAction(c, act, a);
      return gitFailure(r, `${act}_failed`, ADVICE[act] ?? "");
    } catch (e) {
      if (e instanceof ToolRefusal) return gitError(e.message);
      return gitError(`unexpected: ${strExc(e)}`);
    }
  });
}
