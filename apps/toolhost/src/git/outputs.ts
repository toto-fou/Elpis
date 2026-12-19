// SPDX-License-Identifier: MIT
/** apps/toolhost/src/git/outputs.ts — readers of what git prints in a user's repository (a repository's content is the user's data and can be hostile): one line at a time, a line that does not read is skipped with a trace and never fails the view. */
import { warnThrottled, integerFromText } from "@elpis/common";

/** Text of one line of output, a line that does not read is traced by `what` (never by its content). */
function skipped(what: string, reason: string): void {
  warnThrottled(`git: a line of ${what} was skipped`, new Error(reason));
}

/** Lines of an output: split on `\n`, `\r\n` and `\r`, without the empty piece after a final line break. */
export function outputLines(text: string): string[] {
  const lines = text.split(/\r\n|\r|\n/u);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** Fields of a `-z` output. */
export function nulFields(output: string): string[] {
  return output.split("\0").filter((f) => f !== "");
}

/** `text` cut at the first `max` occurrences of `separator`: at most `max + 1` fields, the last one holding the rest. */
function splitFields(text: string, separator: string, max: number): string[] {
  const fields: string[] = [];
  let rest = text;
  while (fields.length < max) {
    const at = rest.indexOf(separator);
    if (at < 0) break;
    fields.push(rest.slice(0, at));
    rest = rest.slice(at + separator.length);
  }
  fields.push(rest);
  return fields;
}

/** The words of a text, separated by white space. */
export function splitWords(text: string): string[] {
  return text.split(/\p{White_Space}+/u).filter((w) => w !== "");
}

/** `[ahead, behind]` of `git rev-list --left-right --count`; `[0, 0]` when git printed anything else. */
export function aheadBehind(output: string): [number, number] {
  const words = splitWords(output);
  if (words.length !== 2) return [0, 0];
  const ahead = integerFromText(words[0] ?? "");
  const behind = integerFromText(words[1] ?? "");
  if (ahead === undefined || behind === undefined) {
    skipped("the ahead and behind counts", "not integers");
    return [0, 0];
  }
  return [ahead, behind];
}

interface FileChange {
  readonly path: string;
  readonly add: number;
  readonly del: number;
}

/** A column of `--numstat`: `-` (a binary file) counts as 0. */
function changeCount(text: string): number | undefined {
  return text === "-" ? 0 : integerFromText(text);
}

/** The files of a `--numstat` output, in order; a line with fewer than three columns or an unreadable count is skipped. */
export function readNumstat(output: string): FileChange[] {
  const files: FileChange[] = [];
  for (const line of outputLines(output)) {
    const columns = line.split("\t");
    const [added, removed, path] = columns;
    if (columns.length < 3 || path === undefined) continue;
    const add = changeCount(added ?? "");
    const del = changeCount(removed ?? "");
    if (add === undefined || del === undefined) skipped("a numstat", "count is not an integer");
    else files.push({ path, add, del });
  }
  return files;
}

/** One line of `git status --porcelain=v1`: the two status columns and the path text after them. */
interface StatusLine {
  readonly index: string;
  readonly worktree: string;
  readonly path: string;
}

/** The lines of a porcelain status long enough to hold a path (columns, a space, one character); the others are skipped. */
export function readStatus(output: string): StatusLine[] {
  const lines: StatusLine[] = [];
  for (const line of outputLines(output)) {
    const chars = Array.from(line);
    const [index, worktree] = chars;
    if (chars.length >= 4 && index !== undefined && worktree !== undefined)
      lines.push({ index, worktree, path: chars.slice(3).join("") });
  }
  return lines;
}

/** State of a repository: branch (empty on a detached HEAD), branch it follows and the commits each has that the other does not (`null` without one, or once it is gone), changed files. */
interface RepoStatus {
  readonly branch: string;
  readonly upstream: string | null;
  readonly ahead: number | null;
  readonly behind: number | null;
  readonly files: readonly StatusLine[];
}

/** Fields before the path in an entry of the version 2 status: changed, renamed, in conflict, untracked. */
const FIELDS_BEFORE_PATH: Readonly<Record<string, number>> = { "1": 8, "2": 9, u: 10, "?": 1 };

/** Reads `git status --porcelain=v2 --branch -z`; an entry cut by the output limit is skipped. */
export function readRepoStatus(output: string): RepoStatus {
  const head = new Map<string, string>();
  const files: StatusLine[] = [];
  const entries = output.split("\0");
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i] ?? "";
    const kind = entry.slice(0, 1);
    if (kind === "#") {
      const [, key = "", value = ""] = splitFields(entry, " ", 2);
      head.set(key, value);
      continue;
    }
    const before = FIELDS_BEFORE_PATH[kind];
    if (before === undefined) continue;
    const fields = splitFields(entry, " ", before);
    const path = fields[before];
    const [index, worktree] = kind === "?" ? "??" : (fields[1] ?? "").replaceAll(".", " ");
    if (path === undefined || index === undefined || worktree === undefined) skipped("the status", "cut");
    else files.push({ index, worktree, path });
    // The previous name of a renamed file comes after it.
    if (kind === "2") i++;
  }
  const branch = head.get("branch.head") ?? "";
  const counts = /^\+(\d+) -(\d+)$/u.exec(head.get("branch.ab") ?? "");
  return {
    branch: branch === "(detached)" ? "" : branch,
    upstream: head.get("branch.upstream") ?? null,
    ahead: counts ? Number(counts[1]) : null,
    behind: counts ? Number(counts[2]) : null,
    files,
  };
}

