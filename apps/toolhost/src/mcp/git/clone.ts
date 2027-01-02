// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/git/clone.ts — clone of the agent's tools (`git_clone`, `git_action clone`), through the authenticating relay with the token of the host's Git account, read by the core for the network operation only (no token is ever received from the agent). */
import type { Dict } from "@elpis/common";
import { AgentError } from "../../files";
import { ok } from "@elpis/mcp-tools";

import { agentErrorText, failureText } from "../agent-errors";
import {
  containerCwd,
  gitError,
  failureReason,
  pathParts,
  repoGit,
  runGitNetwork,
  succeeded,
  validBranch,
} from "./common";
import type { GitAccount } from "./common";
import type { GitCloneArguments } from "./git-arguments-schema";
import { defaultBranch } from "../../git/branches";
import { cloneArgs, cloneSource, removeFailedClone } from "../../git/clone";
import { gitSettings } from "../../git/repo";
import { ToolRefusal } from "../../tool-refusal";

/** What to do when a repository asks for credentials: only the user enters them, in the settings. */
const NO_ACCOUNT =
  "Private repo? Ask the user to add a Git account for this host in Settings › Secrets › Git accounts: " +
  "its token is then used automatically by clone / push / pull / git_submit. A token is never passed to a tool, nor in the URL.";

/** `depth`: the last commits only, for a large repository. */
type CloneRequest = GitCloneArguments & { depth?: number; dry_run?: boolean };

/** What to do about a failed clone, from what git or the relay said. */
function cloneAdvice(failure: Dict, reason: string, credentialed: boolean, shallow: boolean): string {
  if (failure["returncode"] === 124)
    return shallow
      ? "The repository is very large or the network too slow."
      : "git_action(action='clone') takes the last commits only, which is much faster on a large repository.";
  if (/remote branch .* not found/iu.test(reason))
    return "Pass a branch that exists there, or none to clone the default one.";
  // A forge also answers "not found" for a private repository it does not want to reveal.
  if (!/\b40[134]\b|authenticat|could not read|denied|not found/iu.test(reason))
    return "Check the URL and that its server can be reached.";
  return credentialed
    ? "Check the URL, then the Git account's token (the user updates it in Settings › Secrets › Git accounts)."
    : NO_ACCOUNT;
}

/** `git_clone`: folder inferred from the URL, clone through the relay (which asks the core for the token of the host's Git account); whether it found one decides the advice given on a failure. */
export async function gitClone(c: GitAccount, a: CloneRequest): Promise<Dict> {
  try {
    const { url, folder: name } = cloneSource(a.url);
    const dest = a.into_path || name;
    if (!dest) return gitError("cannot_infer_path", "Pass into_path='<dir>' explicitly.");
    const parts = pathParts(dest);
    if (!parts.length || parts.includes("..") || /^[/~]/u.test(dest))
      return gitError("bad_into_path", "into_path must be relative + no '..'.");
    const rel = parts.join("/");
    const [folder, marker]: Dict[] = await c.space.stats([rel, `${rel}/.git`]);
    if (folder?.["kind"] === "error")
      return gitError(
        "target_outside_sandbox",
        `into_path is not usable in the sandbox: ${String(folder["error"] ?? "None")}`,
      );
    if (folder?.["kind"] !== "missing")
      return marker?.["kind"] === "dir" || marker?.["kind"] === "file"
        ? gitError(
            "repo_exists",
            `A git repo already exists at ${dest}. Use git_start_work to begin work, or pick a different folder.`,
          )
        : gitError("path_exists", `${dest} already exists. Pick a different folder or clean up first.`);
    const args = cloneArgs(url, rel, { branch: a.branch && validBranch(a.branch), depth: a.depth });
    if (a.dry_run) return ok({ dry_run: true, would_run: ["git", ...args], would_create: containerCwd(rel) });
    const lookalike = await c.space.unicodeTwin(rel);
    const r = await runGitNetwork(c, "", args, { url, timeout: gitSettings.cloneTimeoutS });
    if (!succeeded(r)) {
      await removeFailedClone(c.space, rel);
      const code = String(r["error"]);
      const reason = failureReason(r);
      if (code === "git_rule") return gitError(`git_rule_refused: ${reason}`);
      if (code === "not_approved") return gitError(`${code}: ${reason}`);
      if (["blocked_remote", "scheme_not_relayed", "malformed_url"].includes(code))
        return gitError(
          `clone_url_blocked: ${reason}`,
          "Only http(s) URLs allowed (no ssh/file/git:, no embedded creds) and the host must not resolve to a loopback or link-local address (SSRF protection).",
        );
      const advice = cloneAdvice(r, reason, c.credentialed, !!a.depth);
      return gitError("clone_failed", `git clone failed: ${reason}. ${advice}`, {
        remote: url,
        credentialed: c.credentialed,
        ...(typeof r["returncode"] === "number" ? { returncode: r["returncode"] } : {}),
      });
    }
    return ok({
      path: rel,
      remote: url,
      default_branch: await defaultBranch(repoGit(c, rel), "origin"),
      next_step: `Call git_start_work(repo=${JSON.stringify(rel)}, branch_intent='<describe>') to begin work.`,
      ...(lookalike ? { warning: lookalike } : {}),
    });
  } catch (e) {
    if (e instanceof ToolRefusal) return gitError(e.message);
    if (e instanceof AgentError) return gitError(e.code, agentErrorText(e.code, e.message));
    return gitError(`unexpected: ${failureText(e)}`);
  }
}
