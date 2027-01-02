// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/git/git-tools.ts — what the `git` tools publish to the model: text, hints and result; their arguments are described where they are read. */
import {
  boolean,
  forwarded,
  integer,
  list,
  map,
  maybe,
  publishedTool,
  results,
  success,
  text,
} from "@elpis/mcp-tools";
import type { ToolFamily } from "@elpis/mcp-tools";

import {
  gitAbandonArgumentsSchema,
  gitActionArgumentsSchema,
  gitCloneArgumentsSchema,
  gitCommitArgumentsSchema,
  gitInspectArgumentsSchema,
  gitQueryArgumentsSchema,
  gitRfArgumentsSchema,
  gitStartWorkArgumentsSchema,
  gitSubmitArgumentsSchema,
  gitWriteArgumentsSchema,
} from "./git-arguments-schema";

const GIT: ToolFamily = {
  famille: "git",
  category: { name: "git", label: "Git", icon: "ph-git-branch", color: "slate" },
};
const POLICY = { serial: true, replay_safe: false };
/** The tools that talk to a remote have more time. */
const REMOTE_POLICY = { serial: true, replay_safe: false, timeout_s: 360 };

export const gitQueryTool = publishedTool({
  ...GIT,
  name: "git_query",
  arguments: gitQueryArgumentsSchema,
  description: `Git read-only queries. action:
status        : porcelain + branch info
log           : oneline log (max_count). target=ref to log from.
diff          : target=ref or 'staged' or 'HEAD~1' (vs working tree).
                target2 set → diff target..target2 (ranges).
show          : target=ref (commit/tag). Full patch + metadata.
blame         : target=filepath (required). start_line/max_lines optional.
branches      : list branches. target='all' for remote too.
tags          : list tags.
remotes       : list remotes with URLs.
conflicts     : list files with unresolved conflicts (rebase/merge state).
grep          : pattern=str, target=pathspec. ignore_case.
files         : list tracked files. pattern=glob.
find_text     : pattern=text, target=glob. grep in files (incl. untracked).
read          : target=filepath. start_line/max_lines slice.
repos         : v15 — list all git repos found in your sandbox (depth ≤ 3).
                Does NOT require \`\`repo\`\` arg. Returns {repos: [...]} with
                path + default_branch + is_clean for each.`,
  hints: ["readOnly", "idempotent"],
  policy: POLICY,
  result: results(
    success(
      `Result of git_query (list/find/grep/show/blame/log/diff/status/branch/remote/tag).

Carries action-specific extras (\`\`hits\`\`, \`\`files\`\`, \`\`log\`\`, \`\`diff\`\`,
\`\`branches\`\`, \`\`tags\`\`, …) via \`\`extra='allow'\`\`. The common fields
declared here are the ones the LLM benefits from seeing in the schema.`,
      {
        action: maybe(text(), "The query action that was dispatched."),
        repo: maybe(text(), "Repository path (absolute, host)."),
        count: maybe(integer(), "Result count (where applicable: hits, files, branches, …)."),
        truncated: maybe(boolean(), "True iff the result was capped."),
      },
    ),
  ),
});

export const gitWriteTool = publishedTool({
  ...GIT,
  name: "git_write",
  arguments: gitWriteArgumentsSchema,
  description: `Modify repo files (doesn't stage or commit). Actions: write|replace.

write   : create / overwrite / append. mode=overwrite|append. content=text.
replace : find+replace in file. find=text, replace=text, regex=bool.
With regex=true, find is a JavaScript regular expression; \`\\w \\W \\b \\B\` count letters and digits of any script;
the Python spellings (?P<name>…), \\A, \\Z and a leading (?i)/(?m)/(?s) are accepted.
In replace, $ is always a literal dollar, \\1, \\g<name> and \\g<0> are the group references,
and \\n \\t \\r \\\\ are the only other escapes.
dry_run : preview changes without writing.`,
  hints: [],
  policy: POLICY,
  result: results(
    success("Result of git_write (create/edit/append/delete/find_replace files in a repo).", {
      action: maybe(text(), "The write action that was dispatched."),
      path: maybe(text(), "Absolute host path of the file written."),
      repo: maybe(text(), "Repository path."),
      bytes: maybe(integer(), "Final file size in bytes."),
      sha256: maybe(text(), "Final SHA-256 of the file."),
      dry_run: maybe(boolean()),
    }),
  ),
});

