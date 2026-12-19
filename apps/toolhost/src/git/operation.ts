// SPDX-License-Identifier: MIT
/** apps/toolhost/src/git/operation.ts — the Git operation a repository is stopped in (merge, rebase, cherry-pick, revert, stash applied with conflicts): reading it, resolving its files, continuing it, aborting it without touching other work. */
import { HttpError, safeSlice } from "@elpis/common";
import type { GitOperation } from "@elpis/contracts";

import type { ContexteFichiers } from "../files/commun";
import { outputLines } from "./outputs";
import { git, gitOrFail, literal, outputText, relativePath, relayed } from "./repo";
import type { Repo } from "./repo";

/** Files git keeps while an operation is stopped; a rebase comes first, it can hold the marker of another one. */
const MARKERS: readonly (readonly [string, GitOperation])[] = [
  ["rebase-merge", "rebase"],
  ["rebase-apply", "rebase"],
  ["MERGE_HEAD", "merge"],
  ["CHERRY_PICK_HEAD", "cherry-pick"],
  ["REVERT_HEAD", "revert"],
];
const STASH = "stash@{0}";

/** Versions git holds of a file in conflict: ours (stage 2), theirs (stage 3). */
interface Versions {
  ours: boolean;
  theirs: boolean;
}

const names = (output: string): string[] => output.split("\0").filter((n) => n !== "");

/** Files in conflict and the versions git holds of each. */
export async function conflictedFiles(d: Repo, passive = false): Promise<Map<string, Versions>> {
  const r = await gitOrFail(d, ["ls-files", "-u", "-z"], { passive });
  const files = new Map<string, Versions>();
  for (const entry of names(r.stdout)) {
    const tab = entry.indexOf("\t");
    const stage = entry.slice(0, tab).split(" ")[2];
    const path = entry.slice(tab + 1);
    const versions = files.get(path) ?? { ours: false, theirs: false };
    if (stage === "2") versions.ours = true;
    if (stage === "3") versions.theirs = true;
    files.set(path, versions);
  }
  return files;
}

/** Paths of the markers relative to /work; a linked worktree keeps them where git says. */
async function markerPaths(ctx: ContexteFichiers, d: Repo, passive: boolean): Promise<string[]> {
  const base = d.rel ? `${d.rel}/` : "";
  if (d.ownGitFolder) return MARKERS.map(([name]) => `${base}.git/${name}`);
  const args = MARKERS.flatMap(([name]) => ["--git-path", name]);
  const r = await gitOrFail(d, ["rev-parse", ...args], { passive });
  return Promise.all(
    outputLines(r.stdout).map((p) => relativePath(ctx, d.uid, p.startsWith("/") ? p : base + p)),
  );
}

/** Result of the last stash applied on HEAD: the tree, and the files in conflict; `null` without a stash. */
async function stashResult(d: Repo, passive = false): Promise<{ tree: string; conflicts: string[] } | null> {
  const args = ["merge-tree", "--write-tree", "-z", "--name-only", "--no-messages"];
  const r = await git(d, [...args, `--merge-base=${STASH}^1`, "HEAD", STASH], { passive });
  const [tree, ...conflicts] = names(r.stdout);
  return (r.returncode === 0 || r.returncode === 1) && tree !== undefined ? { tree, conflicts } : null;
}

/** Operation the repository is stopped in; conflicts without a marker are a stash only when the last stash gives them, else `null`. */
export async function currentOperation(
  ctx: ContexteFichiers,
  d: Repo,
  o: { passive?: boolean; conflicts?: boolean } = {},
): Promise<GitOperation | null> {
  const passive = o.passive ?? false;
  const paths = await markerPaths(ctx, d, passive);
  const entries = await relayed(() => d.agent.stat(paths, { passive }));
  const marked = MARKERS.find((_, i) => ["file", "dir"].includes(entries[i]?.kind ?? ""));
  if (marked) return marked[1];
  if (o.conflicts === false) return null;
  const conflicted = [...(await conflictedFiles(d, passive)).keys()];
  if (!conflicted.length) return null;
  const stash = await stashResult(d, passive);
  return stash && conflicted.every((p) => stash.conflicts.includes(p)) ? "stash" : null;
}

/** 400 while an operation is stopped, as git answers its own commands: the action would mix with it. */
export async function refuseDuringOperation(ctx: ContexteFichiers, d: Repo): Promise<void> {
  const operation = await currentOperation(ctx, d);
  if (operation !== null)
    throw new HttpError(400, `A ${operation} is in progress: continue it or abort it first`);
}

/** One file resolved with a side: its version, or its removal when that side does not have the file. */
async function takeSide(d: Repo, path: string, versions: Versions, side: keyof Versions): Promise<void> {
  if (!versions[side]) {
    await gitOrFail(d, ["rm", "-q", "--", literal(path)]);
    return;
  }
  await gitOrFail(d, ["checkout", `--${side}`, "--", literal(path)]);
  await gitOrFail(d, ["add", "--", literal(path)]);
}

