// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/git/clone.ts — clone of the agent's tools (`git_clone`, `git_action clone`), through the authenticating relay with the token of the host's Git account, read by the core for the network operation only (no token is ever received from the agent). */
import type { Dict } from "@elpis/common";
import { warnThrottled } from "@elpis/common";
import { AgentError } from "../../files";
import { ok } from "@elpis/mcp-tools";

import { agentEnAnglais } from "../anglais";
import {
  containerCwd,
  gitError,
  gitTokenAvailable,
  networkReason,
  repoGit,
  runGitNetwork,
  strExc,
  succeeded,
  validBranch,
} from "./common";
import type { GitAccount } from "./common";
import { defaultBranch } from "../../git/branches";
import { cloneArgs, removeFailedClone } from "../../git/clone";
import { gitSettings } from "../../git/repo";
import { ToolRefusal } from "../../tool-refusal";
import { redactedCause } from "../../redacted-cause";

/** What to do when a repository asks for credentials: only the user enters them, in the settings. */
const NO_ACCOUNT =
  "Private repo? Ask the user to add a Git account for this host in Settings › Secrets › Git accounts: " +
  "its token is then used automatically by clone / push / pull / git_submit. A token is never passed to a tool, nor in the URL.";

interface CloneRequest {
  url: string;
  into_path: string;
  branch: string;
  /** Last commits only, for a large repository. */
  depth?: number;
  dry_run?: boolean;
}

/** What to do about a failed clone, from what git or the relay said. */
function cloneAdvice(failure: Dict, reason: string, credentialed: boolean, shallow: boolean): string {
  if (failure["returncode"] === 124)
    return shallow
      ? "The repository is very large or the network too slow."
      : "git_action(action='clone') takes the last commits only, which is much faster on a large repository.";
  // A forge also answers "not found" for a private repository it does not want to reveal.
  if (!/\b40[134]\b|authenticat|could not read|denied|not found/iu.test(reason))
    return "Check the URL and that its server can be reached.";
  return credentialed
    ? "Check the URL, then the Git account's token (the user updates it in Settings › Secrets › Git accounts)."
    : NO_ACCOUNT;
}

/** `git_clone`: folder inferred from the URL, clone through the relay (which asks the core for the token of the host's Git account); whether there is a token, checked without reading it, decides the advice given on a failure. */
export async function gitClone(c: GitAccount, a: CloneRequest): Promise<Dict> {
  try {
    const url = (a.url || "").trim();
    const dest = a.into_path || /\/([^/]+?)(?:\.git)?\/?$/u.exec(url)?.[1];
    if (!dest) return gitError("cannot_infer_path", "Pass into_path='<dir>' explicitly.");
    const parts = dest.split("/").filter((x) => x !== "" && x !== ".");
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
    const uid = await c.uid();
    let credentialed = false;
    if (uid)
      try {
        await c.space.gitAnciensIdentifiants(uid, c.username);
        credentialed = await gitTokenAvailable(c, uid, url);
      } catch (e) {
        warnThrottled("git: checking the stored credentials", redactedCause(e));
      }
    const lookalike = await c.space.jumeauUnicode(rel);
    const r = await runGitNetwork(c, "", args, { url, timeout: gitSettings.cloneTimeoutS });
    if (!succeeded(r)) {
      await removeFailedClone(c.space, rel);
      const code = String(r["error"]);
      const reason = networkReason(r);
      if (code === "git_rule") return gitError(`git_rule_refused: ${reason}`);
      if (["blocked_remote", "scheme_not_relayed", "malformed_url"].includes(code))
        return gitError(
          `clone_url_blocked: ${reason}`,
          "Only http(s) URLs allowed (no ssh/file/git:, no embedded creds) and the host must not resolve to a loopback or link-local address (SSRF protection).",
        );
      const advice = cloneAdvice(r, reason, credentialed, !!a.depth);
      return gitError("clone_failed", `git clone failed: ${reason}. ${advice}`, {
        remote: url,
        credentialed,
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
    if (e instanceof AgentError) return gitError(e.code, agentEnAnglais(e.code, e.message));
    return gitError(`unexpected: ${strExc(e)}`);
  }
}
