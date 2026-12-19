// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/git/work.ts — intent tools: git_inspect, git_start_work, git_commit, git_submit (push through the relay, PR opened by the core), git_abandon. */
import type { Dict } from "@elpis/common";
import { warnThrottled, safeSlice } from "@elpis/common";
import { RelayRefused } from "@elpis/sandbox/shared";
import type { CallbackAccount } from "../../files";
import { ok } from "@elpis/mcp-tools";

import { enAnglais } from "../anglais";
import { avecChangements } from "../changements";
import { changesSnapshot } from "./action";
import {
  agentBranch,
  ensureConfig,
  failureLine,
  gitError,
  gitFailure,
  gitLines,
  gitTokenAvailable,
  isAgentBranch,
  isHeadPristine,
  isHeadUnborn,
  isProtected,
  output,
  parseGitNumber,
  readCurrentBranch,
  repoGit,
  repoPolicy,
  runGit,
  runGitNetwork,
  runGitReadOnly,
  runGitRemote,
  safePath,
  safeRepo,
  STAT_SUMMARY,
  strExc,
  succeeded,
  validBranch,
  validIntent,
} from "./common";
import type { GitAccount } from "./common";
import { secretsDuDiff } from "./secrets";
import { startPoint, SWITCH } from "../../git/branches";
import type { RunGit } from "../../git/branches";
import { readRepoStatus } from "../../git/outputs";
import { ToolRefusal } from "../../tool-refusal";
import { redactedCause } from "../../redacted-cause";

/** Staged diff read for the secret search (characters); beyond it, the scan is reported incomplete. */
const SCANNED_DIFF_MAX = 2_000_000;

/** Words of a line of git output, split at white space. */
function words(s: string): string[] {
  return s.split(/\s+/u).filter((w) => w !== "");
}

/** First `n` characters of the string field `key` of an envelope (empty if absent or not a string). */
function field(r: Dict, key: string, n: number): string {
  const v = r[key];
  return safeSlice(typeof v === "string" ? v : "", 0, n);
}

/** A `ToolRefusal` becomes the envelope of its message; any other failure becomes `unexpected: …`. */
async function guard(f: () => Promise<Dict>): Promise<Dict> {
  try {
    return await f();
  } catch (e) {
    if (e instanceof ToolRefusal) return gitError(e.message);
    return gitError(`unexpected: ${strExc(e)}`);
  }
}

/** `git_inspect`: branch, base, policy, dirty state, ahead/behind, last 5 commits, remotes. */
export function gitInspect(c: GitAccount, a: { repo: string }): Promise<Dict> {
  return guard(async () => {
    const rp = await safeRepo(c.space, a.repo);
    const pol = await repoPolicy(c, rp);
    const { default_branch, ...policy } = pol;
    const args = ["status", "--porcelain=v2", "--branch", "-z"];
    const r = await runGitReadOnly(c, rp, args, { timeout: 10, maxOut: 1_000_000 });
    if (!succeeded(r)) return gitFailure(r, "status_failed");
    const { branch, upstream, ahead, behind, files } = readRepoStatus(output(r));
    const log = await runGitReadOnly(c, rp, ["log", "-n", "5", "--pretty=format:%H%x7c%s%x7c%an%x7c%ar"], {
      timeout: 4,
      maxOut: 3000,
    });
    const commits: Dict[] = [];
    if (log["ok"] === true)
      for (const line of gitLines(output(log))) {
        const p = line.split("|");
        if (p.length < 4) continue;
        commits.push({
          sha: safeSlice(p[0] ?? "", 0, 8),
          subject: p[1],
          author: p[2],
          when: p.slice(3).join("|"),
        });
      }
    const rem = await runGitReadOnly(c, rp, ["remote", "-v"], { timeout: 3, maxOut: 2000 });
    const remotes = new Map<string, string>();
    if (rem["ok"] === true)
      for (const line of gitLines(output(rem))) {
        const p = words(line);
        if (p.length >= 2 && !remotes.has(p[0] as string)) remotes.set(p[0] as string, p[1] as string);
      }
    return ok({
      branch,
      default_branch,
      is_protected_branch: isProtected(branch, pol),
      is_agent_branch: isAgentBranch(branch, pol),
      dirty: {
        staged: files.filter((f) => !" ?".includes(f.index)).length,
        unstaged: files.filter((f) => !" ?".includes(f.worktree)).length,
        untracked: files.filter((f) => f.index === "?").length,
        files: files.slice(0, 30).map((f) => ({ xy: f.index + f.worktree, path: f.path })),
      },
      upstream,
      ahead,
      behind,
      recent_commits: commits,
      remotes: [...remotes].map(([name, url]) => ({ name, url })),
      policy,
    });
  });
}

