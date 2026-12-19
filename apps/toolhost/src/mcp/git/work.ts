// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/git/work.ts — intent tools: git_inspect, git_start_work, git_commit, git_submit (push through the relay, PR opened by the core), git_abandon. */
import type { Dict } from "@elpis/common";
import { warnThrottled, safeSlice } from "@elpis/common";
import { RelayRefused } from "@elpis/sandbox/shared";
import type { CompteRappel } from "../../files";
import { ok } from "@elpis/mcp-tools";

import { enAnglais } from "../anglais";
import { avecChangements } from "../changements";
import { changesSnapshot } from "./action";
import {
  assurerConfig,
  baseParDefaut,
  BILAN_STAT,
  brancheAgent,
  brancheCourante,
  brancheValide,
  cheminSur,
  depotSur,
  errGit,
  estBrancheAgent,
  estProtegee,
  executer,
  executerReseau,
  gitLines,
  intentionValide,
  jetonDisponible,
  lectureGit,
  ligneEchec,
  parseGitNumber,
  politique,
  reussi,
  sortie,
  strExc,
  teteNonNee,
  tetePristine,
  tirer,
} from "./commun";
import type { CompteGit } from "./commun";
import { secretsDuDiff } from "./secrets";
import { ToolRefusal } from "../../tool-refusal";
import { redactedCause } from "../../redacted-cause";

/** Staged diff read for the secret search (characters); beyond it, the scan is reported incomplete. */
const SCANNED_DIFF_MAX = 2_000_000;

/** Words of a line of git output, split at white space. */
function words(s: string): string[] {
  return s.split(/\s+/u).filter((w) => w !== "");
}

/** Strips the double quotes at both ends of a string. */
function stripQuotes(s: string): string {
  return s.replace(/^"+|"+$/gu, "");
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
    if (e instanceof ToolRefusal) return errGit(e.message);
    return errGit(`unexpected: ${strExc(e)}`);
  }
}

/** `git_inspect`: branch, base, policy, dirty state, ahead/behind, last 5 commits, remotes. */
export function gitInspect(c: CompteGit, a: { repo: string }): Promise<Dict> {
  return guard(async () => {
    const rp = await depotSur(c.esp, a.repo);
    const br = (await brancheCourante(c, rp)) || "";
    const base = await baseParDefaut(c, rp);
    const pol = await politique(c, rp);
    const st = await lectureGit(c, rp, ["status", "--porcelain=v1"], { timeout: 6, maxOut: 10_000 });
    let [staged, unstaged, untracked] = [0, 0, 0];
    const files: Dict[] = [];
    for (const line of gitLines(sortie(st))) {
      if (!line) continue;
      const xy = safeSlice(line, 0, 2);
      let p = stripQuotes([...line].slice(3).join("").trim());
      if (p.includes(" -> ")) p = stripQuotes(p.slice(p.indexOf(" -> ") + 4).trim());
      const [x, y] = [...xy];
      if (x !== " " && x !== "?") staged++;
      if (y !== undefined && y !== " " && y !== "?") unstaged++;
      if (xy === "??") untracked++;
      if (files.length < 30) files.push({ xy, path: p });
    }
    let [ahead, behind] = [0, 0];
    const ab = await lectureGit(c, rp, ["rev-list", "--left-right", "--count", "@{u}...HEAD"], {
      timeout: 4,
      maxOut: 200,
    });
    if (reussi(ab)) {
      const parts = words(sortie(ab));
      const [g, d] = parts.map(parseGitNumber);
      if (parts.length === 2 && g !== null && g !== undefined && d !== null && d !== undefined)
        [behind, ahead] = [g, d];
    }
    const log = await lectureGit(c, rp, ["log", "-n", "5", "--pretty=format:%H%x7c%s%x7c%an%x7c%ar"], {
      timeout: 4,
      maxOut: 3000,
    });
    const commits: Dict[] = [];
    if (log["ok"] === true)
      for (const line of gitLines(sortie(log))) {
        const p = line.split("|");
        if (p.length < 4) continue;
        commits.push({
          sha: safeSlice(p[0] ?? "", 0, 8),
          subject: p[1],
          author: p[2],
          when: p.slice(3).join("|"),
        });
      }
    const rem = await lectureGit(c, rp, ["remote", "-v"], { timeout: 3, maxOut: 2000 });
    const remotes = new Map<string, string>();
    if (rem["ok"] === true)
      for (const line of gitLines(sortie(rem))) {
        const p = words(line);
        if (p.length >= 2 && !remotes.has(p[0] as string)) remotes.set(p[0] as string, p[1] as string);
      }
    return ok({
      branch: br,
      default_branch: base,
      is_protected_branch: estProtegee(br, pol),
      is_agent_branch: estBrancheAgent(br, pol),
      dirty: { staged, unstaged, untracked, files },
      ahead,
      behind,
      recent_commits: commits,
      remotes: [...remotes].map(([name, url]) => ({ name, url })),
      policy: pol,
    });
  });
}

