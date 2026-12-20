// SPDX-License-Identifier: MIT
/** apps/toolhost/src/git/branches.ts — branch rules shared by the Git panel and the agent's tools: valid names, what the current branch follows, default branch of a repository. */
import { textLines } from "../mcp/fs/lines";

/** Runs `git <args>` in the repository: whether it succeeded, and what it printed. */
export type RunGit = (args: readonly string[]) => Promise<{ readonly ok: boolean; readonly stdout: string }>;

/** `git switch`, which by default overwrites the ignored files in its way. */
export const SWITCH = ["switch", "--no-overwrite-ignore"];

/** Default branches in use, when neither the remote nor its recorded HEAD tells. */
const USUAL_NAMES = ["main", "master", "develop", "trunk"];

/** Name git accepts for a branch (`git check-ref-format --branch`); `@` and `HEAD` are refused, they name the current commit. */
export function isBranchName(name: string): boolean {
  return (
    !["", "@", "HEAD"].includes(name) &&
    !/^[-/]|[\p{Cc} ~^:?*[\\]|\.\.|@\{|\/\/|[/.]$/u.test(name) &&
    name.split("/").every((part) => !part.startsWith(".") && !part.endsWith(".lock"))
  );
}

/** A field of each of these references that exists, by the full name of the reference. */
export async function refField(
  git: RunGit,
  field: string,
  refs: readonly string[],
): Promise<Map<string, string>> {
  const { stdout } = await git(["for-each-ref", `--format=%(refname)%00%(${field})`, ...refs]);
  return new Map(textLines(stdout).map((line) => line.split("\0") as [string, string]));
}

/** Name git reads as this branch, a local one first, then a remote one: a tag of the same name would otherwise be taken instead; as given when no branch has it, which git then says. */
export async function branchName(git: RunGit, branch: string): Promise<string> {
  const refs = [`refs/heads/${branch}`, `refs/remotes/${branch}`];
  const names = await refField(git, "refname:short", refs);
  return refs.map((ref) => names.get(ref)).find((name) => name !== undefined) ?? branch;
}

const TRACKING =
  "%(HEAD)%00%(refname:lstrip=2)%00%(upstream)%00%(upstream:track,nobracket)%00%(upstream:remotename)%00%(push:remotename)";

/** Current branch, what it follows and where it pushes, by git's own rules; `null` before the first commit, empty values where nothing is set (detached HEAD, no upstream, upstream deleted on the remote). */
export async function tracking(
  git: RunGit,
): Promise<{ branch: string; upstream: string; remote: string; pushRemote: string } | null> {
  // The branches at HEAD only: comparing every branch with its upstream is slow.
  const r = await git(["for-each-ref", "--points-at=HEAD", `--format=${TRACKING}`, "refs/heads"]);
  if (!r.ok) return null;
  const rows = textLines(r.stdout).map((line) => line.split("\0"));
  const [, branch = "", upstream = "", track = "", remote = "", pushRemote = ""] =
    rows.find(([head]) => head === "*") ?? [];
  return { branch, upstream: track === "gone" ? "" : upstream, remote, pushRemote };
}

/** Default branch of a repository: what the remote answers (`network`), which it can change at any time, else its recorded HEAD, else a usual name among its branches, then the local ones; `null` when nothing tells. */
export async function defaultBranch(git: RunGit, remote: string, network?: RunGit): Promise<string | null> {
  const scope = `refs/remotes/${remote}/`;
  const answer = network ? (await network(["ls-remote", "--symref", remote, "HEAD"])).stdout : "";
  const name = /^ref: refs\/heads\/(.+)\tHEAD$/mu.exec(answer)?.[1];
  if (name !== undefined) {
    // Recorded for the reads without network: known as soon as that branch is fetched.
    await git(["symbolic-ref", `${scope}HEAD`, scope + name]);
    return name;
  }
  const candidates = [scope, "refs/heads/"].flatMap((s) => USUAL_NAMES.map((n) => s + n));
  const found = await refField(git, "symref", [`${scope}HEAD`, ...candidates]);
  const head = found.get(`${scope}HEAD`);
  const ref = head?.startsWith(scope) ? head : candidates.find((c) => found.has(c));
  return ref?.slice(ref.startsWith(scope) ? scope.length : "refs/heads/".length) ?? null;
}

/** Where work on `base` starts: that branch as it is on origin, or the local one when it has commits origin does not; `null` when neither exists. */
export async function startPoint(git: RunGit, base: string): Promise<string | null> {
  const [local, remote] = [`refs/heads/${base}`, `refs/remotes/origin/${base}`];
  if ((await git(["merge-base", "--is-ancestor", local, remote])).ok) return remote;
  const found = await refField(git, "refname", [local, remote]);
  return [local, remote].find((ref) => found.has(ref)) ?? null;
}
