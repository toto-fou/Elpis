// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/git/query.ts — `git_query`: read-only queries (status, log, diff, show, blame, branches, tags, remotes, conflicts, grep, files, find_text, read, repos). */

import type { Dict } from "@elpis/common";
import { warnThrottled, safeSlice } from "@elpis/common";
import { AgentError } from "../../files";
import { globMatch, ok, unquote } from "@elpis/mcp-tools";

import type { Espace } from "../espace";
import { PROFONDEUR, sizeOf } from "../fs/acces";
import { MAX_WALK } from "../fs/liste";
import { textLines } from "../fs/lines";
import { cleParcours, comparerCles } from "../fs/texte";
import {
  containerCwd,
  gitError,
  gitFailure,
  gitLines,
  MAX_FILE_READ,
  MAX_FILES,
  output,
  parseGitNumber,
  readCurrentBranch,
  repoFile,
  repoGit,
  runGitReadOnly,
  safePath,
  safeRef,
  safeRepo,
  STAT_SUMMARY,
  strExc,
  succeeded,
  USER_GIT_SUBDIR,
} from "./common";
import type { GitAccount } from "./common";
import { defaultBranch } from "../../git/branches";
import { ToolRefusal } from "../../tool-refusal";
import { redactedCause } from "../../redacted-cause";

export interface QueryArgs {
  repo: string;
  action: string;
  target: string;
  target2: string;
  pattern: string;
  max_count: number;
  ignore_case: boolean;
  start_line: number;
  max_lines: number;
}

/** Diff (`diff`, `show`) beyond which only the `--stat` and the start of the diff are rendered, in characters. */
export const DIFF_PREVIEW = 6000;
/** Diff read up to this size to give its exact size, in characters. */
const DIFF_READ = 1_000_000;
/** `--stat` rendered whole up to this size; beyond it, its first lines and its summary. */
const STAT_MAX = 6000;

/** `--stat` bounded: the first lines that fit in `STAT_MAX`, omitted files counted, summary line kept. */
function boundedStat(text: string): [string, boolean] {
  const lines = gitLines(text).filter((l) => l.trim());
  if (text.length <= STAT_MAX) return [lines.join("\n"), false];
  const summary = STAT_SUMMARY.test(lines[lines.length - 1] ?? "") ? (lines.pop() as string) : "";
  const kept: string[] = [];
  let size = summary.length;
  for (const l of lines) {
    size += l.length + 1;
    if (size > STAT_MAX) break;
    kept.push(l);
  }
  kept.push(`... ${lines.length - kept.length} more file(s)`);
  if (summary) kept.push(summary);
  return [kept.join("\n"), true];
}

/** Lines of a git output; the empty text after its last line end is not one. */
function lineCount(text: string): number {
  const lines = gitLines(text);
  return lines.length - (lines[lines.length - 1] === "" ? 1 : 0);
}

/** `diff` and `show` bounded: a small diff as is; beyond `DIFF_PREVIEW`, the whole `--stat`, the start cut at a line end, the total size and a `hint`. */
async function boundedDiff(c: GitAccount, rp: string, args: string[], statArgs: string[]): Promise<Dict> {
  const r = await runGitReadOnly(c, rp, args, { maxOut: DIFF_READ });
  if (!succeeded(r)) return r;
  const text = output(r);
  const whole = r["truncated"] !== true;
  if (whole && text.length <= DIFF_PREVIEW) return r;
  const st = await runGitReadOnly(c, rp, statArgs, { maxOut: DIFF_READ });
  const [stat, statCut] = boundedStat(succeeded(st) ? output(st) : "");
  const summary = STAT_SUMMARY.exec(stat.slice(stat.lastIndexOf("\n") + 1));
  const head = safeSlice(text, 0, DIFF_PREVIEW);
  const shown = head.includes("\n") ? head.slice(0, head.lastIndexOf("\n") + 1) : head;
  const total = whole ? text.length : null;
  const n = shown.length;
  const size = total === null ? `more than ${DIFF_READ} characters` : `${total} characters`;
  return ok({
    cmd: r["cmd"],
    cwd: r["cwd"],
    returncode: 0,
    truncated: true,
    total_chars: total,
    total_lines: whole ? lineCount(text) : null,
    shown_chars: n,
    files_changed: summary ? Number(summary[1]) : null,
    insertions: summary ? Number(summary[2] ?? 0) : null,
    deletions: summary ? Number(summary[3] ?? 0) : null,
    stat,
    stat_truncated: statCut,
    stdout:
      shown +
      (total === null
        ? `...[truncated: diff larger than ${DIFF_READ} characters]`
        : `...[truncated: ${total - n} of ${total} characters omitted]`),
    stderr: r["stderr"],
    hint: `Large diff (${size}): 'stat' lists the changed files and 'stdout' holds only the first ${n} characters, cut at a line end. To see more, narrow the range with target/target2 (one commit: target='<sha>~1', target2='<sha>'), or read a changed file with git_query(action='read', target='<path>', start_line=..., max_lines=...).`,
    duration_ms: r["duration_ms"],
  });
}