/** `git_start_work`: git config, protected base, non-fatal ff-only pull, branch `agent/<intent>-<8 hex>` (reused if already on it). */
export function gitStartWork(
  c: CompteGit,
  a: { repo: string; branch_intent: string; base: string },
): Promise<Dict> {
  return avecChangements("git", changesSnapshot(c, undefined, false), () =>
    guard(async () => {
      const rp = await depotSur(c.esp, a.repo);
      const intent = intentionValide(a.branch_intent || "");
      const pol = await politique(c, rp);
      await assurerConfig(c, rp);
      const base = brancheValide((a.base || "").trim() || (await baseParDefaut(c, rp)));
      if (!estProtegee(base, pol))
        return errGit(
          "base_not_protected",
          `Base branch ${JSON.stringify(base)} is not in protected_branches. Agent branches must be cut from a protected branch (main/master/develop/etc). Either pass base='main' explicitly, or update .git-tool-policy.json.`,
          { base, protected: pol.protected_branches },
        );
      const cur = await brancheCourante(c, rp);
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
      let baseSha = "";
      let pullNote: string;
      if (await teteNonNee(c, rp)) {
        if (cur && cur !== base)
          return errGit(
            "empty_repo_base_mismatch",
            `Repo has no commit yet and HEAD is on unborn branch ${JSON.stringify(cur)}, not ${JSON.stringify(base)} — an unborn branch cannot be switched to. Pass base=${JSON.stringify(cur)}, or make a first commit on ${JSON.stringify(base)} first.`,
            { branch: cur, base },
          );
        pullNote = "skipped (empty repo — no commit yet)";
      } else {
        const sw = await executer(c, rp, ["git", "switch", base], { timeout: 8 });
        if (!reussi(sw))
          return errGit(
            "switch_base_failed",
            `Couldn't switch to base branch ${JSON.stringify(base)}. Check for uncommitted changes (use git_inspect first to see dirty state). stderr: ${field(sw, "stderr", 200)}`,
          );
        const pl = await tirer(c, rp, "origin", base, "--ff-only", 20);
        pullNote = reussi(pl)
          ? "ok"
          : `skipped (${safeSlice(String(pl["stderr"] || pl["fix"] || pl["error"] || "unknown"), 0, 80)})`;
        const sha = await lectureGit(c, rp, ["rev-parse", "HEAD"], { timeout: 3, maxOut: 200 });
        baseSha = sha["ok"] === true ? safeSlice(sortie(sha).trim(), 0, 8) : "";
      }
      const newBranch = brancheAgent(intent, prefix);
      const creation = await executer(c, rp, ["git", "switch", "-c", newBranch], { timeout: 6 });
      if (!reussi(creation))
        return errGit(
          "create_branch_failed",
          `Could not create branch ${JSON.stringify(newBranch)}. stderr: ${field(creation, "stderr", 200)}`,
        );
      return ok({
        branch: newBranch,
        base,
        base_sha: baseSha,
        pull: pullNote,
        ready: true,
        message: `Ready to work on ${JSON.stringify(newBranch)} (base: ${base}). Make your edits via fs.write_file or git_write, then git_commit, then git_submit.`,
      });
    }),
  );
}

