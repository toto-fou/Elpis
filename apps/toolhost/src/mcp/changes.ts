// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/changes.ts — files changed by a command (shell, script of a skill, git action): before and after readings by the agent, session history and `files_changed`. */
import { base64Strict, estDict, journalDe, unifiedDiff, warnThrottled, trimEndChars } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { safeSandboxName } from "@elpis/config";
import { AgentError, currentSession, MAX_FILE, recordWrite, shaOf, TOO_BIG, UNKNOWN } from "../files";
import type { HistoryContent } from "../files";
import { userIdFor } from "@elpis/security";

import { Space } from "./space";
import { typeAffiche } from "./fs/acces";
import { redactedCause } from "../redacted-cause";
import { bestEffortQuiet } from "../best-effort";

const SKIP_DIRS: ReadonlySet<string> = new Set([
  ".git", ".hg", ".svn", "node_modules", ".venv", "venv", "env", "__pycache__",
  ".mypy_cache", ".pytest_cache", ".ruff_cache", ".tox", ".cache", ".npm",
  ".yarn", ".gradle", ".m2", "target", "dist", "build", ".next", ".nuxt",
  ".tool-output", ".bg", ".trash", ".Trash",
]); // prettier-ignore
const MAX_ENTRIES = 20_000;
const SCAN_BUDGET_S = 1.5;
const MAX_RETURNED = 32 * 1024 * 1024;
const MAX_RECORDED = 200;
const MAX_REPORTED = 50;
/** A window that is never closed is forgotten after an hour (as a reading of the agent is). */
export const WINDOW_MAX_MS = 3_600_000;
/** `files_changed` of a window that another reading of the same account overlapped. */
export const CONCURRENT_NOTE =
  "Other commands of this account ran at the same time: files_changed may include their changes and miss some of this one's.";

/** Accounts whose id could not be resolved: their history is not kept, and the result says so (`files_changed_note`). */
const historyUnavailable = new Set<string>();
const HISTORY_NOTE = "The change history could not be recorded for these changes (account lookup failed).";

/** Tells that the id of this account could not be resolved. */
export function noteHistoryUnavailable(username: string): void {
  historyUnavailable.add(username);
}

/** Readings open per sandbox (this process): the only way to know that a before/after difference may come from another call. */
const openWindows = new Map<string, Map<WorkChanges, number>>();

/** State given by the agent → bytes, `null` (absent) or marker of the history (`UNKNOWN`, `TOO_BIG`). */
export function decodeContent(d: unknown): HistoryContent {
  if (d !== null && typeof d === "object" && typeof (d as Dict)["b64"] === "string") {
    return base64Strict((d as Dict)["b64"] as string) ?? UNKNOWN;
  }
  const state = d !== null && typeof d === "object" ? (d as Dict)["state"] : null;
  if (state === "absent") return null;
  return state === "too_big" ? TOO_BIG : UNKNOWN;
}

function isKnown(c: HistoryContent): c is Uint8Array {
  return c instanceof Uint8Array;
}

const DECODER = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Beyond it the diff (quadratic, synchronous) would freeze the tool host of every account: 74 ms at 7,000 lines, 300 ms at 29,000. */
const MAX_DIFF_LINES = 4000;

/** Lines added and removed, `null` outside UTF-8, beyond 4 MiB of text or 4,000 lines on one side. */
export function lineStats(before: Uint8Array, after: Uint8Array): [number, number] | null {
  let a: string;
  let b: string;
  try {
    a = DECODER.decode(before);
    b = DECODER.decode(after);
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    return null;
  }
  if (a.length + b.length > 4 * 1024 * 1024) return null;
  const la = splitLines(a);
  const lb = splitLines(b);
  return la.length > MAX_DIFF_LINES || lb.length > MAX_DIFF_LINES ? null : countDiff(la, lb);
}