/** Runs the next step of an operation; the files in conflict it stops on, none when it is finished. */
async function nextStep(d: Repo, operation: GitOperation): Promise<string[]> {
  const r = await git(d, operation === "merge" ? ["commit", "--no-edit"] : [operation, "--continue"]);
  if (r.returncode === 0) return [];
  const conflicted = [...(await conflictedFiles(d)).keys()];
  if (conflicted.length) return conflicted;
  // A resolution that leaves nothing to commit: git asks to skip it, except in a rebase, which does it alone.
  const empty = operation === "cherry-pick" || operation === "revert";
  if (empty && (await git(d, ["diff", "--cached", "--quiet"])).returncode === 0) {
    await gitOrFail(d, [operation, "--skip"]);
    return [];
  }
  throw new HttpError(400, safeSlice(outputText(r), 0, 500));
}

/** Continues the stopped operation; the files still in conflict, none when it is finished. */
export async function continueOperation(ctx: ContexteFichiers, d: Repo): Promise<string[]> {
  const operation = await currentOperation(ctx, d);
  if (operation === null) throw new HttpError(409, "No Git operation to continue");
  return operation === "stash" ? [...(await conflictedFiles(d)).keys()] : nextStep(d, operation);
}

/** Resolves `files` (none: all of them) with the version of the current branch or the incoming one, then continues the operation once nothing is left in conflict. */
export async function resolveConflicts(
  ctx: ContexteFichiers,
  d: Repo,
  strategy: "current" | "incoming",
  files: readonly string[],
): Promise<{ resolved: number; left: string[] }> {
  const operation = await currentOperation(ctx, d);
  const conflicted = await conflictedFiles(d);
  const wanted = files.length ? files : [...conflicted.keys()];
  const others = wanted.filter((f) => !conflicted.has(f));
  if (others.length || !wanted.length)
    throw new HttpError(409, `Not in conflict: ${others.slice(0, 5).join(", ") || "no file"}`);
  // A rebase replays the current branch on the other one: git's "ours" is then the incoming side.
  const side = (strategy === "current") === (operation !== "rebase") ? "ours" : "theirs";
  for (const [path, versions] of conflicted)
    if (wanted.includes(path)) await takeSide(d, path, versions, side);
  const left = [...(await conflictedFiles(d)).keys()];
  const finished = left.length > 0 || operation === null || operation === "stash";
  return { resolved: wanted.length, left: finished ? left : await nextStep(d, operation) };
}

/** Untracked files the stash brought back, unchanged since: the ones to remove when it is undone. */
async function untrackedFromStash(d: Repo): Promise<string[]> {
  const r = await git(d, ["ls-tree", "-r", "-z", `${STASH}^3`]);
  if (r.returncode !== 0) return [];
  const stored = names(r.stdout).map((e) => {
    const tab = e.indexOf("\t");
    return { path: e.slice(tab + 1), hash: e.slice(0, tab).split(" ")[2] };
  });
  const base = d.rel ? `${d.rel}/` : "";
  const entries = await relayed(() => d.agent.stat(stored.map((f) => base + f.path)));
  const present = stored.filter((_, i) => entries[i]?.kind === "file");
  if (!present.length) return [];
  const hashes = outputLines(
    (await gitOrFail(d, ["hash-object", "--", ...present.map((f) => f.path)])).stdout,
  );
  return present.filter((f, i) => hashes[i] === f.hash).map((f) => f.path);
}

/** Undoes a stash applied with conflicts: only the files it touched go back, the stash is kept; 409 when one of them was changed since. */
async function abortStash(d: Repo): Promise<void> {
  const stash = await stashResult(d);
  if (stash === null) throw new HttpError(409, "The stash to undo was not found");
  const changed = ["diff", "--name-only", "-z", "--no-renames"];
  const touched = names((await gitOrFail(d, [...changed, "HEAD", stash.tree])).stdout);
  const applied = touched.filter((p) => !stash.conflicts.includes(p)).map(literal);
  const edited = applied.length
    ? names((await gitOrFail(d, [...changed, stash.tree, "--", ...applied])).stdout)
    : [];
  if (edited.length)
    throw new HttpError(
      409,
      `Changed outside the stash: ${edited.slice(0, 5).join(", ")}. Resolve the conflicts instead of aborting.`,
    );
  const untracked = await untrackedFromStash(d);
  const conflicted = await conflictedFiles(d);
  for (const [path, versions] of conflicted) await takeSide(d, path, versions, "ours");
  const restored = touched.filter((p) => !conflicted.has(p)).map(literal);
  if (restored.length)
    await gitOrFail(d, ["restore", "--source=HEAD", "--staged", "--worktree", "--", ...restored]);
  if (untracked.length) await gitOrFail(d, ["clean", "-f", "-q", "-x", "--", ...untracked.map(literal)]);
}

/** Aborts the stopped operation; 409 when there is none, or when the conflicts come from something else. */
export async function abortOperation(ctx: ContexteFichiers, d: Repo): Promise<void> {
  const operation = await currentOperation(ctx, d);
  if (operation === null) throw new HttpError(409, "No Git operation to abort");
  if (operation === "stash") await abortStash(d);
  else await gitOrFail(d, [operation, "--abort"]);
}

/** Files already staged that the last stash also touches: applying it would mix both without a way back. */
export async function stagedInStash(d: Repo): Promise<string[]> {
  const list = ["diff", "--name-only", "-z", "--no-renames"];
  const stash = await git(d, [...list, `${STASH}^1`, STASH]);
  if (stash.returncode !== 0) return [];
  const touched = new Set(names(stash.stdout));
  return names((await gitOrFail(d, [...list, "--cached"])).stdout).filter((p) => touched.has(p));
}