/** `base` argument: a branch of origin, named with or without it; `null` when it is not given. */
function askedBase(base: string): string | null {
  const name = base.trim().replace(/^origin\//u, "");
  return name ? validBranch(name) : null;
}

/** `base` brought from origin into its remote branch, which a single-branch clone does not follow by itself. */
function fetchBase(c: GitAccount, rp: string, base: string): Promise<Dict> {
  const refspec = `+refs/heads/${base}:refs/remotes/origin/${base}`;
  return runGitRemote(c, rp, "origin", ["fetch", "--no-recurse-submodules", "origin", refspec], 60);
}

/** Why a network command failed: the line git gives, or the refusal of the relay. */
function reason(r: Dict): string {
  return r["ok"] === true ? failureLine(r) : String(r["fix"] || r["message"] || r["error"]);
}

/** Refusal without a branch to work from: no commit yet, unknown default branch, base that could not be fetched. */
async function noBase(c: GitAccount, rp: string, base: string | null, fetched: Dict = {}): Promise<Dict> {
  if (await isHeadUnborn(c, rp))
    return gitError(
      "empty_repo",
      "This repo has no commit yet, so there is no base to branch from. Make the first commit with git_commit (allowed on the initial branch) and, if the repo has a remote, ask the user to push that branch; then call git_start_work again.",
    );
  const list = "List the branches with git_query(action='branches', target='all')";
  return base === null
    ? gitError(
        "base_unknown",
        `The default branch of this repo is unknown. ${list} and pass the right one as base.`,
      )
    : gitError(
        "base_unavailable",
        `Base branch ${JSON.stringify(base)} could not be taken from origin: ${reason(fetched)}. ${list} and pass one that exists there as base; a branch that exists only here must first be pushed by the user.`,
        { base },
      );
}

/** `git_start_work`: git config, protected base brought up to date, branch `agent/<intent>-<8 hex>` created from it without switching to it (reused if already on it). */
export function gitStartWork(
  c: GitAccount,
  a: { repo: string; branch_intent: string; base: string },
): Promise<Dict> {
  return avecChangements("git", changesSnapshot(c, undefined, false), () =>
    guard(async () => {
      const rp = await safeRepo(c.space, a.repo);
      const intent = validIntent(a.branch_intent || "");
      const pol = await repoPolicy(c, rp, true);
      await ensureConfig(c, rp);
      const base = askedBase(a.base) ?? pol.default_branch;
      if (base === null) return noBase(c, rp, base);
      // Without a known default branch, the one asked for is taken as it is.
      if (pol.default_branch !== null && !isProtected(base, pol))
        return gitError(
          "base_not_protected",
          `Base branch ${JSON.stringify(base)} is not in protected_branches. Agent branches must be cut from a protected branch: leave base empty for the default one (${JSON.stringify(pol.default_branch)}), or add it to .git-tool-policy.json.`,
          { base, protected: pol.protected_branches },
        );
      const cur = await readCurrentBranch(c, rp);
      const prefix = pol.allowed_agent_prefixes[0] ?? "agent/";
      if (cur && cur.startsWith(prefix)) {
        const rest = cur.slice(prefix.length);
        if (`-${rest}-`.includes(`-${intent}-`) && rest.startsWith(intent + "-"))
          return ok({
            branch: cur,
            base,
            message: `Already on agent branch for intent ${JSON.stringify(intent)} — reusing.`,
            reused: true,
          });
      }
      const fetched = await fetchBase(c, rp, base);
      const start = await startPoint(repoGit(c, rp), base);
      if (start === null) return noBase(c, rp, base, fetched);
      const newBranch = agentBranch(intent, prefix);
      const creation = await runGit(c, rp, ["git", ...SWITCH, "-c", newBranch, "--no-track", start], {
        timeout: 60,
      });
      if (!succeeded(creation))
        return gitError(
          "create_branch_failed",
          `Could not create branch ${JSON.stringify(newBranch)} from ${JSON.stringify(base)}. Check for uncommitted changes (use git_inspect first to see dirty state). stderr: ${field(creation, "stderr", 200)}`,
        );
      const sha = await runGitReadOnly(c, rp, ["rev-parse", "HEAD"], { timeout: 3, maxOut: 200 });
      let pull = "ok";
      if (!succeeded(fetched)) pull = `skipped (${safeSlice(reason(fetched), 0, 200)})`;
      else if (start.startsWith("refs/heads/"))
        pull = `ok; started from the local ${base}, which has commits that origin does not`;
      return ok({
        branch: newBranch,
        base,
        base_sha: safeSlice(output(sha).trim(), 0, 8),
        pull,
        ready: true,
        message: `Ready to work on ${JSON.stringify(newBranch)} (base: ${base}). Make your edits via fs.write_file or git_write, then git_commit, then git_submit.`,
      });
    }),
  );
}

/** `pr` sub-agent: `origin` remote checked BEFORE branching or committing; `null` if it exists. */
export function noRemoteRefusal(c: GitAccount, repo: string): Promise<Dict | null> {
  return guard(async () => {
    const rp = await safeRepo(c.space, repo);
    const rem = await runGitReadOnly(c, rp, ["remote", "get-url", "origin"], { timeout: 3, maxOut: 1000 });
    if (output(rem).trim()) return {};
    return gitError(
      "no_remote: no 'origin' remote configured; checked before branching or committing, nothing was changed",
      "Return status blocked to the parent: the repository needs an 'origin' remote (added by the user) before a pull request can be opened.",
    );
  }).then((r) => (r["ok"] === false ? r : null));
}

/** `git_commit`: stages according to `scope` then commits; refused outside an agent branch, except the first commit of a fresh repo. */
export function gitCommit(
  c: GitAccount,
  a: { repo: string; message: string; scope: string; paths: string[]; allow_secrets?: boolean },
): Promise<Dict> {
  return guard(async () => {
    if (!a.message || !a.message.trim())
      return gitError(
        "message_empty",
        "Commit message required (imperative mood, e.g. 'Fix login redirect on 401').",
      );
    let msg = a.message.trim();
    if ([...msg].length > 2000) msg = safeSlice(msg, 0, 1997) + "...";
    const rp = await safeRepo(c.space, a.repo);
    const pol = await repoPolicy(c, rp);
    const br = (await readCurrentBranch(c, rp)) || "";
    await ensureConfig(c, rp);
    const initial = await isHeadPristine(c, rp);
    if (!initial) {
      if (isProtected(br, pol))
        return gitError(
          "protected_branch",
          `HEAD is on protected branch ${JSON.stringify(br)}. Cannot commit. Call git_start_work(repo=${JSON.stringify(a.repo)}, branch_intent='<describe-task>') to create an agent branch first.`,
          { branch: br },
        );
      if (!isAgentBranch(br, pol))
        return gitError(
          "not_agent_branch",
          `Branch ${JSON.stringify(br)} doesn't match an allowed agent prefix (${JSON.stringify(pol.allowed_agent_prefixes)}). The agent can only commit on branches it created via git_start_work.`,
          { branch: br },
        );
    }
    const scope = (a.scope || "auto").toLowerCase();
    if (scope === "auto") {
      const stg = await runGit(c, rp, ["git", "add", "-A"], { timeout: 10 });
      if (!succeeded(stg)) return gitError("stage_failed", `git add -A failed: ${field(stg, "stderr", 200)}`);
    } else if (scope === "paths") {
      if (!a.paths.length) return gitError("paths_required", "scope='paths' requires paths=[...].");
      const safePaths: string[] = [];
      for (const p of a.paths) {
        try {
          safePaths.push(safePath(p));
        } catch (e) {
          if (!(e instanceof ToolRefusal)) throw e;
          return gitError("bad_path", e.message, { path: p });
        }
      }
      const stg = await runGit(c, rp, ["git", "add", "--", ...safePaths], { timeout: 10 });
      if (!succeeded(stg)) return gitError("stage_failed", `git add failed: ${field(stg, "stderr", 200)}`);
    }
    const chk = await runGitReadOnly(c, rp, ["diff", "--cached", "--name-only"], {
      timeout: 4,
      maxOut: 10_000,
    });
    if (!gitLines(output(chk)).some((l) => l.trim()))
      return gitError(
        "nothing_to_commit",
        `No staged changes for scope=${JSON.stringify(scope)}. If you expected changes, check git_inspect to see the dirty state. For untracked files, use scope='auto' or stage explicitly via scope='paths'.`,
      );
    let incomplete = false;
    if (!a.allow_secrets) {
      const d = await runGit(
        c,
        rp,
        [
          "git",
          "-c",
          "core.quotePath=false",
          "diff",
          "--cached",
          "-U0",
          "--no-color",
          "--no-ext-diff",
          "--no-textconv",
        ],
        { timeout: 30, maxOut: SCANNED_DIFF_MAX },
      );
      if (!succeeded(d))
        return gitError("secret_scan_failed", `git diff --cached failed: ${field(d, "stderr", 200)}`);
      incomplete = d["truncated"] === true;
      const t = secretsDuDiff(output(d));
      if (t.length)
        return gitError(
          `secrets_detected: ${t.length} potential secret(s) in the staged changes; nothing was committed`,
          "Remove the secret (and rotate it if it is real) or keep its file out of the commit (.gitignore, scope='paths'), then commit again; the changes stay staged. For test fixtures or a false positive, pass allow_secrets=true.",
          { branch: br, findings: t.slice(0, 50), findings_total: t.length },
        );
    }
    const cm = await runGit(c, rp, ["git", "commit", "-m", msg], {
      timeout: 10,
      freePositions: new Set([3]),
    });
    if (!succeeded(cm)) return gitError("commit_failed", `git commit failed: ${field(cm, "stderr", 300)}`);
    const sha = await runGitReadOnly(c, rp, ["rev-parse", "HEAD"], { timeout: 3, maxOut: 200 });
    const stat = await runGitReadOnly(c, rp, ["log", "-1", "--pretty=format:", "--stat", "--shortstat"], {
      timeout: 4,
      maxOut: 5000,
    });
    let [n, insertions, deletions] = [0, 0, 0];
    for (const line of gitLines(output(stat))) {
      const m = STAT_SUMMARY.exec(line);
      if (!m) continue;
      [n, insertions, deletions] = [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)];
      break;
    }
    const out = ok({
      sha: sha["ok"] === true ? safeSlice(output(sha).trim(), 0, 8) : "",
      branch: br,
      files_changed: n,
      insertions,
      deletions,
      message: msg,
      next_step: "When ready to ship for review, call git_submit(repo, title, body).",
    });
    if (incomplete)
      out["warning"] =
        `secret scan incomplete: the staged diff is larger than ${SCANNED_DIFF_MAX} characters`;
    if (initial) {
      out["initial_commit"] = true;
      out["note"] =
        "First real commit of a fresh repo — allowed on any branch. From now on, protected-branch rules apply: use git_start_work for further changes.";
    }
    return out;
  });
}

