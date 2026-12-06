#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/** tools/codemod/rename.mts — the owner's renaming tool: rename declared identifiers through the TypeScript language service (`findRenameLocations`) and, in .vue files, as whole words in script blocks and template expressions. Usage: `node tools/codemod/rename.mts [--root <dir>] [--project <tsconfig>] <table.json>`. */
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import type * as TS from "typescript";
import { execFileSync } from "node:child_process";

/** One rename: the declaration is looked up by `name` in `file` (give `line`, 1-based, when the file declares it twice). */
export interface Rename {
  readonly file: string;
  readonly name: string;
  readonly to: string;
  readonly line?: number;
}
export interface RenameReport {
  readonly done: {
    rename: Rename;
    locations: number;
    files: Record<string, number>;
    vue: Record<string, number>;
  }[];
  readonly skipped: Rename[];
  readonly refused: { rename: Rename; reason: string }[];
  readonly manual: string[];
  readonly notes: string[];
  readonly strings: string[];
}

const IDENT = /^[A-Za-z_$][\w$]*$/;

function loadTypeScript(): typeof TS {
  return createRequire(import.meta.url)("typescript") as typeof TS;
}

function validate(table: unknown): Rename[] {
  if (!Array.isArray(table)) throw new Error("the table must be a JSON array of {file, name, to}");
  return table.map((raw: unknown, i) => {
    const e = raw as Partial<Rename> | null;
    if (!e || typeof e.file !== "string" || typeof e.name !== "string" || typeof e.to !== "string")
      throw new Error(`table entry ${i}: {file, name, to} strings expected`);
    if (!IDENT.test(e.name) || !IDENT.test(e.to)) throw new Error(`table entry ${i}: not identifiers`);
    return { file: e.file, name: e.name, to: e.to, ...(e.line ? { line: e.line } : {}) };
  });
}

function listVue(root: string): string[] {
  const out = execFileSync(
    "git",
    ["-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "*.vue"],
    {
      encoding: "utf8",
    },
  );
  return out.split("\0").filter((p) => p && existsSync(join(root, p)));
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const wordRe = (name: string): RegExp => new RegExp(`(?<![\\w$.])${escapeRe(name)}(?![\\w$])`, "g");

/** The innermost unclosed bracket before `offset` ("${" for a template placeholder), or "" at top level. */
function enclosing(code: string, offset: number): string {
  let depth = 0;
  for (let i = offset - 1; i >= 0; i--) {
    const c = code[i]!;
    if (c === ")" || c === "]" || c === "}") depth++;
    else if (c === "(" || c === "[" || c === "{") {
      if (depth === 0) return c === "{" && code[i - 1] === "$" ? "${" : c;
      depth--;
    }
  }
  return "";
}

interface WordResult {
  readonly code: string;
  readonly count: number;
  readonly blocked: string[];
  readonly members: number;
}

/** Whole-word replacement in one script or expression text; an object key or a shorthand use is blocked, never guessed. */
function replaceWord(code: string, name: string, to: string): WordResult {
  let count = 0;
  const blocked: string[] = [];
  const out = code.replace(wordRe(name), (all, offset: number) => {
    const before = code.slice(0, offset).trimEnd().slice(-1);
    const after = code.slice(offset + all.length).trimStart();
    const inObject = enclosing(code, offset) === "{";
    const key = inObject && before !== "?" && /^\??:/.test(after);
    const shorthand = inObject && (before === "{" || before === ",") && /^[,}]/.test(after);
    if (key || shorthand) {
      blocked.push(key ? `key ${name}:` : `shorthand or destructuring { ${name} }`);
      return all;
    }
    count++;
    return to;
  });
  const members = (code.match(new RegExp(`\\.${escapeRe(name)}(?![\\w$])`, "g")) ?? []).length;
  return { code: out, count, blocked, members };
}

const IMPORT_LIST = /(\bimport\s+(?:type\s+)?(?:[\w$]+\s*,\s*)?\{)([^}]*)(\}\s*from\s*["'])([^"']+)(["'])/g;