/** `pr` sub-agent: `origin` remote checked BEFORE branching or committing; `null` if it exists. */
export function noRemoteRefusal(c: CompteGit, repo: string): Promise<Dict | null> {
  return guard(async () => {
    const rp = await depotSur(c.esp, repo);
    const rem = await lectureGit(c, rp, ["remote", "get-url", "origin"], { timeout: 3, maxOut: 1000 });
    if (sortie(rem).trim()) return {};
    return errGit(
      "no_remote: no 'origin' remote configured; checked before branching or committing, nothing was changed",
      "Return status blocked to the parent: the repository needs an 'origin' remote (added by the user) before a pull request can be opened.",
    );
  }).then((r) => (r["ok"] === false ? r : null));
}

/** `git_commit`: stages according to `scope` then commits; refused outside an agent branch, except the first commit of a fresh repo. */
export function gitCommit(
  c: CompteGit,
  a: { repo: string; message: string; scope: string; paths: string[]; allow_secrets?: boolean },
): Promise<Dict> {
  return guard(async () => {
    if (!a.message || !a.message.trim())
      return errGit(
        "message_empty",
        "Commit message required (imperative mood, e.g. 'Fix login redirect on 401').",
      );
    let msg = a.message.trim();
    if ([...msg].length > 2000) msg = safeSlice(msg, 0, 1997) + "...";
    const rp = await depotSur(c.esp, a.repo);
    const pol = await politique(c, rp);
    const br = (await brancheCourante(c, rp)) || "";
    await assurerConfig(c, rp);
    const initial = await tetePristine(c, rp);
    if (!initial) {
      if (estProtegee(br, pol))
        return errGit(
          "protected_branch",
          `HEAD is on protected branch ${JSON.stringify(br)}. Cannot commit. Call git_start_work(repo=${JSON.stringify(a.repo)}, branch_intent='<describe-task>') to create an agent branch first.`,
          { branch: br },
        );
      if (!estBrancheAgent(br, pol))
        return errGit(
          "not_agent_branch",
          `Branch ${JSON.stringify(br)} doesn't match an allowed agent prefix (${JSON.stringify(pol.allowed_agent_prefixes)}). The agent can only commit on branches it created via git_start_work.`,
          { branch: br },
        );
    }
    const scope = (a.scope || "auto").toLowerCase();
    if (scope === "auto") {
      const stg = await executer(c, rp, ["git", "add", "-A"], { timeout: 10 });
      if (!reussi(stg)) return errGit("stage_failed", `git add -A failed: ${field(stg, "stderr", 200)}`);
    } else if (scope === "paths") {
      if (!a.paths.length) return errGit("paths_required", "scope='paths' requires paths=[...].");
      const safePaths: string[] = [];
      for (const p of a.paths) {
        try {
          safePaths.push(cheminSur(p));
        } catch (e) {
          if (!(e instanceof ToolRefusal)) throw e;
          return errGit("bad_path", e.message, { path: p });
        }
      }
      const stg = await executer(c, rp, ["git", "add", "--", ...safePaths], { timeout: 10 });
      if (!reussi(stg)) return errGit("stage_failed", `git add failed: ${field(stg, "stderr", 200)}`);
    }
    const chk = await lectureGit(c, rp, ["diff", "--cached", "--name-only"], { timeout: 4, maxOut: 10_000 });
    if (!gitLines(sortie(chk)).some((l) => l.trim()))
      return errGit(
        "nothing_to_commit",
        `No staged changes for scope=${JSON.stringify(scope)}. If you expected changes, check git_inspect to see the dirty state. For untracked files, use scope='auto' or stage explicitly via scope='paths'.`,
      );
    let incomplete = false;
    if (!a.allow_secrets) {
      const d = await executer(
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
      if (!reussi(d))
        return errGit("secret_scan_failed", `git diff --cached failed: ${field(d, "stderr", 200)}`);
      incomplete = d["truncated"] === true;
      const t = secretsDuDiff(sortie(d));
      if (t.length)
        return errGit(
          `secrets_detected: ${t.length} potential secret(s) in the staged changes; nothing was committed`,
          "Remove the secret (and rotate it if it is real) or keep its file out of the commit (.gitignore, scope='paths'), then commit again; the changes stay staged. For test fixtures or a false positive, pass allow_secrets=true.",
          { branch: br, findings: t.slice(0, 50), findings_total: t.length },
        );
    }
    const cm = await executer(c, rp, ["git", "commit", "-m", msg], { timeout: 10, libres: new Set([3]) });
    if (!reussi(cm)) return errGit("commit_failed", `git commit failed: ${field(cm, "stderr", 300)}`);
    const sha = await lectureGit(c, rp, ["rev-parse", "HEAD"], { timeout: 3, maxOut: 200 });
    const stat = await lectureGit(c, rp, ["log", "-1", "--pretty=format:", "--stat", "--shortstat"], {
      timeout: 4,
      maxOut: 5000,
    });
    let [n, insertions, deletions] = [0, 0, 0];
    for (const line of gitLines(sortie(stat))) {
      const m = BILAN_STAT.exec(line);
      if (!m) continue;
      [n, insertions, deletions] = [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)];
      break;
    }
    const out = ok({
      sha: sha["ok"] === true ? safeSlice(sortie(sha).trim(), 0, 8) : "",
      branch: br,
      files_changed: n,
      insertions,
      deletions,
      message: msg,
      next_step: "When ready to ship for review, call git_submit(repo, title, body, base='main').",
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
    account: CompteRappel,
    request: { remote_url: string; head: string; base: string; title: string; body: string; draft: boolean },
  ): Promise<PrOutcome | null>;
}

// Largest PR body passed to the core (forges cap far below it).
const BODY_MAX = 200_000;

const NO_TOKEN =
  " (no Git account provides a token for this host: ask the user to add one in Settings › Secrets › Git accounts; a token is never passed to a tool)";

/** `git_submit`: agent branch pushed through the relay (only it may move), then PR opened by the core or a fallback URL. */
export function gitSubmit(
  c: CompteGit,
  pr: PrPort | null,
  a: { repo: string; title: string; body: string; base: string; draft: boolean },
): Promise<Dict> {
  return guard(async () => {
    if (!a.title || !a.title.trim()) return errGit("title_required", "PR title is required (max 256 chars).");
    const title = safeSlice(a.title.trim(), 0, 256);
    const rp = await depotSur(c.esp, a.repo);
    const pol = await politique(c, rp);
    const br = (await brancheCourante(c, rp)) || "";
    if (estProtegee(br, pol))
      return errGit(
        "protected_branch",
        `HEAD on ${JSON.stringify(br)} is protected. Submit only from agent branches.`,
        {
          branch: br,
        },
      );
    if (!estBrancheAgent(br, pol))
      return errGit(
        "not_agent_branch",
        `Branch ${JSON.stringify(br)} doesn't match agent prefix. Use git_start_work first.`,
        {
          branch: br,
        },
      );
    const rem = await lectureGit(c, rp, ["remote", "get-url", "origin"], { timeout: 3, maxOut: 1000 });
    const remote = sortie(rem).trim();
    if (!remote)
      return errGit(
        "no_remote",
        "No 'origin' remote configured. Add one via `git remote add origin <url>` (currently not exposed as a tool — ask the user to do it).",
      );
    const uid = await c.uid();
    let tokenAvailable = false;
    if (uid)
      try {
        await c.esp.gitAnciensIdentifiants(uid, c.username);
        tokenAvailable = await jetonDisponible(c, uid, remote);
      } catch (e) {
        warnThrottled("git: checking the stored credentials", redactedCause(e));
        tokenAvailable = false;
      }
    let pushUrl: string;
    try {
      pushUrl = await c.esp.gitRemoteUrl(rp, "origin", { push: true });
    } catch (e) {
      if (e instanceof RelayRefused) return errGit(e.code, enAnglais(e.message));
      throw e;
    }
    const push = await executerReseau(c, rp, ["push", "--no-follow-tags", "-u", "origin", "HEAD"], {
      url: pushUrl,
      pushRefs: [`refs/heads/${br}`],
      timeout: 30,
    });
    if (push["error"] === "git_rule")
      return errGit(`git_rule_refused: ${String(push["fix"] || push["message"])}`);
    if (!reussi(push)) {
      const note = tokenAvailable ? "" : NO_TOKEN;
      if (push["error"] === "timeout" || push["returncode"] === 124)
        return errGit(
          "push_timeout",
          `'git push' to ${JSON.stringify(remote)} did not answer within 30s: the remote is probably unreachable (host or network down) or stuck on authentication${note}. Check that origin answers before retrying (retrying unchanged hits the same timeout).`,
          { branch: br, remote, returncode: push["returncode"] ?? null, timed_out: true },
        );
      let detail = String(push["stderr"] || push["stdout"] || push["fix"] || push["message"] || "").trim();
      if (!detail) detail = `git returned no output: probably a silent authentication failure${note}`;
      return errGit(
        "push_failed",
        `git push failed: ${safeSlice(detail, 0, 400)}. Common causes: missing credentials (ask the user to add a Git account for this host in Settings › Secrets › Git accounts), force-push required (NOT enabled automatically), or a remote that refuses.`,
        { branch: br, remote, returncode: push["returncode"] ?? null },
      );
    }
    const base = brancheValide((a.base || "").trim() || (await baseParDefaut(c, rp)));
    const ahead = await lectureGit(c, rp, ["rev-list", "--count", `origin/${base}..HEAD`], {
      timeout: 4,
      maxOut: 200,
    });
    const commitsPushed = parseGitNumber(sortie(ahead) || "0") ?? 0;
    let body: string;
    if (!a.body || !a.body.trim()) {
      const cm = await lectureGit(c, rp, ["log", `origin/${base}..HEAD`, "--pretty=format:* %s"], {
        timeout: 4,
        maxOut: 4000,
      });
      body =
        "(auto-generated by Elpis git_submit)\n\n" +
        `## Commits in this PR\n${sortie(cm)}\n\n` +
        "## Notes\nEdit this description with context, validation steps, and screenshots if applicable.";
    } else body = a.body.trim();
    if (!uid)
      return errGit(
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
        : await pr.ouvrirPr(c.compte(uid), request).catch((e: unknown) => {
            warnThrottled("git: opening the pull request", redactedCause(e));
            return null;
          });
    if (outcome === null)
      return errGit(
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
      return errGit(
        s("message") || "unexpected: pr_service_error",
        s("hint"),
        s("hint") ? { branch: br, commits_pushed: commitsPushed } : {},
      );
    case "rejected":
      return errGit(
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
      return errGit(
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
      return errGit(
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
      return errGit(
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
  c: CompteGit,
  rp: string,
  br: string,
  base: string,
  keepBranch: boolean,
): Promise<AbandonBackup | { refusal: Dict }> {
  const ref = `${ABANDON_REF_PREFIX}${br}-${timestamp()}`;
  const refuse = (step: string, r: Dict): { refusal: Dict } => ({
    refusal: errGit(
      `abandon_not_saved: ${step} failed (${r["ok"] === true ? ligneEchec(r) : typeof r["message"] === "string" ? r["message"] : ""}); nothing was discarded`,
      "The branch and its changes are untouched (uncommitted changes may now be staged). Fix the cause, or keep the work with git_commit, then retry git_abandon.",
      { branch: br },
    ),
  });
  const st = await lectureGit(c, rp, ["status", "--porcelain=v1"], { timeout: 10, maxOut: 100_000 });
  if (!reussi(st)) return refuse("git status", st);
  const head = await lectureGit(c, rp, ["rev-parse", "HEAD"], { timeout: 4, maxOut: 200 });
  if (!reussi(head)) return refuse("git rev-parse HEAD", head);
  const sha = sortie(head).trim();
  const dirtyLines = gitLines(sortie(st)).filter((l) => l.trim());
  let changes: Dict | null = null;
  if (dirtyLines.length) {
    await assurerConfig(c, rp);
    const added = await executer(c, rp, ["git", "add", "-A"], { timeout: 60 });
    if (!reussi(added)) return refuse("git add -A", added);
    const tree = await executer(c, rp, ["git", "write-tree"], { timeout: 30 });
    if (!reussi(tree)) return refuse("git write-tree", tree);
    const msg = `git_abandon: uncommitted changes of ${br}`;
    const cm = await executer(c, rp, ["git", "commit-tree", sortie(tree).trim(), "-p", sha, "-m", msg], {
      timeout: 30,
      libres: new Set([6]),
    });
    if (!reussi(cm)) return refuse("git commit-tree", cm);
    const saved = sortie(cm).trim();
    const update = await executer(c, rp, ["git", "update-ref", `${ref}-changes`, saved, ""], {
      timeout: 10,
    });
    if (!reussi(update)) return refuse("git update-ref", update);
    changes = {
      ref: `${ref}-changes`,
      sha: safeSlice(saved, 0, 8),
      files: dirtyLines.slice(0, 50),
      files_total: dirtyLines.length,
    };
  }
  let branch: Dict | null = null;
  if (!keepBranch) {
    const n = await lectureGit(c, rp, ["rev-list", "--count", `${base}..${sha}`], {
      timeout: 10,
      maxOut: 200,
    });
    const unmergedCommits = reussi(n) ? parseGitNumber(sortie(n)) : null;
    if (unmergedCommits !== 0) {
      const update = await executer(c, rp, ["git", "update-ref", ref, sha, ""], { timeout: 10 });
      if (!reussi(update)) return refuse("git update-ref", update);
      branch = { ref, sha: safeSlice(sha, 0, 8), unmerged_commits: unmergedCommits };
    }
  }
  return { changes, branch };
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
export function gitAbandon(c: CompteGit, a: { repo: string; keep_branch: boolean }): Promise<Dict> {
  return avecChangements("git", changesSnapshot(c, undefined, false), () =>
    guard(async () => {
      const rp = await depotSur(c.esp, a.repo);
      const pol = await politique(c, rp);
      const br = (await brancheCourante(c, rp)) || "";
      if (estProtegee(br, pol))
        return errGit(
          "protected_branch",
          `HEAD is on protected ${JSON.stringify(br)}. Nothing to abandon — you're already on the base.`,
          { branch: br },
        );
      if (!estBrancheAgent(br, pol))
        return errGit(
          "not_agent_branch",
          `Branch ${JSON.stringify(br)} isn't an agent branch (no allowed prefix match). Refusing to discard — use a fine-grained tool if this is intentional.`,
          { branch: br },
        );
      const base = await baseParDefaut(c, rp);
      const backup = await backupBeforeAbandon(c, rp, br, base, a.keep_branch);
      if ("refusal" in backup) return backup.refusal;
      await executer(c, rp, ["git", "reset", "--hard", "HEAD"], { timeout: 6 });
      await executer(c, rp, ["git", "clean", "-fd"], { timeout: 6 });
      const sw = await executer(c, rp, ["git", "switch", base], { timeout: 6 });
      if (!reussi(sw))
        return errGit(
          "switch_base_failed",
          `Couldn't switch to base ${JSON.stringify(base)}: ${field(sw, "stderr", 200)}`,
          { saved: backup, recover: recoverCommand(br, backup, true) },
        );
      let deleted: string | null = null;
      if (!a.keep_branch) {
        const dl = await executer(c, rp, ["git", "branch", "-D", br], { timeout: 4 });
        if (reussi(dl)) deleted = br;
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
