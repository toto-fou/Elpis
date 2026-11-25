#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/** tools/codemod/rename.mts — temporary: rename declared identifiers through the TypeScript language service (`findRenameLocations`) and, in .vue files, as whole words in script blocks and template expressions. Usage: `node tools/codemod/rename.mts [--root <dir>] [--project <tsconfig>] <table.json>`. */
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

/** Whole-word replacement inside one expression or script text; `.name`, `name:` object keys and shorthand uses are not touched and counted as manual. */
function replaceWord(
  code: string,
  name: string,
  to: string,
): { code: string; count: number; manual: number } {
  let count = 0;
  let manual = 0;
  const re = new RegExp(`(?<![\\w$.])${escapeRe(name)}(?![\\w$])`, "g");
  const out = code.replace(re, (all, offset: number) => {
    const before = code.slice(0, offset).trimEnd().slice(-1);
    const after = code.slice(offset + all.length).trimStart()[0] ?? "";
    const key = (before === "{" || before === ",") && after === ":";
    const shorthand = (before === "{" || before === ",") && (after === "," || after === "}");
    if (key || shorthand) {
      manual++;
      return all;
    }
    count++;
    return to;
  });
  return { code: out, count, manual };
}

/** Renames in the script blocks and the template expressions of one .vue source. */
export function renameInVue(
  source: string,
  name: string,
  to: string,
): { text: string; count: number; manual: number } {
  let count = 0;
  let manual = 0;
  const apply = (code: string): string => {
    const r = replaceWord(code, name, to);
    count += r.count;
    manual += r.manual;
    return r.code;
  };
  // Import lists are renamed apart: a name there is a binding, never a shorthand key; `name as x` keeps its alias.
  const IMPORT_LIST = /(\bimport\s+(?:type\s+)?(?:[\w$]+\s*,\s*)?\{)([^}]*)(\}\s*from\s*["'][^"']+["'])/g;
  const applyScript = (body: string): string => {
    const parts = body.split(IMPORT_LIST);
    return parts
      .map((part, i) => {
        if (i % 4 !== 2) return i % 4 === 0 ? apply(part) : part;
        return part.replace(new RegExp(`(?<![\\w$.])${escapeRe(name)}(?![\\w$])`, "g"), () => {
          count++;
          return to;
        });
      })
      .join("");
  };
  let text = source.replace(
    /(<script\b[^>]*>)([\s\S]*?)(<\/script>)/g,
    (_a, o: string, body: string, c: string) => `${o}${applyScript(body)}${c}`,
  );
  text = text.replace(
    /(<template\b[^>]*>)([\s\S]*)(<\/template>)/,
    (_a, o: string, body: string, c: string) => {
      const withMustaches = body.replace(/\{\{([\s\S]*?)\}\}/g, (_m, e: string) => `{{${apply(e)}}}`);
      const withAttrs = withMustaches.replace(
        /(\s(?::|@|v-)[\w:.[\]-]*=")([^"]*)(")/g,
        (_m, p: string, e: string, q: string) => `${p}${apply(e)}${q}`,
      );
      return `${o}${withAttrs}${c}`;
    },
  );
  return { text, count, manual };
}

/** True when the script imports `name` by that very name (an aliased import keeps its uses untouched). */
function vueImports(source: string, name: string): boolean {
  const re = new RegExp(
    `import\\s+(?:type\\s+)?[^;]*?\\{[^}]*(?<![\\w$])${escapeRe(name)}(?![\\w$])(?!\\s+as\\b)[^}]*\\}`,
  );
  return re.test(source);
}