/** Renames in the script blocks and the template expressions of one .vue source; nothing is written when any use is blocked. */
export function renameInVue(
  source: string,
  name: string,
  to: string,
): { text: string; count: number; blocked: string[]; members: number } {
  let count = 0;
  let members = 0;
  const blocked: string[] = [];
  const apply = (code: string): string => {
    const r = replaceWord(code, name, to);
    count += r.count;
    members += r.members;
    blocked.push(...r.blocked);
    return r.code;
  };
  const aliasSafe = new RegExp(`(?<![\\w$.])(?<!\\bas\\s+)${escapeRe(name)}(?![\\w$])`, "g");
  const applyScript = (body: string): string =>
    body
      .split(IMPORT_LIST)
      .map((part, i) => {
        const slot = i % 6;
        if (slot === 0) return apply(part);
        if (slot !== 2) return part;
        return part.replace(aliasSafe, () => {
          count++;
          return to;
        });
      })
      .join("");
  let text = source.replace(
    /(<script\b[^>]*>)([\s\S]*?)(<\/script\b[^>]*>)/gi,
    (_a, o: string, body: string, c: string) => `${o}${applyScript(body)}${c}`,
  );
  text = text.replace(
    /(<template\b[^>]*>)([\s\S]*)(<\/template>)/,
    (_a, o: string, body: string, c: string) => {
      const mustaches = body.replace(/\{\{([\s\S]*?)\}\}/g, (_m, e: string) => `{{${apply(e)}}}`);
      const attrs = mustaches.replace(
        /(\s(?::|@|v-)[\w:.[\]-]*=")([^"]*)(")/g,
        (_m, p: string, e: string, q: string) => {
          if (/^\s(?:v-slot|#)/.test(p) && wordRe(name).test(e)) {
            blocked.push(`slot scope ${p.trim()}`);
            return `${p}${e}${q}`;
          }
          return `${p}${apply(e)}${q}`;
        },
      );
      const slots = attrs.replace(/(\s#[\w:.[\]-]*=")([^"]*)(")/g, (all, _p: string, e: string) => {
        if (wordRe(name).test(e)) blocked.push("slot scope destructuring");
        return all;
      });
      return `${o}${slots}${c}`;
    },
  );
  return blocked.length ? { text: source, count: 0, blocked, members } : { text, count, blocked, members };
}

/** True when the script imports `name` by that very name from a module that is one of `modules` (the declaring file or a re-export). */
function vueImports(
  ts: typeof TS,
  options: TS.CompilerOptions,
  vueFile: string,
  source: string,
  name: string,
  modules: ReadonlySet<string>,
): boolean {
  const real = (f: string): string => ts.sys.realpath?.(f) ?? f;
  for (const m of source.matchAll(IMPORT_LIST)) {
    if (!new RegExp(`(?<![\\w$.])(?<!\\bas\\s+)${escapeRe(name)}(?![\\w$])(?!\\s+as\\b)`).test(m[2]!))
      continue;
    const resolved = ts.resolveModuleName(m[4]!, vueFile, options, ts.sys).resolvedModule?.resolvedFileName;
    if (resolved && modules.has(real(resolved))) return true;
  }
  return false;
}

interface Planned {
  readonly rename: Rename;
  readonly locations: number;
  readonly files: Record<string, number>;
  readonly vue: Record<string, number>;
}

/** Applies the renames in `root`, through the language service of `project` (default tsconfig.json); all edits are computed in memory and written at the end. */
export function applyRenames(root: string, tableInput: unknown, project = "tsconfig.json"): RenameReport {
  const ts = loadTypeScript();
  const table = validate(tableInput);
  if (
    execFileSync("git", ["-C", root, "status", "--porcelain", "--untracked-files=no"], {
      encoding: "utf8",
    }).trim()
  )
    throw new Error("the working tree has uncommitted changes: commit or stash them first");
  const cfgPath = resolve(root, project);
  const parsed = ts.parseJsonConfigFileContent(
    ts.readConfigFile(cfgPath, ts.sys.readFile).config,
    ts.sys,
    dirname(cfgPath),
  );
  const overlay = new Map<string, string>();
  const versions = new Map<string, number>();
  const read = (f: string): string => overlay.get(f) ?? readFileSync(f, "utf8");
  const host: TS.LanguageServiceHost = {
    getCompilationSettings: () => parsed.options,
    getScriptFileNames: () => parsed.fileNames,
    getScriptVersion: (f) => String(versions.get(f) ?? 0),
    getScriptSnapshot: (f) => (existsSync(f) ? ts.ScriptSnapshot.fromString(read(f)) : undefined),
    getCurrentDirectory: () => root,
    getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o),
    fileExists: ts.sys.fileExists,
    readFile: (f) => (overlay.has(f) ? overlay.get(f) : ts.sys.readFile(f)),
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
  };
  const service = ts.createLanguageService(host, ts.createDocumentRegistry());
  const done: Planned[] = [];
  const skipped: Rename[] = [];
  const refused: { rename: Rename; reason: string }[] = [];
  const manual: string[] = [];
  const notes: string[] = [];
  const vueFiles = listVue(root);

  try {
    for (const rename of table) {
      const abs = resolve(root, rename.file);
      const decl = findDeclaration(ts, service, abs, rename);
      if (decl === "already") {
        skipped.push(rename);
        continue;
      }
      const program = service.getProgram()!;
      const locations = service.findRenameLocations(abs, decl.getStart(), false, false, {
        providePrefixAndSuffixTextForRename: true,
      });
      if (!locations?.length) throw new Error(`${rename.file}: ${rename.name} cannot be renamed`);
      const outside = locations.filter((l) => !isInRepo(root, l.fileName));
      if (outside.length)
        throw new Error(`${rename.name}: locations outside the repository (${outside[0]!.fileName})`);
      const clash = findClash(ts, program, program.getTypeChecker(), locations, decl, rename.to);
      if (clash) {
        refused.push({ rename, reason: clash });
        continue;
      }
      const byFile = new Map<string, TS.RenameLocation[]>();
      for (const l of locations) byFile.set(l.fileName, [...(byFile.get(l.fileName) ?? []), l]);
      const edits = new Map<string, string>();
      const files: Record<string, number> = {};
      for (const [file, locs] of byFile) {
        let text = read(file);
        for (const l of [...locs].sort((x, y) => y.textSpan.start - x.textSpan.start)) {
          const old = text.slice(l.textSpan.start, l.textSpan.start + l.textSpan.length);
          if (old !== rename.name)
            throw new Error(
              `${relative(root, file)}: expected ${rename.name} at ${l.textSpan.start}, found ${old}`,
            );
          if (l.prefixText?.includes(" as ") || l.suffixText?.includes(" as "))
            notes.push(
              `${relative(root, file)}: the old name stays as an external alias (\`as ${rename.name}\`)`,
            );
          text =
            text.slice(0, l.textSpan.start) +
            (l.prefixText ?? "") +
            rename.to +
            (l.suffixText ?? "") +
            text.slice(l.textSpan.start + l.textSpan.length);
        }
        edits.set(file, text);
        files[relative(root, file)] = locs.length;
      }
      const modules = new Set([abs, ...byFile.keys()].map((f) => ts.sys.realpath?.(f) ?? f));
      const vue: Record<string, number> = {};
      const vueEdits = new Map<string, string>();
      let vueClash: string | null = null;
      for (const v of vueFiles) {
        const source = read(join(root, v));
        if (!vueImports(ts, parsed.options, join(root, v), source, rename.name, modules)) continue;
        if (wordRe(rename.to).test(source)) {
          vueClash = `${rename.to} already appears in ${v}`;
          break;
        }
        const r = renameInVue(source, rename.name, rename.to);
        for (const b of r.blocked)
          manual.push(`${v}: not renamed, ${b} (${rename.name} -> ${rename.to}): fix by hand`);
        if (r.members)
          manual.push(`${v}: ${r.members} \`.${rename.name}\` member access left as is (namespace import?)`);
        if (r.text !== source) vueEdits.set(join(root, v), r.text);
        vue[v] = r.count;
      }
      if (vueClash) {
        refused.push({ rename, reason: vueClash });
        continue;
      }
      for (const [file, text] of [...edits, ...vueEdits]) {
        overlay.set(file, text);
        versions.set(file, (versions.get(file) ?? 0) + 1);
      }
      done.push({
        rename,
        locations: locations.length + Object.values(vue).reduce((x, y) => x + y, 0),
        files,
        vue,
      });
    }
  } finally {
    service.dispose();
  }
  for (const [file, text] of overlay) writeFileSync(file, text);
  const strings = done.flatMap((d) => stringReferences(root, d.rename.name));
  return { done, skipped, refused, manual, notes, strings };
}