/** Outcome of the PR request returned by the core (`/api/internal/git/pr`); the caller gets `null` when the core is unreachable. */
export interface PrOutcome {
  /** One of fallback, blocked_api_base, no_api, failed, opened, error, rejected; a newer core may name another. */
  readonly outcome: string;
  readonly [field: string]: unknown;
}

/** What the host asks the core to open the PR (signed account and caller): the PR API token never leaves main. */
export interface PrPort {
  ouvrirPr(
    account: CallbackAccount,
    request: { remote_url: string; head: string; base: string; title: string; body: string; draft: boolean },
  ): Promise<PrOutcome | null>;
}

// Largest PR body passed to the core (forges cap far below it).
const BODY_MAX = 200_000;

const NO_TOKEN =
  " (no Git account provides a token for this host: ask the user to add one in Settings › Secrets › Git accounts; a token is never passed to a tool)";

/** `git_submit`: agent branch pushed through the relay (only it may move), then PR opened by the core or a fallback URL. */
export function gitSubmit(
  c: GitAccount,
  pr: PrPort | null,
  a: { repo: string; title: string; body: string; base: string; draft: boolean },
): Promise<Dict> {
  return guard(async () => {
    if (!a.title || !a.title.trim())
      return gitError("title_required", "PR title is required (max 256 chars).");
    const title = safeSlice(a.title.trim(), 0, 256);
    const rp = await safeRepo(c.space, a.repo);
    const pol = await repoPolicy(c, rp, true);
    const br = (await readCurrentBranch(c, rp)) || "";
    if (isProtected(br, pol))
      return gitError(
        "protected_branch",
        `HEAD on ${JSON.stringify(br)} is protected. Submit only from agent branches.`,
        {
          branch: br,
        },
      );
    if (!isAgentBranch(br, pol))
      return gitError(
        "not_agent_branch",
        `Branch ${JSON.stringify(br)} doesn't match agent prefix. Use git_start_work first.`,
        {
          branch: br,
        },
      );
    const rem = await runGitReadOnly(c, rp, ["remote", "get-url", "origin"], { timeout: 3, maxOut: 1000 });
    const remote = output(rem).trim();
    if (!remote)
      return gitError(
        "no_remote",
        "No 'origin' remote configured. Add one via `git remote add origin <url>` (currently not exposed as a tool — ask the user to do it).",
      );
    const base = askedBase(a.base) ?? pol.default_branch;
    if (base === null) return noBase(c, rp, base);
    const target = `refs/remotes/origin/${base}`;
    if (!(await repoGit(c, rp)(["show-ref", "--verify", "-q", target])).ok) {
      const fetched = await fetchBase(c, rp, base);
      if (!succeeded(fetched)) return noBase(c, rp, base, fetched);
    }
    const uid = await c.uid();
    let tokenAvailable = false;
    if (uid)
      try {
        await c.space.gitAnciensIdentifiants(uid, c.username);
        tokenAvailable = await gitTokenAvailable(c, uid, remote);
      } catch (e) {
        warnThrottled("git: checking the stored credentials", redactedCause(e));
        tokenAvailable = false;
      }
    let pushUrl: string;
    try {
      pushUrl = await c.space.gitRemoteUrl(rp, "origin", { push: true });
    } catch (e) {
      if (e instanceof RelayRefused) return gitError(e.code, enAnglais(e.message));
      throw e;
    }
    const push = await runGitNetwork(c, rp, ["push", "--no-follow-tags", "-u", "origin", "HEAD"], {
      url: pushUrl,
      pushRefs: [`refs/heads/${br}`],
      timeout: 30,
    });
    if (push["error"] === "git_rule")
      return gitError(`git_rule_refused: ${String(push["fix"] || push["message"])}`);
    if (!succeeded(push)) {
      const note = tokenAvailable ? "" : NO_TOKEN;
      if (push["error"] === "timeout" || push["returncode"] === 124)
        return gitError(
          "push_timeout",
          `'git push' to ${JSON.stringify(remote)} did not answer within 30s: the remote is probably unreachable (host or network down) or stuck on authentication${note}. Check that origin answers before retrying (retrying unchanged hits the same timeout).`,
          { branch: br, remote, returncode: push["returncode"] ?? null, timed_out: true },
        );
      let detail = String(push["stderr"] || push["stdout"] || push["fix"] || push["message"] || "").trim();
      if (!detail) detail = `git returned no output: probably a silent authentication failure${note}`;
      return gitError(
        "push_failed",
        `git push failed: ${safeSlice(detail, 0, 400)}. Common causes: missing credentials (ask the user to add a Git account for this host in Settings › Secrets › Git accounts), force-push required (NOT enabled automatically), or a remote that refuses.`,
        { branch: br, remote, returncode: push["returncode"] ?? null },
      );
    }
    const ahead = await runGitReadOnly(c, rp, ["rev-list", "--count", `${target}..HEAD`], {
      timeout: 4,
      maxOut: 200,
    });
    const commitsPushed = parseGitNumber(output(ahead) || "0") ?? 0;
    let body: string;
    if (!a.body || !a.body.trim()) {
      const cm = await runGitReadOnly(c, rp, ["log", `${target}..HEAD`, "--pretty=format:* %s"], {
        timeout: 4,
        maxOut: 4000,
      });
      body =
        "(auto-generated by Elpis git_submit)\n\n" +
        `## Commits in this PR\n${output(cm)}\n\n` +
        "## Notes\nEdit this description with context, validation steps, and screenshots if applicable.";
    } else body = a.body.trim();
    if (!uid)
      return gitError(
        "unknown_account",
        `Pushed to origin/${br}, but the account ${JSON.stringify(c.username)} is unknown to the application: PR not opened, open it manually.`,
        { branch: br, commits_pushed: commitsPushed },
      );
    const request = {
      remote_url: pushUrl,
      head: br,
      base,
      title: title.toWellFormed(),
      body: safeSlice(body, 0, BODY_MAX).toWellFormed(),
      draft: a.draft,
    };
    const outcome =
      pr === null
        ? null
        : await pr.ouvrirPr(c.callbackAccount(uid), request).catch((e: unknown) => {
            warnThrottled("git: opening the pull request", redactedCause(e));
            return null;
          });
    if (outcome === null)
      return gitError(
        "pr_service_unavailable",
        `Pushed to origin/${br}, but the application could not be reached to open the PR: run git_submit again later, or open it manually.`,
        { branch: br, commits_pushed: commitsPushed },
      );
    return submitReply(outcome, br, commitsPushed, base, a.draft);
  });
}

