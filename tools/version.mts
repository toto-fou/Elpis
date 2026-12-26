#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/** tools/version.mts — the one version of the product: `npm run bump -- X.Y.Z` copies it everywhere and cuts the CHANGELOG, `--check` checks that everything agrees, `--align` aligns again without cutting. */
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const VERSION = /^\d+\.\d+\.\d+$/;
const NUMBER = String.raw`(\d+\.\d+\.\d+)`;
const LOCKS = ["package-lock.json", "services/browser/package-lock.json", "tools/demo/package-lock.json"];
/** Files outside npm that carry the version: one pattern each, capture = the version. */
const TEXT_FILES: readonly (readonly [string, RegExp])[] = [
  ["pyproject.toml", new RegExp(String.raw`^version = "${NUMBER}"$`, "m")],
];

const TYPES = ["added", "changed", "fixed", "removed", "security"] as const;

type Package = { version?: string } & Record<string, unknown>;
type Lock = { version?: string; packages: Record<string, Package> };

const read = (f: string): string => readFileSync(join(ROOT, f), "utf8");
const write = (f: string, s: string): void => writeFileSync(join(ROOT, f), s);

/** The package.json files that carry the version: the root and the two projects outside the workspaces; internal packages stay at 0.0.0. */
const PACKAGE_FILES = ["package.json", "services/browser/package.json", "tools/demo/package.json"];

const normalize = (s: string): string => s.replace(/\r\n/g, "\n");
type ChangeType = (typeof TYPES)[number];
const headingOf = (t: ChangeType): string => `### ${t[0]!.toUpperCase()}${t.slice(1)}`;

/** Offset of the line `### Type` in `text` (trailing blanks allowed), -1 when absent. */
function headingIndex(text: string, t: ChangeType): number {
  return new RegExp(`^${headingOf(t)}[ \\t]*$`, "m").exec(text)?.index ?? -1;
}

/** Puts each fragment under its `### Type` heading in the section body: in the existing heading, else in its place in the type order. */
export function assembleChangelog(body: string, fragments: Partial<Record<ChangeType, string[]>>): string {
  let text = body.trim() ? `\n${normalize(body).trim()}` : "";
  for (const [n, t] of TYPES.entries()) {
    const bullets = fragments[t];
    if (!bullets?.length) continue;
    const block = bullets.join("\n");
    const i = headingIndex(text, t);
    if (i < 0) {
      const later = TYPES.slice(n + 1)
        .map((u) => headingIndex(text, u))
        .filter((k) => k >= 0)
        .sort((x, y) => x - y)[0];
      if (later === undefined) text += `${text ? "\n\n" : "\n"}${headingOf(t)}\n\n${block}`;
      else text = `${text.slice(0, later)}${headingOf(t)}\n\n${block}\n\n${text.slice(later)}`;
      continue;
    }
    const end = text.indexOf("\n### ", i + 1);
    const cut = end < 0 ? text.length : end;
    text = `${text.slice(0, cut).trimEnd()}\n${block}${end < 0 ? "" : "\n"}${text.slice(cut)}`;
  }
  return text + "\n";
}

/** Problems with `<root>/changes`: only README.md and `<type>/<slug>.md` files starting with "- " and holding no heading line. */
export function fragmentProblems(root: string): string[] {
  const out: string[] = [];
  const dir = join(root, "changes");
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isFile() && e.name === "README.md") continue;
    if (!e.isDirectory() || !(TYPES as readonly string[]).includes(e.name)) {
      out.push(`changes/${e.name}: neither README.md nor a type folder (${TYPES.join(", ")})`);
      continue;
    }
    for (const f of readdirSync(join(dir, e.name), { withFileTypes: true })) {
      const where = `changes/${e.name}/${f.name}`;
      if (!f.isFile() || !/^[\w.-]+\.md$/.test(f.name)) out.push(`${where}: not a <slug>.md file`);
      else {
        const text = normalize(readFileSync(join(dir, e.name, f.name), "utf8")).trim();
        if (!text.startsWith("- ")) out.push(`${where}: must start with "- "`);
        else if (/^#/m.test(text)) out.push(`${where}: must not contain a heading line`);
      }
    }
  }
  return out;
}

/** Fragments `changes/<type>/*.md` in name order, line endings normalised; none when the folder is missing. */
export function availableFragments(root: string): {
  files: string[];
  byType: Partial<Record<ChangeType, string[]>>;
} {
  const files: string[] = [];
  const byType: Partial<Record<ChangeType, string[]>> = {};
  for (const t of TYPES) {
    const folder = join(root, "changes", t);
    if (!existsSync(folder)) continue;
    for (const f of readdirSync(folder)
      .filter((n) => n.endsWith(".md"))
      .sort()) {
      files.push(join(folder, f));
      (byType[t] ??= []).push(normalize(readFileSync(join(folder, f), "utf8")).trim());
    }
  }
  return { files, byType };
}

/** Workspace rules: every package is private at 0.0.0, every `@elpis/*` dependency is `"*"` and names a workspace, every lock entry for one is a link. */
export function internalProblems(root: string): string[] {
  const out: string[] = [];
  const dirs = ["packages", "apps"].flatMap((d) =>
    readdirSync(join(root, d), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => `${d}/${e.name}`),
  );
  const found = dirs
    .filter((d) => existsSync(join(root, d, "package.json")))
    .map(
      (d) =>
        [
          d,
          JSON.parse(readFileSync(join(root, d, "package.json"), "utf8")) as Record<string, unknown>,
        ] as const,
    );
  const names = new Set(found.map(([, p]) => p["name"]));
  for (const [d, p] of found) {
    if (p["private"] !== true) out.push(`${d}/package.json: not private`);
    if (p["version"] !== "0.0.0")
      out.push(`${d}/package.json: version ${String(p["version"])} instead of 0.0.0`);
    for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
      for (const [dep, spec] of Object.entries((p[field] ?? {}) as Record<string, string>)) {
        if (!dep.startsWith("@elpis/")) continue;
        if (spec !== "*") out.push(`${d}/package.json: ${dep} is "${spec}" instead of "*"`);
        if (!names.has(dep)) out.push(`${d}/package.json: ${dep} is not a workspace`);
      }
    }
  }
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")) as Lock;
  for (const [k, v] of Object.entries(lock.packages))
    if (k.startsWith("node_modules/@elpis/") && v["link"] !== true)
      out.push(`package-lock.json: ${k} is not a link`);
  return out;
}

