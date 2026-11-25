#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/** tools/codemod/move.mts — temporary: `git mv` a table of paths, then rewrite every specifier, package name, header path and path string that pointed at them; leftovers are reported. Usage: `node tools/codemod/move.mts [--root <dir>] <table.json>`. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";

/** One entry of a rename table; `rename` forces a package name change, otherwise it is inferred from packages/<name>. */
export interface Move {
  readonly from: string;
  readonly to: string;
  readonly rename?: readonly [string, string];
}
export interface Leftover {
  readonly file: string;
  readonly line: number;
  readonly text: string;
  readonly reason: string;
}
export interface MoveReport {
  readonly applied: readonly Move[];
  readonly skipped: readonly Move[];
  readonly touched: readonly string[];
  readonly specifiers: number;
  readonly packageNames: number;
  readonly headers: number;
  readonly pathStrings: number;
  readonly leftovers: readonly Leftover[];
}

const CODE = new Set([".ts", ".mts", ".cts", ".mjs", ".js", ".vue"]);
const TEXT = new Set([
  ...CODE,
  ".json",
  ".md",
  ".toml",
  ".sh",
  ".py",
  ".yml",
  ".yaml",
  ".css",
  ".html",
  ".txt",
  ".service",
  ".ini",
  ".cfg",
]);
const NO_PATH_REWRITE =
  /^(package-lock\.json|CHANGELOG\.md|changes\/|docs\/|tools\/codemod\/tables\/|\.git\/)/;
const CONFIG_LIKE =
  /^(eslint\.config\.mjs|vitest[^/]*\.mts|[^/]*\.toml|\.prettierignore|\.gitignore|elpis|install\.sh|make_release\.sh|package\.json|tsconfig[^/]*\.json|deploy\/.*|\.github\/.*|.*\/scripts\/[^/]+|.*\.sh)$/;
const EXTRA_SUFFIXES = [".ts", ".mts", ".vue", ".mjs", ".js", ".json"] as const;

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isUnder = (p: string, dir: string): boolean => p === dir || p.startsWith(`${dir}/`);

function validate(table: unknown): Move[] {
  if (!Array.isArray(table)) throw new Error("the table must be a JSON array of {from, to}");
  return table.map((raw: unknown, i) => {
    const e = raw as Partial<Move> | null;
    if (!e || typeof e.from !== "string" || typeof e.to !== "string")
      throw new Error(`table entry ${i}: {from, to} strings expected`);
    const clean = (p: string): string => posix.normalize(p).replace(/\/+$/, "");
    const from = clean(e.from);
    const to = clean(e.to);
    for (const p of [from, to])
      if (p.startsWith("/") || p.startsWith("..") || p === ".")
        throw new Error(`table entry ${i}: bad path ${p}`);
    if (from === to) throw new Error(`table entry ${i}: from equals to`);
    return { from, to, ...(e.rename ? { rename: e.rename } : {}) };
  });
}

function git(root: string, ...args: string[]): string {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
}