/** `git_submit` reply according to the outcome returned by the core. */
function submitReply(r: PrOutcome, br: string, commitsPushed: number, base: string, draft: boolean): Dict {
  const s = (key: string): string => (typeof r[key] === "string" ? (r[key] as string) : "");
  const shown = (key: string, absent: string): string => {
    const v = r[key];
    return typeof v === "string" || typeof v === "number" ? String(v) : absent;
  };
  switch (r.outcome) {
    case "error":
      return gitError(
        s("message") || "unexpected: pr_service_error",
        s("hint"),
        s("hint") ? { branch: br, commits_pushed: commitsPushed } : {},
      );
    case "rejected":
      return gitError(
        "pr_request_rejected",
        `Pushed to origin/${br}, but the application refused the PR request (HTTP ${shown("status", "?")}): open the PR manually.`,
        { branch: br, commits_pushed: commitsPushed },
      );
    case "fallback": {
      const provider = s("provider") || "unknown";
      const host = s("host");
      const message =
        provider === "unknown"
          ? `Pushed to origin/${br}, but the host ${JSON.stringify(host)} is not recognized automatically (self-hosted). To open the PR without a token, ask the user to add a Git account with the right provider type (e.g. 'gitea') for this host in Settings › Secrets › Git accounts.`
          : `Pushed to origin/${br}. No Git account for ${host || provider}: open the PR via fallback_url, or ask the user to add one in Settings › Secrets › Git accounts.`;
      return ok({
        branch: br,
        commits_pushed: commitsPushed,
        provider,
        fallback_url: s("fallback_url"),
        message,
      });
    }
    case "blocked_api_base":
      return gitError(
        "blocked_api_base",
        `The Git account API (${JSON.stringify(s("api_base"))}) is refused by the SSRF guard: ${s("reason")}. Ask the user to fix its API base in Settings › Secrets › Git accounts.`,
        { branch: br, commits_pushed: commitsPushed, fallback_url: s("fallback_url") },
      );
    case "no_api":
      return ok({
        branch: br,
        commits_pushed: commitsPushed,
        provider: s("provider_type"),
        fallback_url: s("fallback_url"),
        message: `Connector ${JSON.stringify(s("provider_type"))} has no PR API — open the PR via fallback_url.`,
      });
    case "failed":
      return gitError(
        typeof r["error_code"] === "string" ? r["error_code"] : "pr_open_failed",
        `PR API call failed: ${shown("error", "unknown")}. Status: ${shown("status", "none")}. Push succeeded though — you can open the PR manually via fallback_url.`,
        {
          fallback_url: s("fallback_url"),
          branch: br,
          commits_pushed: commitsPushed,
          api_response: s("api_response"),
        },
      );
    case "opened":
      return ok({
        branch: br,
        commits_pushed: commitsPushed,
        provider: s("provider_type"),
        pr_url: r["pr_url"] ?? null,
        pr_number: r["pr_number"] ?? null,
        draft,
        already_open: r["already_open"] ?? false,
        base,
        message: `PR opened: ${shown("pr_url", "unknown")} (draft=${String(draft)}). Hand this URL to a human for review/merge.`,
      });
    default:
      return gitError(
        "pr_service_error",
        `Pushed to origin/${br}, but the application returned an unknown PR outcome (${JSON.stringify(r.outcome)}): open the PR manually.`,
        { branch: br, commits_pushed: commitsPushed },
      );
  }
}

