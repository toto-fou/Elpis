// SPDX-License-Identifier: MIT
/** packages/common/src/paths.ts — the physical form of a path that may not exist yet, `~` and relative paths as a setting writes them, an entry probe that takes a link loop for nothing there, and the wildcard dialect of the sandbox agent's file filters. */
import { lstatSync, readlinkSync, statSync } from "node:fs";
import type { BigIntStats } from "node:fs";
import { homedir } from "node:os";

import { isErrno } from "./errors";

/** A path that cannot be resolved: it holds a NUL character or a lone surrogate. */
export class UnresolvablePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnresolvablePathError";
  }
}

/** A failure of the file system on an entry (ENOENT, ENOTDIR, ELOOP, EACCES…), not a misuse of the call. */
function isSystemError(e: unknown): boolean {
  return e instanceof Error && "code" in e && typeof e.code === "string" && !e.code.startsWith("ERR_");
}

/** Physical path of `p` (from the working folder when relative): links followed while they exist, `..` applied after the link before it, a missing tail or a link loop kept as written; NUL or a lone surrogate throws `UnresolvablePathError`. */
export function realpathLenient(p: string): string {
  if (p.includes("\0")) throw new UnresolvablePathError("path contains a NUL character");
  if (!p.isWellFormed()) throw new UnresolvablePathError("path contains a lone surrogate");
  const rest: (string | null)[] = p.split("/").reverse();
  let pending = rest.length;
  let current = p.startsWith("/") ? "/" : process.cwd();
  const seen = new Map<string, string | null>();
  while (pending > 0) {
    const name = rest.pop();
    if (name === null) {
      seen.set(String(rest.pop()), current);
      continue;
    }
    pending--;
    if (name === undefined || name === "" || name === ".") continue;
    if (name === "..") {
      current = current.slice(0, current.lastIndexOf("/")) || "/";
      continue;
    }
    const next = current === "/" ? `/${name}` : `${current}/${name}`;
    let target: string;
    try {
      if (!lstatSync(next).isSymbolicLink()) {
        current = next;
        continue;
      }
      if (seen.has(next)) {
        current = seen.get(next) ?? next;
        continue;
      }
      target = readlinkSync(next);
    } catch (e) {
      if (!isSystemError(e)) throw e;
      current = next;
      continue;
    }
    if (target.startsWith("/")) current = "/";
    seen.set(next, null);
    rest.push(next, null);
    const parts = target.split("/").reverse();
    rest.push(...parts);
    pending += parts.length;
  }
  return current;
}

/** `p` with its leading `~` or `~/` expanded; an unknown `~user` is kept as is. */
export function expandHome(p: string): string {
  if (p !== "~" && !p.startsWith("~/")) return p;
  return (process.env["HOME"] || homedir()) + p.slice(1);
}

/** `p` (`~` expanded) as written, under `root` when relative. */
export function underRoot(root: string, p: string): string {
  const q = expandHome(p);
  return q.startsWith("/") ? q : `${root}/${q}`;
}

/** Entry at `p` with links followed, `undefined` when there is none: no entry, a dead link or a link loop; any other failure (EACCES, NUL…) throws. */
export function statIfPresent(p: string): BigIntStats | undefined {
  try {
    return statSync(p, { bigint: true, throwIfNoEntry: false });
  } catch (e) {
    if (isErrno(e, "ELOOP")) return undefined;
    throw e;
  }
}

type Token = "star" | ((point: number) => boolean);

const ANY = (): boolean => true;
const NONE = (): boolean => false;

function pointOf(c: string | undefined): number {
  return c?.codePointAt(0) ?? -1;
}