/** `a` > `b` in semver X.Y.Z. */
function isNewer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x![i] !== y![i]) return x![i]! > y![i]!;
  return false;
}

/** Each place and the version it carries (`null`: pattern not found). */
function places(): [string, string | null][] {
  const out: [string, string | null][] = [];
  for (const f of PACKAGE_FILES) out.push([f, (JSON.parse(read(f)) as Package).version ?? null]);
  for (const f of LOCKS) {
    const v = JSON.parse(read(f)) as Lock;
    out.push([`${f} (root)`, v.version ?? null], [`${f} packages[""]`, v.packages[""]?.version ?? null]);
  }
  for (const [f, pattern] of TEXT_FILES) out.push([f, pattern.exec(read(f))?.[1] ?? null]);
  return out;
}

/** Writes `version` at every location: everything is computed and validated before the first file is written. */
function apply(version: string): void {
  const writes: [string, string][] = [];
  for (const f of PACKAGE_FILES) {
    const s = read(f);
    if (!/^(\s*"version": )"[^"]*"/m.test(s)) throw new Error(`${f}: version not found`);
    writes.push([f, s.replace(/^(\s*"version": )"[^"]*"/m, `$1"${version}"`)]);
  }
  for (const f of LOCKS) {
    const v = JSON.parse(read(f)) as Lock;
    if (v.version === undefined || v.packages[""]?.version === undefined)
      throw new Error(`${f}: version not found`);
    v.version = version;
    v.packages[""].version = version;
    writes.push([f, JSON.stringify(v, null, 2) + "\n"]);
  }
  for (const [f, pattern] of TEXT_FILES) {
    const s = read(f);
    const m = pattern.exec(s);
    if (!m) throw new Error(`${f}: version not found`);
    writes.push([f, s.slice(0, m.index) + m[0].replace(m[1]!, version) + s.slice(m.index + m[0].length)]);
  }
  for (const [f, text] of writes) write(f, text);
}

/** `--check`: everything equal to the root, and a CHANGELOG section for this version. */
function check(): number {
  const expected = (JSON.parse(read("package.json")) as Package).version ?? "";
  const gaps = places().filter(([, v]) => v !== expected);
  for (const [where, v] of gaps) console.error(`${where}: ${v ?? "missing"} instead of ${expected}`);
  const section = new RegExp(String.raw`^## ${expected.replaceAll(".", "\\.")} — `, "m").test(
    normalize(read("CHANGELOG.md")),
  );
  const problems = [...fragmentProblems(ROOT), ...internalProblems(ROOT)];
  for (const p of problems) console.error(p);
  if (!section) console.error(`CHANGELOG.md: no section "## ${expected} — "`);
  if (gaps.length || !section || problems.length) return 1;
  console.log(`version ${expected}: ${places().length} places agree`);
  return 0;
}

function run(args: string[]): number {
  if (args[0] === "--check") return check();
  const current = (JSON.parse(read("package.json")) as Package).version ?? "";
  if (args[0] === "--align") {
    apply(current);
    return check();
  }
  const target = args[0] ?? "";
  if (!VERSION.test(target)) {
    console.error("usage: npm run bump -- X.Y.Z [--date YYYY-MM-DD] [--stable] | --check | --align");
    return 2;
  }
  if (!isNewer(target, current)) {
    console.error(`${target} is not newer than ${current}`);
    return 2;
  }
  if (Number(target.split(".")[0]) >= 1 && Number(current.split(".")[0]) < 1 && !args.includes("--stable")) {
    console.error("1.0.0 and above: stable version, decided by the maintainer (add --stable)");
    return 2;
  }
  const i = args.indexOf("--date");
  const date = i >= 0 ? (args[i + 1] ?? "") : new Date().toISOString().slice(0, 10);
  const problems = fragmentProblems(ROOT);
  if (problems.length) {
    for (const p of problems) console.error(p);
    return 2;
  }
  const changelog = normalize(read("CHANGELOG.md"));
  const start = changelog.indexOf("\n## Unreleased\n");
  const following = changelog.indexOf("\n## ", start + 1);
  const end = following < 0 ? changelog.length : following;
  const body = start < 0 ? "" : changelog.slice(start + 15, end);
  const { files, byType } = availableFragments(ROOT);
  if (start < 0 || (!/^(### |- )/m.test(body) && !files.length)) {
    console.error('CHANGELOG.md: the "## Unreleased" section is empty and `changes/` has no fragment');
    return 2;
  }
  apply(target);
  const released = assembleChangelog(body, byType).replace(/^\s+/, "\n");
  write(
    "CHANGELOG.md",
    `${changelog.slice(0, start)}\n## Unreleased\n\n## ${target} — ${date}\n${released}${changelog.slice(end)}`,
  );
  for (const f of files) rmSync(f);
  return check();
}

// `import.meta.main` exists from Node 24.2 on: compare the file with the script otherwise.
if (import.meta.main ?? import.meta.filename === realpathSync(process.argv[1]!))
  process.exitCode = run(process.argv.slice(2));