/** Lines of a text ended by `\r\n`, `\r` or `\n`; no empty last line. */
function splitLines(text: string): string[] {
  const l = text.split(/\r\n|\r|\n/u);
  if (l.at(-1) === "") l.pop();
  return l;
}

/** `+X/-Y` of a diff without context: the `+++`/`---` headers (and the lines that look like them) do not count. */
export function countDiff(a: readonly string[], b: readonly string[]): [number, number] {
  let added = 0;
  let removed = 0;
  for (const line of unifiedDiff(a, b, { n: 0 })) {
    if (line.startsWith("+") && !line.startsWith("+++")) added++;
    else if (line.startsWith("-") && !line.startsWith("---")) removed++;
  }
  return [added, removed];
}

/** `files_changed` entry of a link or a special file: type, target, and what changed (`old_type`, `old_target`). */
function otherEntry(filePath: string, change: string, ent: Dict): Dict {
  const state = (key: string): Dict | null => {
    const v = ent[key];
    return estDict(v) && typeof v["kind"] === "string" ? v : null;
  };
  const before = change === "created" ? null : state("before");
  const after = change === "deleted" ? null : state("after");
  const seen = after ?? before;
  const e: Dict = { path: filePath, change, type: typeAffiche(seen?.["kind"] ?? ent["kind"]) };
  if (typeof seen?.["target"] === "string") e["target"] = seen["target"];
  if (after !== null && before !== null) {
    const typeBefore = typeAffiche(before["kind"]);
    if (typeBefore !== e["type"]) e["old_type"] = typeBefore;
    if (typeof before["target"] === "string" && before["target"] !== e["target"])
      e["old_target"] = before["target"];
  }
  return e;
}

/** `entrer()`, the command, `sortir()`, then `changes` and `total`. */
export class WorkChanges {
  readonly changes: Dict[] = [];
  total = 0;
  private space: Space | null = null;
  private ident: string | null = null;
  private readonly prefix: string;
  private overlapped = false;
  private readonly sandbox: string;
  readonly uid: number | null;
  readonly username: string;
  readonly source: string;

  constructor(uid: number | null, username: string, source = "shell", containerPrefix = "/work") {
    this.uid = uid;
    this.username = username;
    this.source = source;
    this.prefix = trimEndChars(containerPrefix, "/");
    this.sandbox = safeSandboxName(username);
  }

  /** True when another reading of the same account was open during this one. */
  get concurrent(): boolean {
    return this.overlapped;
  }

  /** Window opened BEFORE the first reading: it and those already open on the sandbox mark each other. */
  private openWindow(): void {
    const windows = openWindows.get(this.sandbox) ?? new Map<WorkChanges, number>();
    const now = Date.now();
    for (const [w, startedAt] of windows) {
      if (now - startedAt > WINDOW_MAX_MS) {
        windows.delete(w);
        continue;
      }
      w.overlapped = true;
      this.overlapped = true;
    }
    windows.set(this, now);
    openWindows.set(this.sandbox, windows);
  }

  private closeWindow(): void {
    const windows = openWindows.get(this.sandbox);
    windows?.delete(this);
    if (windows?.size === 0) openWindows.delete(this.sandbox);
  }

  /** Reading before the command; never an error (a failed reading: no `files_changed`). */
  async enter(): Promise<this> {
    this.openWindow();
    try {
      this.space = await Space.forUser(this.username);
      const r = await this.space.startReading([...SKIP_DIRS].sort(), {
        maxEntries: MAX_ENTRIES,
        deadlineS: SCAN_BUDGET_S,
        allKinds: true,
      });
      this.ident =
        Array.from(String(r["id"] || ""))
          .slice(0, 64)
          .join("") || null;
    } catch (e) {
      warnThrottled("changes: opening the change report", redactedCause(e));
      this.ident = null;
    }
    return this;
  }

  async leave(): Promise<void> {
    try {
      await this.collect();
    } catch (e) {
      // the command must not fail because the change report did
      warnThrottled("changes: closing the change report", redactedCause(e));
    } finally {
      this.closeWindow();
    }
  }