/** Quoted occurrences of the old name left in tracked text: logs, keys, registries, tests. */
function stringReferences(root: string, name: string): string[] {
  try {
    const out = execFileSync(
      "git",
      [
        "-C",
        root,
        "grep",
        "-n",
        "-E",
        `["'\`]${escapeRe(name)}["'\`]`,
        "--",
        "*.ts",
        "*.mts",
        "*.vue",
        "*.json",
      ],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    return out.split("\n").filter(Boolean).slice(0, 50);
  } catch (e) {
    if ((e as { status?: number }).status === 1) return [];
    throw new Error(`grep of string references to ${name} failed`, { cause: e });
  }
}

function isInRepo(root: string, file: string): boolean {
  const rel = relative(root, file);
  return !rel.startsWith("..") && !rel.includes("node_modules");
}

function isDeclarationName(ts: typeof TS, node: TS.Identifier): boolean {
  const p = node.parent as TS.Node & { name?: TS.Node };
  return (
    p.name === node &&
    !ts.isImportSpecifier(p) &&
    !ts.isExportSpecifier(p) &&
    !ts.isImportClause(p) &&
    !ts.isNamespaceImport(p)
  );
}

/** The identifier of the declaration, or "already" when the target name is declared there and the old one is not. */
function findDeclaration(
  ts: typeof TS,
  service: TS.LanguageService,
  abs: string,
  rename: Rename,
): TS.Identifier | "already" {
  const sf = service.getProgram()?.getSourceFile(abs);
  if (!sf) throw new Error(`${rename.file}: not part of the project`);
  const found: Record<string, TS.Identifier[]> = { [rename.name]: [], [rename.to]: [] };
  const visit = (n: TS.Node): void => {
    if (ts.isIdentifier(n) && n.text in found && isDeclarationName(ts, n)) found[n.text]!.push(n);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  const hits = found[rename.name]!.filter(
    (n) => !rename.line || sf.getLineAndCharacterOfPosition(n.getStart()).line + 1 === rename.line,
  );
  if (!hits.length) {
    if (found[rename.to]!.length) return "already";
    throw new Error(`${rename.file}: no declaration of ${rename.name}`);
  }
  if (hits.length > 1)
    throw new Error(`${rename.file}: ${rename.name} is declared ${hits.length} times, give "line"`);
  return hits[0]!;
}

/** A reason to refuse when `to` already names something in scope at the declaration or at a use, or among the members. */
function findClash(
  ts: typeof TS,
  program: TS.Program,
  checker: TS.TypeChecker,
  locations: readonly TS.RenameLocation[],
  decl: TS.Identifier,
  to: string,
): string | null {
  const parent = decl.parent;
  if (
    ts.isPropertyDeclaration(parent) ||
    ts.isPropertySignature(parent) ||
    ts.isMethodDeclaration(parent) ||
    ts.isMethodSignature(parent)
  ) {
    const container = checker.getTypeAtLocation(parent.parent);
    if (container.getProperty(to)) return `${to} is already a member of the same type`;
  }
  const all = ts.SymbolFlags.Value | ts.SymbolFlags.Type | ts.SymbolFlags.Namespace;
  for (const l of locations) {
    const sf = program.getSourceFile(l.fileName);
    if (!sf) continue;
    const node = findNodeAt(ts, sf, l.textSpan.start);
    if (!node || ts.isPropertyAccessExpression(node.parent) || ts.isPropertyAssignment(node.parent)) continue;
    const hit = checker.getSymbolsInScope(node, all).find((s) => s.name === to);
    if (hit)
      return `${to} already exists in scope at ${l.fileName}:${sf.getLineAndCharacterOfPosition(l.textSpan.start).line + 1}`;
  }
  return null;
}

function findNodeAt(ts: typeof TS, sf: TS.SourceFile, pos: number): TS.Node | undefined {
  let found: TS.Node | undefined;
  const visit = (n: TS.Node): void => {
    if (n.getStart(sf) === pos && ts.isIdentifier(n)) found = n;
    else if (n.getStart(sf) <= pos && pos < n.getEnd()) ts.forEachChild(n, visit);
  };
  ts.forEachChild(sf, visit);
  return found;
}

function main(args: string[]): number {
  try {
    const value = (flag: string): string | undefined =>
      args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
    const root = value("--root") ?? process.cwd();
    const table = args.filter(
      (a, i) => !a.startsWith("--") && args[i - 1] !== "--root" && args[i - 1] !== "--project",
    )[0];
    if (!table) throw new Error("usage: rename.mts [--root <dir>] [--project <tsconfig>] <table.json>");
    const r = applyRenames(root, JSON.parse(readFileSync(table, "utf8")) as unknown, value("--project"));
    for (const d of r.done) {
      console.log(`${d.rename.name} -> ${d.rename.to}: ${d.locations} location(s)`);
      for (const [f, n] of Object.entries({ ...d.files, ...d.vue })) console.log(`  ${f}: ${n}`);
    }
    for (const s of r.skipped) console.log(`already applied: ${s.name} -> ${s.to} (${s.file})`);
    for (const x of r.refused) console.log(`REFUSED ${x.rename.name} -> ${x.rename.to}: ${x.reason}`);
    for (const m of r.manual) console.log(`MANUAL ${m}`);
    for (const n of r.notes) console.log(`NOTE ${n}`);
    for (const x of r.strings) console.log(`STRING ${x}`);
    return r.refused.length ? 1 : 0;
  } catch (e) {
    console.error(`rename failed: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

// `import.meta.main` exists from Node 24.2 on: compare the file with the script otherwise.
if (import.meta.main ?? import.meta.filename === realpathSync(process.argv[1]!))
  process.exitCode = main(process.argv.slice(2));