export const gitActionTool = publishedTool({
  ...GIT,
  name: "git_action",
  arguments: gitActionArgumentsSchema,
  description: `Safe git workflow (NO commit, NO push in this version).

Actions:
  init          : initialize a new repo. repo=<n>. Fails if repo exists.
                  Creates <repo>/ at your sandbox root (/work) with \`.git/\`
                  inside, and MATERIALIZES the initial branch with an empty
                  scaffold commit (so \`switch\`/\`start_work\` work right away).
                  branch=<n> sets initial branch (default 'main').
  clone         : clone an HTTPS git URL into <repo>. target=<https-url>
                  (only https:// allowed for safety — no ssh, no file://).
                  branch=<n> optional: the branch checked out. Takes the last
                  50 commits of every branch (git_clone: the whole history).
  switch        : switch branch. branch=name. create=True to create.
  stage         : git add. paths=[...] or empty for -A.
  unstage       : git reset HEAD -- <paths>. paths optional (all).
  restore       : git restore <paths> (undo worktree changes). paths required.
  fetch         : git fetch. target=remote (default 'origin').
  pull          : git pull (ff-only by default). target=remote, branch=name.
                  strategy='ff-only'|'merge'|'rebase'.
  stash         : git stash push -u. message optional.
  stash_pop     : git stash pop.
  stash_list    : git stash list.
  merge         : git merge <branch> --ff-only (safe). branch required.
                  strategy='ff-only' (default) | 'no-ff' | 'squash'.
  cherry_check  : dry-run check if \`target\`=ref can be cherry-picked cleanly.
                  (Does not actually apply — inspect conflicts first.)

dry_run=True   : show what would happen without executing side-effecting ops.`,
  hints: ["openWorld"],
  policy: REMOTE_POLICY,
  result: results(
    success("Result of git_action (branch/checkout/merge/rebase/pull/fetch/reset/restore/stash).", {
      action: maybe(text()),
      repo: maybe(text()),
      branch: maybe(text()),
      dry_run: maybe(boolean()),
    }),
  ),
});

export const gitRfTool = publishedTool({
  ...GIT,
  name: "git_rf",
  arguments: gitRfArgumentsSchema,
  description: `Robot Framework tools. action: scan|find|settings.
scan     : scan repo for RF libraries (with keywords + recommended imports).
find     : find a keyword by name. fuzzy=True for partial match.
settings : generate *** Settings *** block from keywords_used=[...].`,
  hints: ["readOnly", "idempotent"],
  policy: POLICY,
  result: results(
    success("Result of git_rf (scan | find | settings). Fields populated per action.", {
      count: maybe(integer(), "Match count (find)."),
      libraries_found: maybe(integer(), "Number of RF libraries found (scan)."),
      import_summary: maybe(list(map(forwarded())), "Per-library {library, import, keywords} (scan)."),
      catalog_text: maybe(text(), "Human-readable library/keyword catalog (scan)."),
      found: maybe(boolean(), "Whether the keyword was found (find)."),
      query: maybe(text(), "Echoed keyword_name (find)."),
      matches: maybe(
        list(map(forwarded())),
        "Keyword matches {keyword, library, file, import, args, doc, exact} (find).",
      ),
      settings_block: maybe(text(), "Generated *** Settings *** block (settings)."),
      resolved: maybe(list(map(forwarded())), "Resolved keywords {keyword, library} (settings)."),
      unresolved: maybe(list(text()), "Keywords that couldn't be resolved (settings)."),
    }),
  ),
});

export const gitInspectTool = publishedTool({
  ...GIT,
  name: "git_inspect",
  arguments: gitInspectArgumentsSchema,
  description: `v15 — One-call snapshot of a repo's state.

Replaces \`\`git_query(action='status') + branches + log + remote\`\`.
Returns a structured dict the agent can read at a glance::

  {
    "ok": true,
    "branch": "agent/fix-login-a1b2c3d4",
    "default_branch": "main",
    "is_protected_branch": false,
    "is_agent_branch": true,
    "dirty": {"staged": 0, "unstaged": 2, "untracked": 1, "files": [...]},
    "upstream": "origin/agent/fix-login-a1b2c3d4",  (null, like ahead and behind: never pushed)
    "ahead": 2,
    "behind": 0,
    "recent_commits": [{"sha": "...", "subject": "..."}],
    "remotes": [{"name": "origin", "url": "..."}],
    "policy": {"protected_branches": [...], "allowed_agent_prefixes": [...]}
  }

Use this BEFORE any write op to know where you stand.`,
  hints: ["readOnly", "idempotent"],
  policy: POLICY,
  result: results(
    success("Result of git_inspect (config/hooks/remotes/auth/index inspection).", {
      action: maybe(text()),
      repo: maybe(text()),
    }),
  ),
});