/** A translated `[…]` class read as a regular expression reads it: leading `^`, `\` escapes, `a-b` ranges. */
function charClass(body: string): (point: number) => boolean {
  const src = Array.from(body);
  let p = 0;
  const negated = src[0] === "^";
  if (negated) p++;
  const readOne = (): number => {
    const c = src[p++];
    return c === "\\" ? pointOf(src[p++]) : pointOf(c);
  };
  const ranges: [number, number][] = [];
  while (p < src.length) {
    const lo = readOne();
    if (src[p] !== "-") {
      ranges.push([lo, lo]);
      continue;
    }
    p++;
    const hi = readOne();
    if (hi < lo) throw new Error("bad character range");
    ranges.push([lo, hi]);
  }
  return (point) => ranges.some(([a, b]) => point >= a && point <= b) !== negated;
}

function indexIn(pat: readonly string[], wanted: string, from: number, to: number): number {
  for (let k = Math.max(0, from); k < to; k++) if (pat[k] === wanted) return k;
  return -1;
}

/** Tokens of a pattern: `*` runs merged, `?`, classes (empty ranges dropped, `[!]` any character), literals. */
function translate(pattern: string): Token[] {
  const pat = Array.from(pattern);
  const n = pat.length;
  const res: Token[] = [];
  let i = 0;
  while (i < n) {
    const c = pat[i] ?? "";
    i++;
    if (c === "*") {
      if (res.at(-1) !== "star") res.push("star");
    } else if (c === "?") res.push(ANY);
    else if (c === "[") {
      let j = i;
      if (j < n && pat[j] === "!") j++;
      if (j < n && pat[j] === "]") j++;
      while (j < n && pat[j] !== "]") j++;
      if (j >= n) {
        res.push((point) => point === 0x5b);
        continue;
      }
      let stuff: string;
      if (!pat.slice(i, j).includes("-"))
        stuff = pat
          .slice(i, j)
          .join("")
          .replace(/[\\&~|]/gu, "\\$&");
      else {
        const chunks: string[][] = [];
        let k = pat[i] === "!" ? i + 2 : i + 1;
        for (;;) {
          k = indexIn(pat, "-", k, j);
          if (k < 0) break;
          chunks.push(pat.slice(i, k));
          i = k + 1;
          k = k + 3;
        }
        const chunk = pat.slice(i, j);
        if (chunk.length) chunks.push(chunk);
        else chunks.at(-1)?.push("-");
        for (let m = chunks.length - 1; m > 0; m--) {
          const left = chunks[m - 1] ?? [];
          const right = chunks[m] ?? [];
          if (pointOf(left.at(-1)) > pointOf(right[0])) {
            chunks[m - 1] = [...left.slice(0, -1), ...right.slice(1)];
            chunks.splice(m, 1);
          }
        }
        stuff = chunks.map((s) => s.join("").replace(/[\\&~|-]/gu, "\\$&")).join("-");
      }
      i = j + 1;
      if (!stuff) res.push(NONE);
      else if (stuff === "!") res.push(ANY);
      else {
        if (stuff.startsWith("!")) stuff = `^${stuff.slice(1)}`;
        else if (stuff.startsWith("^") || stuff.startsWith("[")) stuff = `\\${stuff}`;
        res.push(charClass(stuff));
      }
    } else {
      const expected = pointOf(c);
      res.push((point) => point === expected);
    }
  }
  return res;
}

const MAX_PATTERN = 1024;

/** Whole-name wildcard match as the sandbox agent's fnmatch reads it: `*` any run (`/` included), `?` one character, `[…]` and `[!…]` classes, no escape character; linear, no backtracking blow-up. */
export function matchesWildcard(name: string, pattern: string): boolean {
  if (pattern.length > MAX_PATTERN) throw new Error("wildcard pattern too long");
  const tokens = translate(pattern);
  const s = Array.from(name, (c) => pointOf(c));
  let i = 0;
  let p = 0;
  let starP = -1;
  let starS = 0;
  while (i < s.length) {
    const t = tokens[p];
    if (t !== undefined && t !== "star" && t(s[i] ?? -1)) {
      i++;
      p++;
    } else if (t === "star") {
      starP = p;
      starS = i;
      p++;
    } else if (starP >= 0) {
      p = starP + 1;
      starS++;
      i = starS;
    } else return false;
  }
  while (tokens[p] === "star") p++;
  return p === tokens.length;
}
