// SPDX-License-Identifier: MIT
/** apps/toolhost/src/git/repo.ts — a repository of the sandbox as the Git routes use it: finding it, running git in it through the container's agent, reading its refusals. */
import { estErreurAgent } from "@elpis/sandbox";
import { HttpError, safeSlice } from "@elpis/common";
import { RelayRefused } from "@elpis/sandbox/shared";
import { ErreurCheminBac, lexicalRel, resolveUsername } from "@elpis/security";

import { AgentError, agentHttp, run } from "../files";
import type { AgentClient, GitResult, StatEntry } from "../files";
import type { ContexteFichiers } from "../files/commun";
import { nulFields } from "./outputs";

/** Output kept from one git command (diff, show…) and time left to a clone; tests can change them. */
export const gitSettings = { maxOutput: 8 << 20, cloneTimeoutS: 300 };
/** Repository of a request: the agent of the account's sandbox and its path relative to /work (`""`: the root). */
export interface Repo {
  readonly uid: number;
  readonly agent: AgentClient;
  readonly rel: string;
  /** `.git` is a folder of the repository (a linked worktree only has a file). */
  readonly ownGitFolder: boolean;
}

/** Identity of the panel's actions: the account, author and committer, even in a repository without one (new, cloned) or with the assistant's. */
export function identity(uid: number): Record<string, string> {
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
export async function relayed<T>(op: () => Promise<T>): Promise<T> {
  try {
    return await op();
  } catch (e) {
    if (e instanceof RelayRefused) throw new HttpError(e.code === "blocked_remote" ? 403 : 400, e.message);
    if (estErreurAgent(e)) throw agentHttp(e, "Git");
    throw e;
  }
}

/** Received path relative to /work, without reading the disk (`~` is a name); outside the sandbox: 403. */
export async function relativePath(ctx: ContexteFichiers, uid: number, path: string): Promise<string> {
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
export async function openRepo(
  ctx: ContexteFichiers,
  uid: number,
  repo: string,
  passive = false,
): Promise<Repo> {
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
  return { uid, agent, rel, ownGitFolder: marker.kind === "dir" };
}

/** Commands that rewrite the working tree or run hooks: killed halfway, they would leave the repository in between. */
const LONG_COMMANDS: ReadonlySet<string> = new Set([
  ...["add", "checkout", "checkout-index", "cherry-pick", "commit", "merge"],
  ...["rebase", "reset", "restore", "revert", "stash", "switch"],
]);

/** Options of a background read: `status` and `diff` would lock the index to refresh it, and an action run meanwhile would fail. */
export const LOCK_FREE = ["--no-optional-locks", "-c", "diff.autoRefreshIndex=false"];

/** `git <args>` in the repository; timeout: 504. */
export async function git(
  d: Repo,
  args: readonly string[],
  o: { timeoutS?: number; passive?: boolean; env?: Readonly<Record<string, string>> } = {},
) {
  const r = await relayed(() =>
    run(d.agent, d.rel, o.passive ? [...LOCK_FREE, ...args] : args, {
      timeoutS: o.timeoutS ?? (LONG_COMMANDS.has(args[0] ?? "") ? 300 : 30),
      maxOut: gitSettings.maxOutput,
      env: { ...identity(d.uid), ...o.env },
      passive: o.passive ?? false,
    }),
  );
  if (r.timed_out) throw new HttpError(504, `git ${args[0] ?? ""}: timed out`);
  return r;
}

/** What a failed git says, 500 characters at most: its beginning, and its end where the cause often is. */
export function failureText(r: GitResult): string {
  const text = (r.stderr || r.stdout || "").trim();
  return text.length <= 500 ? text : `${safeSlice(text, 0, 248)}\n…\n${safeSlice(text, text.length - 248)}`;
}

interface Outcome {
  readonly passive?: boolean;
  /** Return codes that are not a failure (0 alone by default). */
  readonly codes?: readonly number[];
}

/** `git <args>` that must succeed; 400 with git's text otherwise. */
export async function gitOrFail(d: Repo, args: readonly string[], o: Outcome = {}): Promise<GitResult> {
  const r = await git(d, args, o);
  if (!(o.codes ?? [0]).includes(r.returncode)) throw new HttpError(400, failureText(r));
  return r;
}

/** `git <args> <items>` by batches, since the sandbox agent takes 4096 arguments at most; nothing without items. The fields of their `-z` outputs. */
export async function gitBatches(
  d: Repo,
  args: readonly string[],
  items: readonly string[],
  o: Outcome = {},
): Promise<string[]> {
  const fields: string[][] = [];
  for (let i = 0; i < items.length; i += 1000)
    fields.push(nulFields((await gitOrFail(d, [...args, ...items.slice(i, i + 1000)], o)).stdout));
  return fields.flat();
}

/** Files on disk that git does not track, ignored ones included, and that writing `paths` would replace. */
export async function inTheWay(d: Repo, paths: readonly string[]): Promise<string[]> {
  if (!paths.length) return [];
  const folders = new Set(
    paths.flatMap((p) => [...p.matchAll(/\//gu)].map((slash) => p.slice(0, slash.index))),
  );
  const places = [...paths, ...folders];
  const base = d.rel ? `${d.rel}/` : "";
  const entries = await relayed(() => d.agent.stat(places.map((p) => base + p)));
  const there = places.filter((p, i) => {
    const kind = entries[i]?.kind;
    return kind !== "missing" && (kind !== "dir" || !folders.has(p));
  });
  return gitOnPaths(d, ["ls-files", "--others", "-z"], there);
}

/** `git <args> -- <paths>`, each path taken as it is written, whatever characters it holds. */
export async function gitOnPaths(
  d: Repo,
  args: readonly string[],
  paths: readonly string[],
  o: Outcome = {},
): Promise<string[]> {
  const literal = paths.map((p) => `:(literal)${p}`);
  return gitBatches(d, [...args, "--"], literal, o);
}
