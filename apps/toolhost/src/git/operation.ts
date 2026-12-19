// SPDX-License-Identifier: MIT
/** apps/toolhost/src/git/operation.ts — the Git operation a repository is stopped in (merge, rebase, cherry-pick, revert, stash applied with conflicts): reading it, staging and resolving its files, continuing it, aborting it without touching other work. */
import { HttpError, safeSlice } from "@elpis/common";
import type { GitOperation } from "@elpis/contracts";

import type { ContexteFichiers } from "../files/commun";
import { nulFields, outputLines } from "./outputs";
import { git, gitBatches, gitOnPaths, gitOrFail, outputText, relativePath, relayed } from "./repo";
import type { Repo } from "./repo";

/** Files git keeps while an operation is stopped; a rebase comes first, it can hold the marker of another one (`git am` shares `rebase-apply`, and is not one). */
const MARKERS: readonly (readonly [string, GitOperation])[] = [
  ["rebase-merge", "rebase"],
  ["rebase-apply/rebasing", "rebase"],
  ["MERGE_HEAD", "merge"],
  ["CHERRY_PICK_HEAD", "cherry-pick"],
  ["REVERT_HEAD", "revert"],
];
const STASH = "stash@{0}";

/** Merge of the step an operation is stopped on: its base when git does not find it alone, HEAD, the side brought in. */
const STEPS: Readonly<Record<GitOperation, readonly string[]>> = {
  merge: ["HEAD", "MERGE_HEAD"],
  rebase: ["--merge-base=REBASE_HEAD^", "HEAD", "REBASE_HEAD"],
  "cherry-pick": ["--merge-base=CHERRY_PICK_HEAD^", "HEAD", "CHERRY_PICK_HEAD"],
  revert: ["--merge-base=REVERT_HEAD", "HEAD", "REVERT_HEAD^"],
  stash: [`--merge-base=${STASH}^1`, "HEAD", STASH],
};
const CHANGED = ["diff", "--name-only", "-z", "--no-renames", "--ignore-submodules"];

/** Files in conflict, with the versions git holds of each: `mode,object` by stage (1 base, 2 ours, 3 theirs). */
type Conflicts = ReadonlyMap<string, ReadonlyMap<string, string>>;

/** First names of a list, for a message. */
export const firstNames = (files: Iterable<string>): string => [...new Set(files)].slice(0, 5).join(", ");

/** Entries `mode object stage<TAB>path` of `ls-files -u` and `merge-tree`. */
function readConflicts(entries: readonly string[]): Conflicts {
  const files = new Map<string, Map<string, string>>();
  for (const entry of entries) {
    const tab = entry.indexOf("\t");
    const [mode, object, stage = ""] = entry.slice(0, tab).split(" ");
    const path = entry.slice(tab + 1);
    files.set(path, (files.get(path) ?? new Map<string, string>()).set(stage, `${mode},${object}`));
  }
  return files;
}

