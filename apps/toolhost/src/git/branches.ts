// SPDX-License-Identifier: MIT
/** apps/toolhost/src/git/branches.ts — branch rules shared by the Git panel and the agent's tools: valid names, default branch of a repository. */

/** Runs `git <args>` in the repository: whether it succeeded, and what it printed. */
type RunGit = (args: readonly string[]) => Promise<{ readonly ok: boolean; readonly stdout: string }>;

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

/** Default branch of a repository: the remote's recorded HEAD, else a usual name among its branches, then the local ones; `null` when nothing tells. `ask` records the remote's HEAD (network) when it is not known yet. */
export async function defaultBranch(
  run: RunGit,
  remote: string,
  ask?: () => Promise<unknown>,
): Promise<string | null> {
  const scope = `refs/remotes/${remote}/`;
  const recorded = async (): Promise<string | null> => {
    const r = await run(["rev-parse", "-q", "--verify", "--symbolic-full-name", `${scope}HEAD`]);
    const ref = r.stdout.trim();
    return r.ok && ref.startsWith(scope) ? ref.slice(scope.length) : null;
  };
  let name = await recorded();
  if (name === null && ask) {
    await ask();
    name = await recorded();
  }
  if (name !== null) return name;
  const candidates = [scope, "refs/heads/"].flatMap((s) => USUAL_NAMES.map((n) => s + n));
  const found = new Set(
    (await run(["for-each-ref", "--format=%(refname)", ...candidates])).stdout.split("\n"),
  );
  const ref = candidates.find((c) => found.has(c));
  return ref?.slice(ref.startsWith(scope) ? scope.length : "refs/heads/".length) ?? null;
}