/** Prefix of the backup refs of `git_abandon`: outside the branches, never pushed. */
const ABANDON_REF_PREFIX = "refs/elpis/abandoned/";

/** Compact UTC timestamp of a backup ref (`20261017T172400Z`). */
function timestamp(): string {
  return new Date()
    .toISOString()
    .replace(/[-:]/gu, "")
    .replace(/\.\d+Z$/u, "Z");
}

interface AbandonBackup {
  readonly changes: Dict | null;
  readonly branch: Dict | null;
}

/** Backups made before any discard: uncommitted changes (staged, unstaged, untracked) as a commit outside the branches, head of an unmerged branch to delete; a failed step returns the refusal, nothing is discarded. */
async function backupBeforeAbandon(
  c: GitAccount,
  rp: string,
  br: string,
  start: string,
  keepBranch: boolean,
): Promise<AbandonBackup | { refusal: Dict }> {
  const ref = `${ABANDON_REF_PREFIX}${br}-${timestamp()}`;
  const refuse = (step: string, r: Dict): { refusal: Dict } => ({
    refusal: gitError(
      `abandon_not_saved: ${step} failed (${r["ok"] === true ? failureLine(r) : typeof r["message"] === "string" ? r["message"] : ""}); nothing was discarded`,
      "The branch and its changes are untouched (uncommitted changes may now be staged). Fix the cause, or keep the work with git_commit, then retry git_abandon.",
      { branch: br },
    ),
  });
  // Whatever the settings of the repository hide: what is not listed here is not saved.
  const args = ["status", "--porcelain=v1", "--untracked-files=normal"];
  const st = await runGitReadOnly(c, rp, args, { timeout: 10, maxOut: 100_000 });
  if (!succeeded(st)) return refuse("git status", st);
  const head = await runGitReadOnly(c, rp, ["rev-parse", "HEAD"], { timeout: 4, maxOut: 200 });
  if (!succeeded(head)) return refuse("git rev-parse HEAD", head);
  const sha = output(head).trim();
  const dirtyLines = gitLines(output(st)).filter((l) => l.trim());
  let changes: Dict | null = null;
  if (dirtyLines.length) {
    await ensureConfig(c, rp);
    const added = await runGit(c, rp, ["git", "add", "-A"], { timeout: 60 });
    if (!succeeded(added)) return refuse("git add -A", added);
    const tree = await runGit(c, rp, ["git", "write-tree"], { timeout: 30 });
    if (!succeeded(tree)) return refuse("git write-tree", tree);
    const msg = `git_abandon: uncommitted changes of ${br}`;
    const cm = await runGit(c, rp, ["git", "commit-tree", output(tree).trim(), "-p", sha, "-m", msg], {
      timeout: 30,
      freePositions: new Set([6]),
    });
    if (!succeeded(cm)) return refuse("git commit-tree", cm);
    const saved = output(cm).trim();
    const update = await runGit(c, rp, ["git", "update-ref", `${ref}-changes`, saved, ""], {
      timeout: 10,
    });
    if (!succeeded(update)) return refuse("git update-ref", update);
    changes = {
      ref: `${ref}-changes`,
      sha: safeSlice(saved, 0, 8),
      files: dirtyLines.slice(0, 50),
      files_total: dirtyLines.length,
    };
  }
  let branch: Dict | null = null;
  if (!keepBranch) {
    const n = await runGitReadOnly(c, rp, ["rev-list", "--count", `${start}..${sha}`], {
      timeout: 10,
      maxOut: 200,
    });
    const unmergedCommits = succeeded(n) ? parseGitNumber(output(n)) : null;
    if (unmergedCommits !== 0) {
      const update = await runGit(c, rp, ["git", "update-ref", ref, sha, ""], { timeout: 10 });
      if (!succeeded(update)) return refuse("git update-ref", update);
      branch = { ref, sha: safeSlice(sha, 0, 8), unmerged_commits: unmergedCommits };
    }
  }
  return { changes, branch };
}