export const gitStartWorkTool = publishedTool({
  ...GIT,
  name: "git_start_work",
  arguments: gitStartWorkArgumentsSchema,
  description: `v15 — Start working on a repo: setup + create agent branch.

This is the ONLY way an agent should prepare a repo for modification.
Bundles into one call:

  1. Ensure git user.email / user.name are set (auto-fills if missing)
  2. Fetch the base branch (default: the remote's default branch)
  3. Create + switch to \`\`agent/<branch_intent>-<8hex>\`\` from it; uncommitted changes come along
  4. Returns the new branch name + base used`,
  hints: ["openWorld"],
  policy: POLICY,
  result: results(
    success("Result of git_start_work (clone if missing → pull → branch off).", {
      repo: maybe(text()),
      branch: maybe(text(), "The newly-created agent/<intent>-<hash> branch."),
      base_branch: maybe(text(), "Branch we branched OFF of."),
      cloned: maybe(boolean(), "True iff the repo was newly cloned."),
      pulled: maybe(boolean(), "True iff a pull happened (existing repo)."),
    }),
  ),
});

export const gitCommitTool = publishedTool({
  ...GIT,
  name: "git_commit",
  arguments: gitCommitArgumentsSchema,
  description: `v15 — Stage + commit in one shot. Refuses on protected branches.

Staged changes are scanned for secrets (cloud keys, tokens, private keys, .env secrets, passwords in code): a hit refuses the commit with \`\`secrets_detected\`\` and masked \`\`findings\`\`; \`\`allow_secrets=true\`\` commits anyway. Documentation example values are ignored, e.g. the AWS key \`\`AKIAIOSFODNN7EXAMPLE\`\` or values containing example, sample, dummy, fake, changeme or \`\`<...>\`\`.`,
  hints: [],
  policy: POLICY,
  result: results(
    success("Result of git_commit (stage selected paths + commit).", {
      repo: maybe(text()),
      sha: maybe(text(), "Commit SHA (full)."),
      message: maybe(text(), "Commit message that was applied."),
      files: maybe(list(text()), "Paths included in the commit."),
      dry_run: maybe(boolean()),
    }),
  ),
});

export const gitSubmitTool = publishedTool({
  ...GIT,
  name: "git_submit",
  arguments: gitSubmitArgumentsSchema,
  description: "v15 — Push current branch + open a PR/MR. Atomic ship-for-review.",
  hints: ["openWorld"],
  policy: { ...POLICY, confirm: { rule: "git_push" } },
  result: results(
    success("Result of git_submit (push branch + open PR/MR upstream).", {
      repo: maybe(text()),
      branch: maybe(text()),
      pushed: maybe(boolean()),
      pr_url: maybe(text(), "URL of the pull/merge request."),
      pr_number: maybe(integer()),
    }),
  ),
});

export const gitAbandonTool = publishedTool({
  ...GIT,
  name: "git_abandon",
  arguments: gitAbandonArgumentsSchema,
  description: `v15 — Escape hatch: drop the current agent branch and go back to base.

Use when an agent realizes its approach is wrong and wants to start over.`,
  hints: ["destructive"],
  policy: POLICY,
  result: results(
    success("Result of git_abandon (reset --hard + branch delete — destructive).", {
      repo: maybe(text()),
      branch: maybe(text()),
      deleted: maybe(boolean()),
    }),
  ),
});

export const gitCloneTool = publishedTool({
  ...GIT,
  name: "git_clone",
  arguments: gitCloneArgumentsSchema,
  description: `v15 — Clone a git repo (http/https) into the sandbox.

The clone lands DIRECTLY in the sandbox (or a relative subdir given by
\`\`into_path\`\`), NOT in \`\`git_repos/\`\` anymore (legacy layout).

CREDENTIALS (private repo): the token of the Git account registered for the
host is used automatically (also by push / pull / git_submit). No tool takes
a token and a token in the URL is rejected: if the clone needs credentials,
ask the user to add a Git account for this host in Settings › Secrets › Git accounts.`,
  hints: ["openWorld"],
  policy: REMOTE_POLICY,
  result: results(
    success("Result of git_clone.", { repo: maybe(text()), url: maybe(text()), branch: maybe(text()) }),
  ),
});