  private async collect(): Promise<void> {
    if (this.ident === null || this.space === null) return;
    let entries: Dict[];
    let summary: Dict;
    try {
      [entries, summary] = await this.space.endReading(this.ident, {
        maxFiles: MAX_RECORDED,
        maxBytes: MAX_RETURNED,
        maxFile: MAX_FILE,
      });
    } catch (e) {
      if (!(e instanceof AgentError)) throw e;
      journalDe("work_changes").info(
        `[work_changes] relevé ${this.source} non clos (${e.code}) : pas de files_changed`,
      );
      return;
    }
    this.total = Number(summary["total"] || 0);
    if (!entries.length) return;
    if (this.uid !== null) {
      const uid = this.uid;
      await bestEffortQuiet("changes: opening the history session", () => currentSession(uid));
    }
    for (const ent of entries) {
      const rel = String(ent["path"]);
      const kind = ent["change"];
      if (kind !== "created" && kind !== "modified" && kind !== "deleted") continue;
      if (typeof ent["kind"] === "string" && ent["kind"] !== "file") {
        if (this.changes.length < MAX_REPORTED)
          this.changes.push(otherEntry(`${this.prefix}/${rel}`, kind, ent));
        continue;
      }
      const before = kind === "created" ? null : decodeContent(ent["before"]);
      const after = kind === "deleted" ? null : decodeContent(ent["after"]);
      if (kind !== "deleted" && after === null) continue;
      if (this.uid !== null) await recordWrite(this.uid, rel, before, after, this.source);
      if (this.changes.length < MAX_REPORTED) {
        const e: Dict = {
          path: `${this.prefix}/${rel}`,
          change: kind,
          old_sha256: shaOf(before),
          new_sha256: shaOf(after),
        };
        if ((before === null || isKnown(before)) && isKnown(after)) {
          const st = lineStats(before ?? new Uint8Array(), after);
          if (st !== null) [e["lines_added"], e["lines_removed"]] = st;
        }
        this.changes.push(e);
      }
    }
  }

  /** Adds `files_changed` to a result (the total when it is cut; overlapped by another reading: the note and `files_changed_attribution: "uncertain"`). */
  attach<T>(result: T): T {
    if (result === null || typeof result !== "object" || Array.isArray(result)) return result;
    const r = result as Dict;
    if (this.changes.length) {
      r["files_changed"] = this.changes;
      if (this.total > this.changes.length) r["files_changed_total"] = this.total;
      const notes: string[] = [];
      if (this.overlapped) {
        notes.push(CONCURRENT_NOTE);
        r["files_changed_attribution"] = "uncertain";
      }
      if (historyUnavailable.has(this.username)) notes.push(HISTORY_NOTE);
      if (notes.length) r["files_changed_note"] = notes.join(" ");
    }
    return result;
  }
}

/** Id of the account (envelope, else database), `null` when unknown. */
export async function uidFor(username: string): Promise<number | null> {
  try {
    const id = (await userIdFor(username)) || null;
    historyUnavailable.delete(username);
    return id;
  } catch (e) {
    warnThrottled("changes: resolving the account id", redactedCause(e));
    noteHistoryUnavailable(username);
    return null;
  }
}

/** Readings around `fn` when `spec` gives `(uid, account)`, `files_changed` added to the result. */
export async function withChanges<T>(
  source: string,
  spec: (() => Promise<readonly [number | null, string] | null>) | null,
  fn: () => Promise<T>,
): Promise<T> {
  let target: readonly [number | null, string] | null;
  try {
    target = spec === null ? null : await spec();
  } catch (e) {
    warnThrottled("changes: resolving the report target", redactedCause(e));
    target = null;
  }
  if (target === null) return fn();
  const wc = await new WorkChanges(target[0], target[1], source).enter();
  let res: T;
  try {
    res = await fn();
  } finally {
    await wc.leave();
  }
  return wc.attach(res);
}