/** `git switch` arguments to go back to the base: its local branch, the commit of that branch when another worktree holds it, else a new one from origin's. */
async function backToBase(git: RunGit, base: string): Promise<string[]> {
  const ref = `refs/heads/${base}`;
  const { stdout } = await git(["for-each-ref", "--format=%(refname)%00%(worktreepath)", ref]);
  const heldBy = gitLines(stdout)
    .map((row) => row.split("\0"))
    .find(([name]) => name === ref)?.[1];
  if (heldBy === undefined) return [...SWITCH, "-c", base, `refs/remotes/origin/${base}`];
  return heldBy ? [...SWITCH, "--detach", ref] : [...SWITCH, base];
}

/** Exact command that brings the abandoned work back: branch recreated (or found), then changes reapplied, staged. */
function recoverCommand(br: string, s: AbandonBackup, branchExists: boolean): string | null {
  const changesRef = s.changes ? String(s.changes["ref"]) : null;
  const from = s.branch ? String(s.branch["ref"]) : changesRef ? `${changesRef}~1` : null;
  const cmds: string[] = [];
  if (branchExists) {
    if (changesRef) cmds.push(`git switch ${br}`);
  } else if (from) cmds.push(`git switch -c ${br} ${from}`);
  if (changesRef) cmds.push(`git cherry-pick --no-commit ${changesRef}`);
  return cmds.length ? cmds.join(" && ") : null;
}

