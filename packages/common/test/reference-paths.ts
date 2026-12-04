// SPDX-License-Identifier: MIT
/** packages/common/test/reference-paths.ts — reference copies of the Python-shaped path and file helpers of chemins.ts and fichiers.ts, the baseline the differential tests compare native forms with. */
import { lstatSync, readFileSync, readlinkSync, statSync } from "node:fs";
import type { Stats } from "node:fs";

import { decoderUtf8, isErrno, messageErreurOs, UnresolvablePathError } from "../src";

function posixRoot(p: string): string {
  if (p.startsWith("//") && !p.startsWith("///")) return "//";
  return p.startsWith("/") ? "/" : "";
}

/** Copy of `pyPath`: repeated `/` and `.` removed, `..` kept, a leading exactly-two-slash root kept. */
export function referencePurePath(p: string): string {
  const body = p
    .split("/")
    .filter((part) => part !== "" && part !== ".")
    .join("/");
  return posixRoot(p) + body || ".";
}

/** Copy of `pyParent`: lexical parent of the pure path. */
export function referenceParent(p: string): string {
  const full = referencePurePath(p);
  const root = posixRoot(full);
  const body = full.slice(root.length);
  if (body === "" || body === ".") return full;
  const i = body.lastIndexOf("/");
  return i < 0 ? root || "." : root + body.slice(0, i);
}

/** Copy of `pyJoin`: an absolute second part replaces the first. */
export function referenceJoin(base: string, next: string): string {
  if (next.startsWith("/")) return referencePurePath(next);
  return referencePurePath(base.endsWith("/") ? base + next : `${base}/${next}`);
}

/** Copy of `normpathPy`: `..` resolved on the text, a leading exactly-two-slash root kept. */
export function referenceNormpath(p: string): string {
  if (!p) return ".";
  const initial = p.startsWith("/") ? (p.startsWith("//") && !p.startsWith("///") ? 2 : 1) : 0;
  const out: string[] = [];
  for (const c of p.split("/")) {
    if (c === "" || c === ".") continue;
    if (c !== ".." || (!initial && !out.length) || (out.length && out[out.length - 1] === "..")) out.push(c);
    else if (out.length) out.pop();
  }
  return "/".repeat(initial) + out.join("/") || ".";
}

function surrogateMessage(p: string): string {
  let position = 0;
  for (const c of p) {
    const code = c.codePointAt(0) ?? 0;
    if (code >= 0xd800 && code <= 0xdfff)
      return `'utf-8' codec can't encode character '\\u${code.toString(16)}' in position ${position}: surrogates not allowed`;
    position++;
  }
  return "surrogates not allowed";
}

/** Copy of `realpathPy`: links followed while they exist, `..` applied after resolution, a missing tail or a loop kept. */
export function referenceRealpath(p: string): string {
  if (p.includes("\0")) throw new UnresolvablePathError("lstat: embedded null character in path");
  if (!p.isWellFormed()) throw new UnresolvablePathError(surrogateMessage(p));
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
      if (!(e instanceof Error)) throw e;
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

type Token = "star" | ((point: number) => boolean);

const ANY = (): boolean => true;
const NONE = (): boolean => false;

function pointOf(c: string | undefined): number {
  return c?.codePointAt(0) ?? -1;
}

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

/** Copy of `fnmatchPy`: `*` matches any run of characters, `/` included; `?` one character; `[…]` and `[!…]` classes. */
export function referenceWildcard(name: string, pattern: string): boolean {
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

const IGNORED_ERRNOS = ["ENOENT", "ENOTDIR", "EBADF", "ELOOP"] as const;

function referenceStat(p: string): Stats | null {
  if (!p.isWellFormed() || p.includes("\0")) return null;
  try {
    return statSync(p);
  } catch (e) {
    if (IGNORED_ERRNOS.some((code) => isErrno(e, code))) return null;
    throw e;
  }
}

/** Copy of `existePy`. */
export function referenceExists(p: string): boolean {
  return referenceStat(p) !== null;
}

/** Copy of `estFichierPy`. */
export function referenceIsFile(p: string): boolean {
  return referenceStat(p)?.isFile() ?? false;
}

/** Copy of `estDossierPy`. */
export function referenceIsDirectory(p: string): boolean {
  return referenceStat(p)?.isDirectory() ?? false;
}

/** Copy of `lireTextePy`: strict UTF-8, `\r\n` and `\r` read as `\n`. */
export function referenceReadText(p: string): string {
  return decoderUtf8(readFileSync(p)).replace(/\r\n?/gu, "\n");
}

/** Copy of `stMtimePy`: seconds and nanoseconds added as doubles. */
export function referenceMtime(ns: bigint): number {
  let sec = ns / 1_000_000_000n;
  let nsec = ns % 1_000_000_000n;
  if (nsec < 0n) [sec, nsec] = [sec - 1n, nsec + 1_000_000_000n];
  return Number(sec) + Number(nsec) * 1e-9;
}

/** Copy of `messageErreurPy`: `[Errno N] Reason: 'path'` for a system error, the message otherwise. */
export function referenceErrorMessage(e: unknown, p: string): string {
  const code = typeof e === "object" && e !== null && "code" in e ? String(e.code ?? "") : "";
  const atFault = typeof e === "object" && e !== null && "path" in e ? e.path : undefined;
  if (code && !code.startsWith("ERR_")) return messageErreurOs(e, typeof atFault === "string" ? atFault : p);
  return e instanceof Error ? e.message : String(e);
}