/** Query that exited with an error: an unknown ref is recognized, otherwise `<action>_failed`; a `grep` without result (code 1, nothing on stderr) stays a success. */
function queryFailure(act: string, r: Dict): Dict {
  if (act === "grep" && r["returncode"] === 1 && !String(r["stderr"] ?? "").trim()) return r;
  if (
    /unknown revision|bad revision|bad object|invalid object name|not a valid object name|needed a single revision/iu.test(
      String(r["stderr"] ?? ""),
    )
  )
    return gitFailure(
      r,
      "unknown_ref",
      "List the refs with git_query(action='branches'), git_query(action='tags') or git_query(action='log').",
    );
  return gitFailure(r, `${act}_failed`);
}

/** Bytes of a sandbox file read by the agent, bounded; an agent refusal becomes a `ToolRefusal` carrying its code. */
export async function bytesUnder(space: Espace, rel: string, maxBytes: number): Promise<Buffer> {
  try {
    const e = await space.stat(rel);
    if (e["kind"] === "missing") throw new ToolRefusal("not_found");
    if (e["kind"] === "dir") throw new ToolRefusal("is_dir");
    const size = sizeOf(e);
    if (size > maxBytes) throw new ToolRefusal(`too_large: ${size}B`);
    return (await space.lire(rel, { maxBytes })).data;
  } catch (x) {
    if (x instanceof AgentError) throw new ToolRefusal(x.code);
    throw x;
  }
}

/** Tolerant read (invalid bytes replaced, line ends brought back to `\n`). */
async function tolerantText(space: Espace, rel: string, maxBytes: number): Promise<string> {
  const t = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await bytesUnder(space, rel, maxBytes));
  return t.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
}

/** `git_query(action='repos')`: repos of the sandbox (depth ≤ 3), branch, base and cleanliness of each (partial entry if git fails), root as seen from the container. */
async function repos(c: GitAccount): Promise<Dict> {
  const found: Dict[] = [];
  for (const rel of await c.space.gitDepots({ depth: 3, limit: 50 })) {
    const entry: Dict = { path: rel };
    await (async () => {
      const br = await readCurrentBranch(c, rel);
      entry["current_branch"] = br || "?";
      entry["default_branch"] = await defaultBranch(repoGit(c, rel), "origin");
      const st = await runGitReadOnly(c, rel, ["status", "--porcelain=v1"], { timeout: 4, maxOut: 2000 });
      entry["is_clean"] = st["ok"] === true && !output(st).trim();
    })().catch((e: unknown) => warnThrottled("git: reading a repository summary", redactedCause(e)));
    if (rel.split("/").includes(USER_GIT_SUBDIR)) entry["legacy_layout"] = true;
    found.push(entry);
  }
  return ok({ repos: found, count: found.length, sandbox_root: containerCwd("") });
}

async function files(c: GitAccount, rp: string, pattern: string, maxCount: number): Promise<Dict> {
  const cap = Math.max(1, Math.min(maxCount, MAX_FILES));
  const pat = pattern || "**/*";
  const listing = await c.space.lister(rp, {
    depth: PROFONDEUR,
    maxEntries: MAX_WALK,
    hidden: true,
    exclude: [".git"],
  });
  const rels = listing.entries
    .filter((x) => x["kind"] === "file" || x["kind"] === "link")
    .map((x) => (rp ? String(x["path"]).slice(rp.length + 1) : String(x["path"])));
  const keys = new Map(rels.map((r) => [r, cleParcours(r, false)]));
  rels.sort((a, b) => comparerCles(keys.get(a) ?? [], keys.get(b) ?? []));
  const out: string[] = [];
  for (const rel of rels) {
    if (!globMatch(rel, pat)) continue;
    out.push(rel);
    if (out.length >= cap) break;
  }
  return ok({ items: out, count: out.length, glob: pat, truncated: out.length >= cap || listing.truncated });
}

async function findText(
  c: GitAccount,
  rp: string,
  a: QueryArgs,
  pattern: string,
  target: string,
): Promise<Dict> {
  if (!pattern) return gitError("pattern required", "pattern=<text to search>");
  const cap = Math.max(1, Math.min(a.max_count, 5000));
  const args = ["grep", "-n", "-I", `--max-count=${cap}`];
  if (a.ignore_case) args.push("-i");
  if (pattern.startsWith("re:")) args.push("-E", "--", pattern.slice(3));
  else args.push("-F", "--", pattern);
  const freePositions = new Set([args.length - 1]);
  if (target) args.push(":(glob)" + target);
  const r = await runGitReadOnly(c, rp, args, { timeout: 15, freePositions });
  if (r["ok"] !== true) return r;
  if (r["returncode"] !== 0 && (r["returncode"] !== 1 || String(r["stderr"] ?? "").trim()))
    return gitFailure(
      r,
      "find_text_failed",
      "Check the pattern: plain text by default, an extended regex (ERE) after 're:'.",
    );
  const hits: Dict[] = [];
  for (const line of gitLines(output(r))) {
    const i = line.indexOf(":");
    const j = i < 0 ? -1 : line.indexOf(":", i + 1);
    if (j < 0) continue;
    const n = parseGitNumber(line.slice(i + 1, j));
    if (n === null) continue;
    hits.push({ file: line.slice(0, i), line: n, text: safeSlice(line.slice(j + 1), 0, 260) });
    if (hits.length >= cap) break;
  }
  return ok({ hits, count: hits.length, truncated: hits.length >= cap, via: "git_grep" });
}