/** `git_abandon`: pending changes and unmerged commits saved under `refs/elpis/abandoned/`, then dropped; back to the base, agent branch deleted (except `keep_branch`). */
export function gitAbandon(c: GitAccount, a: { repo: string; keep_branch: boolean }): Promise<Dict> {
  return avecChangements("git", changesSnapshot(c, undefined, false), () =>
    guard(async () => {
      const rp = await safeRepo(c.space, a.repo);
      const pol = await repoPolicy(c, rp);
      const br = (await readCurrentBranch(c, rp)) || "";
      if (isProtected(br, pol))
        return gitError(
          "protected_branch",
          `HEAD is on protected ${JSON.stringify(br)}. Nothing to abandon — you're already on the base.`,
          { branch: br },
        );
      if (!isAgentBranch(br, pol))
        return gitError(
          "not_agent_branch",
          `Branch ${JSON.stringify(br)} isn't an agent branch (no allowed prefix match). Refusing to discard — use a fine-grained tool if this is intentional.`,
          { branch: br },
        );
      const base = pol.default_branch;
      const start = base === null ? null : await startPoint(repoGit(c, rp), base);
      if (base === null || start === null)
        return gitError(
          "base_unknown",
          "The branch to go back to could not be determined; nothing was discarded. Switch to it with git_action(action='switch', branch='<name>') instead.",
          { branch: br },
        );
      const backup = await backupBeforeAbandon(c, rp, br, start, a.keep_branch);
      if ("refusal" in backup) return backup.refusal;
      // All that was saved is staged, and goes with the reset; `clean` would also take files no longer ignored.
      for (const args of [["reset", "--hard"], await backToBase(repoGit(c, rp), base)]) {
        const r = await runGit(c, rp, ["git", ...args], { timeout: 60 });
        if (!succeeded(r))
          return gitError(
            "switch_base_failed",
            `Couldn't go back to base ${JSON.stringify(base)}: git ${args[0]}: ${reason(r)}`,
            { saved: backup, recover: recoverCommand(br, backup, true) },
          );
      }
      let deleted: string | null = null;
      if (!a.keep_branch) {
        const dl = await runGit(c, rp, ["git", "branch", "-D", br], { timeout: 4 });
        if (succeeded(dl)) deleted = br;
      }
      const wasSaved = backup.changes !== null || backup.branch !== null;
      return ok({
        returned_to: base,
        deleted_branch: deleted,
        kept_branch: a.keep_branch ? br : null,
        saved: backup,
        recover: recoverCommand(br, backup, deleted === null),
        note: wasSaved
          ? "Pending changes and unmerged commits were saved under refs/elpis/abandoned/ before being discarded (see 'saved'); run 'recover' with execute_shell to get them back. You can start fresh via git_start_work."
          : "Nothing needed saving (clean tree, no unmerged commit). You can start fresh via git_start_work.",
      });
    }),
  );
}