/** Conflict statuses of the porcelain format (UU, AA, DD, AU, UA, DU, UD). */
export function inConflict(line: StatusLine): boolean {
  return (
    line.index === "U" ||
    line.worktree === "U" ||
    line.index + line.worktree === "AA" ||
    line.index + line.worktree === "DD"
  );
}

interface LogEntry {
  readonly hash: string;
  readonly short: string;
  readonly author: string;
  readonly email: string;
  readonly timestamp: number;
  readonly message: string;
}

/** The commits of `git log` with its fields (hash, short hash, author, email, date, subject) separated by NUL; a line with fewer fields or an unreadable date is skipped. */
export function readLog(output: string): LogEntry[] {
  const commits: LogEntry[] = [];
  for (const line of outputLines(output)) {
    const fields = splitFields(line, "\0", 5);
    const [hash, short, author, email, date, message] = fields;
    if (
      fields.length < 6 ||
      hash === undefined ||
      short === undefined ||
      author === undefined ||
      email === undefined ||
      message === undefined
    )
      continue;
    const timestamp = integerFromText(date ?? "");
    if (timestamp === undefined) skipped("the log", "date is not an integer");
    else commits.push({ hash, short, author, email, timestamp, message });
  }
  return commits;
}

/** Subject, author and date of one commit, separated by NUL: message, author and date; `null` when git printed anything else. */
export function readCommitInfo(
  output: string,
): { message: string; author: string; timestamp: number } | null {
  const [message, author, date] = splitFields(output, "\0", 2);
  if (message === undefined || author === undefined || date === undefined) return null;
  const timestamp = integerFromText(date);
  if (timestamp === undefined) {
    skipped("the commit information", "date is not an integer");
    return null;
  }
  return { message, author, timestamp };
}

/** The commits of `git log` with short hash, subject and author separated by NUL; a line with fewer fields is skipped. */
export function readShortLog(output: string): { short: string; message: string; author: string }[] {
  const commits: { short: string; message: string; author: string }[] = [];
  for (const line of outputLines(output)) {
    const [short, message, author] = splitFields(line, "\0", 2);
    if (short !== undefined && message !== undefined && author !== undefined)
      commits.push({ short, message, author });
  }
  return commits;
}

/** The files of `git diff-tree --name-status`: status, a tab, the path; a line without a tab is skipped. */
export function readNameStatus(output: string): { status: string; path: string }[] {
  const files: { status: string; path: string }[] = [];
  for (const line of outputLines(output)) {
    const [status, path] = splitFields(line, "\t", 1);
    if (status !== undefined && path !== undefined) files.push({ status, path });
  }
  return files;
}