function listFiles(root: string): string[] {
  const out = git(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard");
  return out.split("\0").filter((p) => p && existsSync(join(root, p)) && !p.startsWith("node_modules/"));
}

/** Moves the entries not yet applied; an entry whose source is gone and target present counts as already done. */
function performMoves(root: string, moves: readonly Move[]): { applied: Move[]; skipped: Move[] } {
  const applied: Move[] = [];
  const skipped: Move[] = [];
  for (const m of moves) {
    const hasFrom = existsSync(join(root, m.from));
    const hasTo = existsSync(join(root, m.to));
    if (!hasFrom && hasTo) skipped.push(m);
    else if (hasFrom && !hasTo) {
      mkdirSync(dirname(join(root, m.to)), { recursive: true });
      git(root, "mv", m.from, m.to);
      applied.push(m);
    } else
      throw new Error(`cannot move ${m.from} -> ${m.to}: ${hasFrom ? "target exists" : "source missing"}`);
  }
  return { applied, skipped };
}

/** Old and new location of a path, for the entries applied by this run. */
function pathMaps(applied: readonly Move[]): { toNew: (p: string) => string; toOld: (p: string) => string } {
  const map = (p: string, a: "from" | "to", b: "from" | "to"): string => {
    const hit = applied.filter((m) => isUnder(p, m[a])).sort((x, y) => y[a].length - x[a].length)[0];
    return hit ? hit[b] + p.slice(hit[a].length) : p;
  };
  return { toNew: (p) => map(p, "from", "to"), toOld: (p) => map(p, "to", "from") };
}

interface Resolved {
  readonly oldTarget: string;
  readonly target: string;
  readonly kind: "exact" | "ext" | "index" | "js2ts";
  readonly suffix: string;
}

/** Resolves a relative specifier against the OLD location of the importing file, returns the target's current path. */
function resolveSpec(
  root: string,
  oldDir: string,
  spec: string,
  toNew: (p: string) => string,
  allowDir: boolean,
): Resolved | null {
  const base = posix.normalize(posix.join(oldDir, spec));
  if (base.startsWith("..")) return null;
  const isFile = (cur: string): boolean => existsSync(join(root, cur)) && statSync(join(root, cur)).isFile();
  const isEntry = (cur: string): boolean => existsSync(join(root, cur));
  const cands: [string, Resolved["kind"], string][] = [[base, "exact", ""]];
  for (const s of EXTRA_SUFFIXES) cands.push([base + s, "ext", s]);
  const js = /\.(m?)js$/.exec(base);
  if (js) cands.push([base.replace(/\.m?js$/, js[1] ? ".mts" : ".ts"), "js2ts", js[0]]);
  for (const s of EXTRA_SUFFIXES) cands.push([`${base}/index${s}`, "index", s]);
  for (const [old, kind, suffix] of cands) {
    const cur = toNew(old);
    if (kind === "exact" ? (allowDir ? isEntry(cur) : isFile(cur)) : isFile(cur))
      return { oldTarget: old, target: cur, kind, suffix };
  }
  return null;
}

function newSpecifier(from: string, r: Resolved): string | null {
  const rel = (p: string): string => {
    const x = posix.relative(from, p) || ".";
    return x.startsWith(".") ? x : `./${x}`;
  };
  switch (r.kind) {
    case "exact":
      return rel(r.target);
    case "ext":
      return r.target.endsWith(r.suffix) ? rel(r.target.slice(0, -r.suffix.length)) : null;
    case "index":
      return rel(dirname(r.target));
    case "js2ts":
      return rel(r.target.replace(/\.m?ts$/, r.suffix));
  }
}

const SPEC_RE =
  /((?:\bfrom|\bimport|\bimport\s*\(|\brequire\s*\(|\bvi\.\w+\s*\(|\bnew URL\()\s*)(["'])(\.{1,2}(?:\/[^"'\n]*)?)\2/g;
const GLOB_RE = /(import\.meta\.glob(?:Eager)?\s*(?:<[^>()]*>)?\s*\(\s*)(\[[^\]]*\]|["'`][^"'`\n]*["'`])/g;
const JSON_STR_RE = /"(\.{1,2}(?:\/[^"\n]*)?)"/g;

interface FileCtx {
  readonly root: string;
  readonly file: string;
  readonly oldFile: string;
  readonly toNew: (p: string) => string;
}

function rewriteTarget(ctx: FileCtx, spec: string, allowDir: boolean): string | null {
  const r = resolveSpec(ctx.root, dirname(ctx.oldFile), spec, ctx.toNew, allowDir);
  if (!r) return null;
  if (r.target === r.oldTarget && ctx.file === ctx.oldFile) return null;
  const next = newSpecifier(dirname(ctx.file), r);
  return next && next !== spec ? next : null;
}

function rewriteGlob(ctx: FileCtx, glob: string): string | null {
  const neg = glob.startsWith("!") ? "!" : "";
  const body = glob.slice(neg.length);
  const star = body.search(/[*?{[]/);
  const head = star < 0 ? body : body.slice(0, star);
  const dir = star < 0 ? body.replace(/\/$/, "") : head.slice(0, Math.max(head.lastIndexOf("/"), 0));
  if (!dir.startsWith(".")) return null;
  const next = rewriteTarget(ctx, dir, true);
  return next ? neg + next + body.slice(dir.length) : null;
}

function rewriteSpecifiers(text: string, ctx: FileCtx, json: boolean): { text: string; count: number } {
  let count = 0;
  const sub = (spec: string, glob: boolean): string | null => {
    const next = glob ? rewriteGlob(ctx, spec) : rewriteTarget(ctx, spec, json);
    if (next) count++;
    return next;
  };
  if (json) {
    const out = text.replace(JSON_STR_RE, (all, s: string) => {
      const next = sub(s, false);
      return next ? `"${next}"` : all;
    });
    return { text: out, count };
  }
  let out = text.replace(SPEC_RE, (all, pre: string, q: string, s: string) => {
    const next = sub(s, false);
    return next ? `${pre}${q}${next}${q}` : all;
  });
  out = out.replace(GLOB_RE, (_all, pre: string, arg: string) => {
    const next = arg.replace(/(["'`])(!?\.{1,2}[^"'`\n]*)\1/g, (lit, q: string, g: string) => {
      const n = sub(g, true);
      return n ? `${q}${n}${q}` : lit;
    });
    return `${pre}${next}`;
  });
  return { text: out, count };
}

function packageRenames(root: string, applied: readonly Move[]): [string, string][] {
  const out: [string, string][] = [];
  for (const m of applied) {
    if (m.rename) {
      out.push([...m.rename]);
      continue;
    }
    if (!/^packages\/[^/]+$/.test(m.from) || !existsSync(join(root, m.to, "package.json"))) continue;
    const name = (JSON.parse(readFileSync(join(root, m.to, "package.json"), "utf8")) as { name?: string })
      .name;
    const oldName = `@elpis/${posix.basename(m.from)}`;
    if (name === oldName && posix.basename(m.to) !== posix.basename(m.from))
      out.push([oldName, `@elpis/${posix.basename(m.to)}`]);
  }
  return out;
}

function replaceMany(
  text: string,
  pairs: readonly [string, string][],
  lead: string,
  tail: string,
): { text: string; count: number } {
  if (!pairs.length) return { text, count: 0 };
  const sorted = [...pairs].sort((a, b) => b[0].length - a[0].length);
  const lookup = new Map(sorted);
  const re = new RegExp(`${lead}(?:${sorted.map(([a]) => escapeRe(a)).join("|")})${tail}`, "g");
  let count = 0;
  const out = text.replace(re, (all) => {
    count++;
    return lookup.get(all) ?? all;
  });
  return { text: out, count };
}

function rewriteHeader(text: string, oldFile: string, file: string): { text: string; changed: boolean } {
  const lines = text.split("\n");
  const re = new RegExp(`^(\\s*(?:/\\*\\*|#|//|<!--)\\s*)${escapeRe(oldFile)}( — )`);
  for (let i = 0; i < Math.min(3, lines.length); i++) {
    if (re.test(lines[i]!)) {
      lines[i] = lines[i]!.replace(re, `$1${file}$2`);
      return { text: lines.join("\n"), changed: true };
    }
  }
  return { text, changed: false };
}

function leftoverScan(
  root: string,
  files: readonly string[],
  applied: readonly Move[],
  names: [string, string][],
): Leftover[] {
  const found: Leftover[] = [];
  const full = applied.map((m) => new RegExp(`(?<![\\w@./-])${escapeRe(m.from)}(?![\\w-])`));
  const segs = applied.map((m) => {
    const base = escapeRe(posix.basename(m.from));
    return new RegExp(`(?:/${base}(?![\\w-])|(?<![\\w@.-])${base}/)`);
  });
  const oldNames = names.map(([a]) => new RegExp(`(?<![\\w@/.-])${escapeRe(a)}(?![\\w-])`));
  for (const file of files) {
    if (file.startsWith("tools/codemod/") || file === "package-lock.json") continue;
    const ext = posix.extname(file);
    if (!TEXT.has(ext) && !CONFIG_LIKE.test(file)) continue;
    let text: string;
    try {
      text = readFileSync(join(root, file), "utf8");
    } catch (e) {
      throw new Error(`leftover scan cannot read ${file}`, { cause: e });
    }
    if (text.includes("\0")) continue;
    text.split("\n").forEach((line, i) => {
      const add = (reason: string): void => {
        found.push({ file, line: i + 1, text: line.trim().slice(0, 160), reason });
      };
      if (full.some((re) => re.test(line))) add("old path");
      else if (oldNames.some((re) => re.test(line))) add("old package name");
      else if (CONFIG_LIKE.test(file) && segs.some((re) => re.test(line)))
        add("old folder name as a path segment");
    });
  }
  return found;
}

/** Applies the table in `root` (a git repository) and returns what was touched and what a human must still check. */
export function applyMoves(root: string, tableInput: unknown): MoveReport {
  const moves = validate(tableInput);
  const { applied, skipped } = performMoves(root, moves);
  if (!applied.length)
    return {
      applied,
      skipped,
      touched: [],
      specifiers: 0,
      packageNames: 0,
      headers: 0,
      pathStrings: 0,
      leftovers: [],
    };
  const { toNew, toOld } = pathMaps(applied);
  const names = packageRenames(root, applied);
  const files = listFiles(root);
  const touched = new Set<string>();
  let specifiers = 0;
  let packageNames = 0;
  let headers = 0;
  let pathStrings = 0;
  for (const file of files) {
    const ext = posix.extname(file);
    if (!TEXT.has(ext) && !CONFIG_LIKE.test(file)) continue;
    const abs = join(root, file);
    const original = readFileSync(abs, "utf8");
    if (original.includes("\0")) continue;
    let text = original;
    const oldFile = toOld(file);
    const ctx: FileCtx = { root, file, oldFile, toNew };
    if (CODE.has(ext) || ext === ".json") {
      const r = rewriteSpecifiers(text, ctx, ext === ".json");
      text = r.text;
      specifiers += r.count;
    }
    if (!NO_PATH_REWRITE.test(file)) {
      const p = replaceMany(text, names, "(?<![\\w@/.-])", "(?![\\w-])");
      text = p.text;
      packageNames += p.count;
    }
    if (oldFile !== file) {
      const h = rewriteHeader(text, oldFile, file);
      text = h.text;
      if (h.changed) headers++;
    }
    if (!NO_PATH_REWRITE.test(file)) {
      const s = replaceMany(
        text,
        applied.map((m) => [m.from, m.to] as [string, string]),
        "(?<![\\w@./-])",
        "(?![\\w-])",
      );
      text = s.text;
      pathStrings += s.count;
    }
    if (text !== original) {
      writeFileSync(abs, text);
      touched.add(file);
    }
  }
  const leftovers = leftoverScan(root, listFiles(root), applied, names);
  return {
    applied,
    skipped,
    touched: [...touched].sort(),
    specifiers,
    packageNames,
    headers,
    pathStrings,
    leftovers,
  };
}

function main(args: string[]): number {
  try {
    const rootIdx = args.indexOf("--root");
    const root = rootIdx >= 0 ? args[rootIdx + 1]! : process.cwd();
    const tablePath = args.filter((a, i) => !a.startsWith("--") && i !== rootIdx + 1)[0];
    if (!tablePath) throw new Error("usage: move.mts [--root <dir>] <table.json>");
    const r = applyMoves(root, JSON.parse(readFileSync(tablePath, "utf8")) as unknown);
    console.log(`moved ${r.applied.length}, already applied ${r.skipped.length}`);
    console.log(
      `files touched ${r.touched.length}: specifiers ${r.specifiers}, package names ${r.packageNames}, headers ${r.headers}, path strings ${r.pathStrings}`,
    );
    console.log(`leftovers (${r.leftovers.length}), for a human:`);
    for (const l of r.leftovers) console.log(`  ${l.file}:${l.line}: [${l.reason}] ${l.text}`);
    if (r.packageNames) console.log("package-lock.json is not edited: run `npm install --package-lock-only`");
    return 0;
  } catch (e) {
    console.error(`move failed: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

// `import.meta.main` exists from Node 24.2 on: compare the file with the script otherwise.
if (import.meta.main ?? import.meta.filename === realpathSync(process.argv[1]!))
  process.exitCode = main(process.argv.slice(2));