async function repoQuery(c: GitAccount, act: string, a: QueryArgs): Promise<Dict> {
  const rp = await safeRepo(c.space, a.repo);
  const [target, target2, pattern] = [unquote(a.target), unquote(a.target2), unquote(a.pattern)];
  switch (act) {
    case "status":
      return runGitReadOnly(c, rp, ["status", "--porcelain=v1", "-b"]);
    case "log": {
      const args = [
        "log",
        `--max-count=${Math.max(1, Math.min(a.max_count, 200))}`,
        "--oneline",
        "--decorate",
      ];
      // `--`: a reference is never read as the file of the same name.
      return runGitReadOnly(c, rp, [...args, ...(target ? [safeRef(target)] : []), "--"]);
    }
    case "diff": {
      const rev: string[] = [];
      if (target && target2) rev.push(`${safeRef(target)}..${safeRef(target2)}`);
      else if (target) rev.push(/^(?:--)?(?:staged|cached)$/iu.test(target) ? "--staged" : safeRef(target));
      return boundedDiff(
        c,
        rp,
        ["diff", "-U1", ...rev, "--"],
        ["diff", "--stat=200", "--stat-graph-width=20", ...rev, "--"],
      );
    }
    case "show": {
      if (!target) return gitError("target required", "target=<ref> (commit SHA, tag, HEAD~1, ...)");
      const ref = safeRef(target);
      return boundedDiff(
        c,
        rp,
        ["show", ref, "--"],
        ["show", "--stat=200", "--stat-graph-width=20", "--format=", ref, "--"],
      );
    }
    case "blame": {
      if (!target) return gitError("target required (filepath)", "target=path/to/file");
      safePath(target);
      const sl = Math.max(1, Math.trunc(a.start_line));
      const el = sl + Math.max(1, Math.min(Math.trunc(a.max_lines), 1000)) - 1;
      return runGitReadOnly(c, rp, ["blame", "-L", `${sl},${el}`, "--", target]);
    }
    case "branches":
      return runGitReadOnly(c, rp, ["branch", "-vv", ...(target === "all" ? ["-a"] : [])]);
    case "tags":
      return runGitReadOnly(c, rp, ["tag", "--list", "--sort=-creatordate"]);
    case "remotes":
      return runGitReadOnly(c, rp, ["remote", "-v"]);
    case "conflicts": {
      const r = await runGitReadOnly(c, rp, ["diff", "--name-only", "--diff-filter=U"]);
      if (!succeeded(r)) return gitFailure(r, "conflicts_failed");
      const list = gitLines(output(r)).filter((l) => l.trim());
      return ok({
        count: list.length,
        files: list,
        hint: list.length ? "Resolve via git_write or manual edit, then re-stage." : "",
      });
    }
    case "grep": {
      if (!pattern) return gitError("pattern required");
      const args = ["grep", "-n", `--max-count=${Math.max(1, Math.min(a.max_count, 2000))}`];
      if (a.ignore_case) args.push("-i");
      args.push("--", pattern);
      const freePositions = new Set([args.length - 1]);
      if (target) args.push(safePath(target));
      return runGitReadOnly(c, rp, args, { freePositions });
    }
    case "files":
      return files(c, rp, pattern, a.max_count);
    case "find_text":
      return findText(c, rp, a, pattern, target);
    case "read": {
      if (!target) return gitError("target=filepath required");
      const lines = textLines(await tolerantText(c.space, repoFile(rp, target), MAX_FILE_READ));
      const s = Math.max(a.start_line - 1, 0);
      const chunk = lines.slice(s, s + Math.max(1, Math.min(a.max_lines, 2000)));
      return ok({ path: target, start_line: s + 1, total_lines: lines.length, content: chunk.join("\n") });
    }
    default:
      return gitError(
        `unknown action: ${act}`,
        "Use: status|log|diff|show|blame|branches|tags|remotes|conflicts|grep|files|find_text|read",
      );
  }
}

/** `git_query`: a `ToolRefusal` → envelope of its message, any other failure → `unexpected: …`; a command that exited with an error is never a success. */
export async function gitQuery(c: GitAccount, a: QueryArgs): Promise<Dict> {
  try {
    const act = (a.action || "").trim().toLowerCase();
    if (act === "repos") return await repos(c);
    return queryFailure(act, await repoQuery(c, act, a));
  } catch (e) {
    if (e instanceof ToolRefusal) return gitError(e.message);
    return gitError(`unexpected: ${strExc(e)}`);
  }
}