/** Applies the renames in `root`, through the language service of `project` (default tsconfig.json). */
export function applyRenames(root: string, tableInput: unknown, project = "tsconfig.json"): RenameReport {
  const ts = loadTypeScript();
  const table = validate(tableInput);
  const cfgPath = resolve(root, project);
  const parsed = ts.parseJsonConfigFileContent(
    ts.readConfigFile(cfgPath, ts.sys.readFile).config,
    ts.sys,
    dirname(cfgPath),
  );
  const versions = new Map<string, number>();
  const host: TS.LanguageServiceHost = {
    getCompilationSettings: () => parsed.options,
    getScriptFileNames: () => parsed.fileNames,
    getScriptVersion: (f) => String(versions.get(f) ?? 0),
    getScriptSnapshot: (f) =>
      existsSync(f) ? ts.ScriptSnapshot.fromString(readFileSync(f, "utf8")) : undefined,
    getCurrentDirectory: () => root,
    getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o),
    fileExists: ts.sys.fileExists,
    readFile: ts.sys.readFile,
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
  };
  const service = ts.createLanguageService(host, ts.createDocumentRegistry());
  const report: RenameReport = { done: [], skipped: [], refused: [], manual: [] };
  const done = report.done as RenameReport["done"][number][];
  const vueFiles = listVue(root);

  for (const rename of table) {
    const abs = resolve(root, rename.file);
    const decl = findDeclaration(ts, service, abs, rename);
    if (decl === "already") {
      report.skipped.push(rename);
      continue;
    }
    const program = service.getProgram()!;
    const checker = program.getTypeChecker();
    const locations = service.findRenameLocations(abs, decl.getStart(), false, false, {
      providePrefixAndSuffixTextForRename: true,
    });
    if (!locations?.length) throw new Error(`${rename.file}: ${rename.name} cannot be renamed`);
    const outside = locations.filter((l) => !isInRepo(root, l.fileName));
    if (outside.length)
      throw new Error(`${rename.name}: locations outside the repository (${outside[0]!.fileName})`);
    const clash = findClash(ts, program, checker, locations, decl, rename.to);
    if (clash) {
      (report.refused as { rename: Rename; reason: string }[]).push({ rename, reason: clash });
      continue;
    }
    const files: Record<string, number> = {};
    const byFile = new Map<string, TS.RenameLocation[]>();
    for (const l of locations) byFile.set(l.fileName, [...(byFile.get(l.fileName) ?? []), l]);
    for (const [file, locs] of byFile) {
      let text = readFileSync(file, "utf8");
      for (const l of [...locs].sort((a, b) => b.textSpan.start - a.textSpan.start)) {
        const old = text.slice(l.textSpan.start, l.textSpan.start + l.textSpan.length);
        if (old !== rename.name)
          throw new Error(
            `${relative(root, file)}: expected ${rename.name} at ${l.textSpan.start}, found ${old}`,
          );
        text =
          text.slice(0, l.textSpan.start) +
          (l.prefixText ?? "") +
          rename.to +
          (l.suffixText ?? "") +
          text.slice(l.textSpan.start + l.textSpan.length);
      }
      writeFileSync(file, text);
      versions.set(file, (versions.get(file) ?? 0) + 1);
      files[relative(root, file)] = locs.length;
    }
    const vue: Record<string, number> = {};
    for (const v of vueFiles) {
      const source = readFileSync(join(root, v), "utf8");
      if (!vueImports(source, rename.name)) continue;
      if (new RegExp(`(?<![\\w$.])${escapeRe(rename.to)}(?![\\w$])`).test(source))
        throw new Error(
          `${v}: ${rename.to} already appears (the .vue file was not written, the .ts files were)`,
        );
      const r = renameInVue(source, rename.name, rename.to);
      if (r.manual)
        report.manual.push(`${v}: ${r.manual} key or shorthand use(s) of ${rename.name} to fix by hand`);
      if (r.text !== source) writeFileSync(join(root, v), r.text);
      vue[v] = r.count;
    }
    done.push({
      rename,
      locations: locations.length + Object.values(vue).reduce((a, b) => a + b, 0),
      files,
      vue,
    });
  }
  service.dispose();
  return report;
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
    return r.refused.length ? 1 : 0;
  } catch (e) {
    console.error(`rename failed: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

// `import.meta.main` exists from Node 24.2 on: compare the file with the script otherwise.
if (import.meta.main ?? import.meta.filename === realpathSync(process.argv[1]!))
  process.exitCode = main(process.argv.slice(2));