export async function conflictedFiles(d: Repo, passive = false): Promise<Conflicts> {
  return readConflicts(nulFields((await gitOrFail(d, ["ls-files", "-u", "-z"], { passive })).stdout));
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

/** What the stopped step gives by itself: its tree and its conflicts; `null` when git cannot redo it. */
async function stepResult(
  d: Repo,
  operation: GitOperation,
  passive = false,
): Promise<{ tree: string; conflicts: Conflicts } | null> {
  const args = ["merge-tree", "--write-tree", "-z", "--no-messages", ...STEPS[operation]];
  const r = await git(d, args, { passive });
  const [tree, ...entries] = nulFields(r.stdout);
  return (r.returncode === 0 || r.returncode === 1) && tree !== undefined
    ? { tree, conflicts: readConflicts(entries) }
    : null;
}

/** Operation the repository is stopped in; `conflicts` without a marker are a stash only when the last stash gives those very versions, else `null`. */
export async function currentOperation(
  ctx: ContexteFichiers,
  d: Repo,
  conflicts: Conflicts,
  passive = false,
): Promise<GitOperation | null> {
  const paths = await markerPaths(ctx, d, passive);
  const entries = await relayed(() => d.agent.stat(paths, { passive }));
  const marked = MARKERS.find((_, i) => ["file", "dir"].includes(entries[i]?.kind ?? ""));
  if (marked) return marked[1];
  if (!conflicts.size) return null;
  const stash = (await stepResult(d, "stash", passive))?.conflicts;
  const given = [...conflicts].every(([path, versions]) =>
    [...versions].every(([stage, version]) => stash?.get(path)?.get(stage) === version),
  );
  return given ? "stash" : null;
}

/** 400 while an operation is stopped or files are in conflict: the action would mix with them, and git accepts some of these mixes. */
export async function refuseDuringOperation(ctx: ContexteFichiers, d: Repo): Promise<void> {
  const conflicts = await conflictedFiles(d);
  const operation = await currentOperation(ctx, d, conflicts);
  if (operation !== null)
    throw new HttpError(400, `A ${operation} is in progress: finish it or abort it first`);
  if (conflicts.size) throw new HttpError(400, "Files are in conflict: resolve them first");
}

/** Files resolved with a side (stage 2 ours, 3 theirs): its version, mode included, or their removal when that side does not have them. */
async function takeSide(
  d: Repo,
  conflicts: Conflicts,
  paths: readonly string[],
  side: "2" | "3",
): Promise<void> {
  const version = (path: string): string | undefined => conflicts.get(path)?.get(side);
  const kept = paths.filter((p) => version(p) !== undefined);
  const removed = paths.filter((p) => version(p) === undefined);
  await gitOnPaths(d, ["rm", "-q"], removed);
  // The working tree first: a file it refuses stays in conflict.
  await gitBatches(d, ["checkout-index", "-f", `--stage=${side}`, "--"], kept);
  const entries = kept.flatMap((p) => ["--cacheinfo", `${version(p)},${p}`]);
  await gitBatches(d, ["update-index"], entries);
}

/** Runs the next step of an operation; the files in conflict it leaves, none when it is finished. */
async function nextStep(d: Repo, operation: GitOperation): Promise<string[]> {
  // A resolution that leaves nothing to commit: git wants that commit skipped; a rebase does it alone.
  const pick = operation === "cherry-pick" || operation === "revert";
  const empty = pick && (await git(d, ["diff", "--cached", "--quiet"])).returncode === 0;
  const step = [operation, empty ? "--skip" : "--continue"];
  const r = await git(d, operation === "merge" ? ["commit", "--no-edit"] : step);
  // Read after a success too: the changes a rebase had set aside can come back with conflicts.
  const left = [...(await conflictedFiles(d)).keys()];
  if (r.returncode !== 0 && !left.length) throw new HttpError(400, safeSlice(outputText(r), 0, 500));
  return left;
}

/** Continues the stopped operation; the files still in conflict, none when it is finished. */
export async function continueOperation(ctx: ContexteFichiers, d: Repo): Promise<string[]> {
  const conflicts = await conflictedFiles(d);
  const operation = await currentOperation(ctx, d, conflicts);
  if (operation === null) throw new HttpError(409, "No Git operation to continue");
  return conflicts.size ? [...conflicts.keys()] : nextStep(d, operation);
}

/** Resolves `files` (none: all of them) with the version of the current branch or the incoming one, then continues the operation once nothing is left in conflict. */
export async function resolveConflicts(
  ctx: ContexteFichiers,
  d: Repo,
  strategy: "current" | "incoming",
  files: readonly string[],
): Promise<{ resolved: number; left: string[] }> {
  const conflicts = await conflictedFiles(d);
  const operation = await currentOperation(ctx, d, conflicts);
  const wanted = files.length ? files : [...conflicts.keys()];
  const others = wanted.filter((f) => !conflicts.has(f));
  if (others.length || !wanted.length)
    throw new HttpError(409, `Not in conflict: ${firstNames(others) || "no file"}`);
  // A rebase replays the current branch on the other one: git's "ours" is then the incoming side.
  const side = (strategy === "current") === (operation !== "rebase") ? "2" : "3";
  await takeSide(d, conflicts, wanted, side);
  const left = [...(await conflictedFiles(d)).keys()];
  const paused = left.length > 0 || operation === null || operation === "stash";
  return { resolved: wanted.length, left: paused ? left : await nextStep(d, operation) };
}

/** Stages files, all of them without `paths`; 400 naming those in conflict that still hold the markers, which would be committed with them. */
export async function stage(d: Repo, paths: readonly string[]): Promise<void> {
  const conflicts = [...(await conflictedFiles(d)).keys()].filter((p) => !paths.length || paths.includes(p));
  const search = ["grep", "-l", "-z", "-I", "-E", "^(<<<<<<<|>>>>>>>) "];
  const marked = await gitOnPaths(d, search, conflicts, { codes: [0, 1] });
  if (marked.length) throw new HttpError(400, `Conflict markers left in: ${firstNames(marked)}`);
  if (paths.length) await gitOnPaths(d, ["add"], paths);
  else await gitOrFail(d, ["add", "-A"]);
}

/** Unstages files, all of them without `paths`; one the stopped step had in conflict goes back to it with its present text, else the commit would leave out what it brings. */
export async function unstage(ctx: ContexteFichiers, d: Repo, paths: readonly string[]): Promise<void> {
  if (!paths.length) {
    // Without paths, git also forgets the operation.
    await refuseDuringOperation(ctx, d);
    await gitOrFail(d, ["reset", "-q"]);
    return;
  }
  const operation = await currentOperation(ctx, d, await conflictedFiles(d));
  const step = operation === null || operation === "stash" ? null : await stepResult(d, operation);
  const resolved = paths.filter((p) => step?.conflicts.has(p));
  await gitBatches(d, ["update-index", "--unresolve", "--"], resolved);
  await gitOnPaths(
    d,
    ["reset", "-q"],
    paths.filter((p) => !resolved.includes(p)),
  );
}

/** Untracked files the stash brought back, unchanged since: the ones to remove when it is undone. */
async function untrackedFromStash(d: Repo): Promise<string[]> {
  const r = await git(d, ["ls-tree", "-r", "-z", `${STASH}^3`]);
  if (r.returncode !== 0) return [];
  const stored = nulFields(r.stdout).map((e) => {
    const tab = e.indexOf("\t");
    return { path: e.slice(tab + 1), hash: e.slice(0, tab).split(" ")[2] };
  });
  const base = d.rel ? `${d.rel}/` : "";
  const entries = await relayed(() => d.agent.stat(stored.map((f) => base + f.path)));
  const present = stored.filter((_, i) => entries[i]?.kind === "file");
  const hashes: string[] = [];
  for (let i = 0; i < present.length; i += 1000) {
    const some = present.slice(i, i + 1000).map((f) => f.path);
    hashes.push(...outputLines((await gitOrFail(d, ["hash-object", "--", ...some])).stdout));
  }
  return present.filter((f, i) => hashes[i] === f.hash).map((f) => f.path);
}

/** Undoes a stash applied with conflicts: only the files it touched go back, the stash is kept; 409 when one of them was changed since. */
async function abortStash(d: Repo): Promise<void> {
  const step = await stepResult(d, "stash");
  if (step === null) throw new HttpError(409, "The stash to undo was not found");
  const touched = nulFields((await gitOrFail(d, [...CHANGED, "HEAD", step.tree])).stdout);
  const applied = touched.filter((p) => !step.conflicts.has(p));
  const edited = [
    ...(await gitOnPaths(d, [...CHANGED, step.tree], applied)),
    // Deleted by the stash, and created again since.
    ...(await gitOnPaths(d, ["ls-files", "--others", "-z"], applied)),
  ];
  if (edited.length)
    throw new HttpError(
      409,
      `Changed outside the stash: ${firstNames(edited)}. Resolve the conflicts instead of aborting.`,
    );
  const untracked = await untrackedFromStash(d);
  const open = await conflictedFiles(d);
  const conflicts = [...step.conflicts.keys()];
  const resolved = conflicts.filter((p) => !open.has(p));
  await gitBatches(d, ["update-index", "--unresolve", "--"], resolved);
  await takeSide(d, step.conflicts, conflicts, "2");
  await gitOnPaths(d, ["restore", "--source=HEAD", "--staged", "--worktree"], applied);
  await gitOnPaths(d, ["clean", "-f", "-q", "-x"], untracked);
}

/** Unstages what was changed since the operation stopped, outside its conflicts: aborting keeps what is not staged; 409 naming the tracked files in a rebase, which keeps none. */
async function setOwnChangesAside(d: Repo, operation: GitOperation): Promise<void> {
  const step = await stepResult(d, operation);
  if (step === null)
    throw new HttpError(409, `This ${operation} is aborted in the terminal: git ${operation} --abort`);
  const since = async (...options: string[]): Promise<string[]> => {
    const r = await gitOrFail(d, [...CHANGED, ...options, step.tree]);
    return nulFields(r.stdout).filter((p) => !step.conflicts.has(p));
  };
  const own = new Set([...(await since("--cached")), ...(await since())]);
  if (operation === "rebase") {
    const added = await since("--cached", "--diff-filter=A");
    const lost = new Set(own);
    for (const path of added) lost.delete(path);
    if (lost.size)
      throw new HttpError(
        409,
        `Changed since the rebase stopped, and lost if it is aborted: ${firstNames(lost)}. Copy or discard these changes first.`,
      );
  }
  await gitOnPaths(d, ["reset", "-q"], [...own]);
}

/** Aborts the stopped operation, and nothing else; 409 when there is none, when the conflicts come from something else, or when work done since would be lost. */
export async function abortOperation(ctx: ContexteFichiers, d: Repo): Promise<void> {
  const operation = await currentOperation(ctx, d, await conflictedFiles(d));
  if (operation === null) throw new HttpError(409, "No Git operation to abort");
  if (operation === "stash") return abortStash(d);
  await setOwnChangesAside(d, operation);
  await gitOrFail(d, [operation, "--abort"]);
}

/** Files already staged that the last stash also touches: applying it would mix both without a way back. */
export async function stagedInStash(d: Repo): Promise<string[]> {
  const stash = await git(d, [...CHANGED, `${STASH}^1`, STASH]);
  if (stash.returncode !== 0) return [];
  const touched = new Set(nulFields(stash.stdout));
  return nulFields((await gitOrFail(d, [...CHANGED, "--cached"])).stdout).filter((p) => touched.has(p));
}
