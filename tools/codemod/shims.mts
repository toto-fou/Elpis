#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/** tools/codemod/shims.mts — temporary: replace calls to the Python-emulation string helpers of @elpis/common by their native form or a role-named helper, only where the TypeScript checker proves the static argument types the rule needs. Usage: `node tools/codemod/shims.mts [--root <dir>] [--rules <file>] [--enable <helper|decision>,…] [--dry-run] [--json] [--batch <n>] <file|folder>…`. */
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import type * as TS from "typescript";

/** What a rule demands of one argument: its static type (`string`, `number`) and, for the literal kinds, a literal type. */
export type ArgKind =
  "string" | "number" | "nonNaNNumber" | "nonEmptyStringLiteral" | "nonNegativeIntLiteral";

export interface ShimRule {
  readonly helper: string;
  /** REPLACE: native form; RENAME: role-named helper of @elpis/common; KEEP-FOR-NOW: waits for an owner decision (`decision`). */
  readonly verdict: "REPLACE" | "RENAME" | "KEEP-FOR-NOW";
  /** Positional argument kinds; the call must have exactly this many arguments, plus any number of `rest` ones. */
  readonly args: readonly ArgKind[];
  readonly rest?: ArgKind;
  /** Replacement text: `{0}`, `{1}` are arguments, `{*}` all of them joined by ", ". */
  readonly to: string;
  /** For RENAME: the role-named export of the module the shim was imported from; no export, no rewrite. */
  readonly requires?: string;
  /** For KEEP-FOR-NOW: the decision id that switches the rule on (`--enable <id>`). */
  readonly decision?: string;
  readonly note?: string;
}

export interface HelperReport {
  rewritten: number;
  left: Record<string, number>;
}
export interface ShimReport {
  readonly helpers: Record<string, HelperReport>;
  readonly files: Record<string, number>;
  readonly excluded: string[];
  readonly notes: string[];
  readonly diagnostics: string[];
  readonly dryRun: boolean;
}
export interface ShimOptions {
  readonly root: string;
  readonly paths: readonly string[];
  readonly rules: readonly ShimRule[];
  /** Helper names or decision ids switched on although their rule is KEEP-FOR-NOW. */
  readonly enable?: readonly string[];
  readonly dryRun?: boolean;
  /** Files per TypeScript program (memory bound); default 40. */
  readonly batch?: number;
  /** Keep the touched files prettier-clean (only when they were clean before); default true. */
  readonly format?: boolean;
}

/**
 * Never rewritten, whatever the rules say. The first group pins bytes or is frozen until its own lot (inventory 4.0:
 * K1 audit signing, K7 Fernet key derivation, K8 memory entry id, K9 user suffix signature, K10/K11 sandbox
 * profile labels, K6 secrets; frozen zones of the plan); the second is data that must keep today's output; the
 * last is the definition and the tests of the helpers themselves.
 */
export const EXCLUDED: readonly RegExp[] = [
  /(^|\/)node_modules\//,
  /(^|\/)(vecteurs|vectors|__snapshots__)\//,
  /^packages\/common\/(src|test)\//,
  /^packages\/security\/src\/audit(-[a-z]+)?\.ts$/,
  /^packages\/security\/src\/chiffrement\.ts$/,
  /^apps\/core\/src\/memory\/magasin\.ts$/,
  /^apps\/core\/src\/context\/elagage\.ts$/,
  /^packages\/sandbox\/src\/profils\.ts$/,
  /^apps\/core\/src\/secrets\//,
  /^packages\/(rag|bureau)\//,
  /^apps\/core\/src\/(rag\/|bureau\.ts$|familles\/bureau\.ts$)/,
  /^apps\/toolhost\/src\/mcp\/desktop\.ts$/,
  /^packages\/auth\/src\/oauth\.ts$/,
  /^frontend\/src\/features\/(studio|rag)\//,
];

/** Every helper of the families S1, S2 and B: a call with no rule is still counted, as "no-rule". */
export const HELPERS: readonly string[] = [
  ..."stripPy lstripPy rstripPy splitPy splitlinesPy longueurPy prefixePy suffixePy lowerPy findPy rfindPy estAlnumPy estChiffresPy estBlancPy BLANC_PY".split(
    " ",
  ),
  ..."reprPy strPy maxPy minPy encoderUtf8Py utf8Remplace texteUtf8 decoderUtf8Py".split(" "),
];

/** The helpers live under this folder (resolved declarations elsewhere are not shims). */
const SHIM_HOME = "packages/common/src/";

const SOURCE = /\.(ts|mts|vue)$/;

function loadTypeScript(): typeof TS {
  return createRequire(import.meta.url)("typescript") as typeof TS;
}

export function validateRules(table: unknown): ShimRule[] {
  if (!Array.isArray(table)) throw new Error("the rules must be a JSON array");
  const kinds = new Set<string>([
    "string",
    "number",
    "nonNaNNumber",
    "nonEmptyStringLiteral",
    "nonNegativeIntLiteral",
  ]);
  return table.map((raw: unknown, i) => {
    const r = raw as Partial<ShimRule> | null;
    if (
      !r ||
      typeof r.helper !== "string" ||
      typeof r.to !== "string" ||
      !Array.isArray(r.args) ||
      !r.args.every((a) => kinds.has(a as string)) ||
      (r.rest !== undefined && !kinds.has(r.rest)) ||
      !["REPLACE", "RENAME", "KEEP-FOR-NOW"].includes(r.verdict as string)
    )
      throw new Error(`rule ${i}: {helper, verdict, args, to} expected`);
    if (r.verdict === "KEEP-FOR-NOW" && !r.decision) throw new Error(`rule ${i}: a decision id is required`);
    if (r.verdict === "RENAME" && !r.requires) throw new Error(`rule ${i}: RENAME needs "requires"`);
    return r as ShimRule;
  });
}

export function isExcluded(relPath: string): boolean {
  return EXCLUDED.some((re) => re.test(relPath));
}

/** Tracked and untracked (not ignored) source files under the given files or folders. */
function expand(root: string, paths: readonly string[]): string[] {
  const out = new Set<string>();
  for (const p of paths) {
    const rel = relative(root, resolve(root, p)) || ".";
    const listed = execFileSync(
      "git",
      ["-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", rel],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    for (const f of listed.split("\0"))
      if (f && SOURCE.test(f) && !f.endsWith(".d.ts") && existsSync(join(root, f))) out.add(f);
  }
  return [...out].sort();
}

interface Edit {
  readonly start: number;
  readonly end: number;
  readonly build: (inner: (start: number, end: number) => string) => string;
}

/** Text of [start, end) with the edits inside it applied; edits nested in another edit are applied by its build. */
function render(text: string, edits: readonly Edit[], start: number, end: number): string {
  let out = "";
  let pos = start;
  for (const e of edits) {
    if (e.start < pos || e.end > end) continue;
    out += text.slice(pos, e.start) + e.build((s, t) => render(text, edits, s, t));
    pos = e.end;
  }
  return out + text.slice(pos, end);
}

interface Ctx {
  readonly ts: typeof TS;
  readonly checker: TS.TypeChecker;
  readonly rules: ReadonlyMap<string, ShimRule>;
  readonly active: ReadonlySet<string>;
  readonly report: Record<string, HelperReport>;
  readonly root: string;
}

function bump(ctx: Ctx, helper: string, key: "rewritten" | string): void {
  const h = (ctx.report[helper] ??= { rewritten: 0, left: {} });
  if (key === "rewritten") h.rewritten++;
  else h.left[key] = (h.left[key] ?? 0) + 1;
}

/** The name of the shim a call or reference stands for (the declaration under any alias), or null. */
function shimName(ctx: Ctx, node: TS.Node, names: ReadonlySet<string>): string | null {
  const { ts, checker } = ctx;
  let sym = checker.getSymbolAtLocation(node);
  if (!sym) return null;
  if (sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
  const decl = sym.declarations?.[0];
  if (!decl || !names.has(sym.name)) return null;
  const file = decl.getSourceFile().fileName.replaceAll("\\", "/");
  const rel = relative(ctx.root, realpathSafe(ctx.ts, file)).replaceAll("\\", "/");
  return rel.startsWith(SHIM_HOME) ? sym.name : null;
}

function realpathSafe(ts: typeof TS, f: string): string {
  return ts.sys.realpath?.(f) ?? f;
}

/** Why a type is not exactly what a kind needs, or null when it is. */
function typeProblem(ctx: Ctx, type: TS.Type, kind: "string" | "number"): string | null {
  const { ts, checker } = ctx;
  const F = ts.TypeFlags;
  const flat: TS.Type[] = type.isUnion() ? type.types : [type];
  const wanted = kind === "string" ? F.StringLike : F.NumberLike;
  for (const raw of flat) {
    let t = raw;
    if (t.flags & F.Any) return "any";
    if (t.flags & F.Unknown) return "unknown";
    if (t.flags & F.Never) return "never";
    if (t.flags & F.TypeParameter) {
      const c = checker.getBaseConstraintOfType(t);
      if (!c || c.flags & (F.Any | F.Unknown)) return "unconstrained-generic";
      t = c;
    }
    if (t.flags & (F.Undefined | F.Null | F.Void))
      return flat.length > 1 ? "union-with-undefined" : "type-undefined";
    if (t.flags & wanted) continue;
    if (t.flags & F.Intersection && (t as TS.IntersectionType).types.some((m) => m.flags & wanted)) continue;
    return flat.length > 1 ? "union-type" : `type-${checker.typeToString(raw)}`;
  }
  return null;
}

/** Why an argument does not satisfy a kind, or null when it does. */
function argProblem(ctx: Ctx, arg: TS.Expression, kind: ArgKind): string | null {
  const { ts, checker } = ctx;
  const type = checker.getTypeAtLocation(arg);
  const flat: TS.Type[] = type.isUnion() ? type.types : [type];
  switch (kind) {
    case "string":
      return typeProblem(ctx, type, "string");
    case "number":
      return typeProblem(ctx, type, "number");
    case "nonNaNNumber": {
      const p = typeProblem(ctx, type, "number");
      if (p) return p;
      if (flat.every((t) => t.isNumberLiteral())) return null;
      const bare = ts.isParenthesizedExpression(arg) ? arg.expression : arg;
      if (ts.isPropertyAccessExpression(bare) && ["length", "size"].includes(bare.name.text)) return null;
      return "maybe-NaN";
    }
    case "nonEmptyStringLiteral": {
      const p = typeProblem(ctx, type, "string");
      if (p) return p;
      return flat.every((t) => t.isStringLiteral() && t.value !== "") ? null : "non-literal-arg";
    }
    case "nonNegativeIntLiteral": {
      const p = typeProblem(ctx, type, "number");
      if (p) return p;
      return flat.every((t) => t.isNumberLiteral() && Number.isInteger(t.value) && t.value >= 0)
        ? null
        : "non-literal-arg";
    }
  }
}

function isSafeContext(ts: typeof TS, call: TS.CallExpression): boolean {
  const p = call.parent;
  return (
    (ts.isCallExpression(p) && p.expression !== call) ||
    (ts.isNewExpression(p) && p.expression !== call) ||
    ts.isVariableDeclaration(p) ||
    ts.isReturnStatement(p) ||
    ts.isArrayLiteralExpression(p) ||
    ts.isPropertyAssignment(p) ||
    ts.isTemplateSpan(p) ||
    ts.isParenthesizedExpression(p) ||
    ts.isExpressionStatement(p) ||
    (ts.isArrowFunction(p) && p.body === call)
  );
}

function isPrimary(ts: typeof TS, e: TS.Expression): boolean {
  return (
    ts.isIdentifier(e) ||
    ts.isPropertyAccessExpression(e) ||
    ts.isElementAccessExpression(e) ||
    ts.isCallExpression(e) ||
    ts.isParenthesizedExpression(e) ||
    ts.isStringLiteral(e) ||
    ts.isNoSubstitutionTemplateLiteral(e) ||
    ts.isTemplateExpression(e) ||
    ts.isNonNullExpression(e) ||
    ts.isArrayLiteralExpression(e) ||
    e.kind === ts.SyntaxKind.ThisKeyword
  );
}

interface FilePlan {
  readonly edits: Edit[];
  /** Local names of the shims whose calls were rewritten, with the module specifier node they were imported by. */
  readonly rewrittenLocals: Set<string>;
  readonly additions: Map<string, Set<string>>;
}

/** Decides, call by call, what to rewrite in one source file. */
function planFile(ctx: Ctx, sf: TS.SourceFile, names: ReadonlySet<string>): FilePlan {
  const { ts, checker } = ctx;
  const plan: FilePlan = { edits: [], rewrittenLocals: new Set(), additions: new Map() };
  const aliasLocals = new Set<string>();
  for (const st of sf.statements)
    if (
      ts.isImportDeclaration(st) &&
      st.importClause?.namedBindings &&
      ts.isNamedImports(st.importClause.namedBindings)
    )
      for (const el of st.importClause.namedBindings.elements)
        if (el.propertyName && names.has(el.propertyName.text)) aliasLocals.add(el.name.text);

  const isAliasLocal = (n: { readonly text: string }): boolean => aliasLocals.has(n.text);
  const text = sf.text;
  const visit = (node: TS.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isCallExpression(node)) tryCall(node);
    else if (ts.isIdentifier(node) && (names.has(node.text) || aliasLocals.has(node.text))) {
      const parent = node.parent;
      const callee = ts.isCallExpression(parent) && parent.expression === node;
      const member = ts.isPropertyAccessExpression(parent) && parent.name === node;
      const memberCallee =
        member && ts.isCallExpression(parent.parent) && parent.parent.expression === parent;
      if (!callee && !memberCallee && !(ts.isPropertyAssignment(parent) && parent.name === node)) {
        const n = shimName(ctx, node, names);
        if (n) bump(ctx, n, "value-not-called");
      }
    }
    ts.forEachChild(node, visit);
  };
  const tryCall = (call: TS.CallExpression): void => {
    const callee = call.expression;
    const ref = ts.isIdentifier(callee) ? callee : ts.isPropertyAccessExpression(callee) ? callee.name : null;
    if (!ref || !(names.has(ref.text) || isAliasLocal(ts.isIdentifier(callee) ? callee : ref))) return;
    const name = shimName(ctx, ref, names);
    if (!name) return;
    const rule = ctx.rules.get(name);
    if (!rule) return bump(ctx, name, "no-rule");
    if (rule.verdict === "KEEP-FOR-NOW" && !ctx.active.has(rule.decision!) && !ctx.active.has(name))
      return bump(ctx, name, `decision:${rule.decision}`);
    const args = call.arguments;
    if (args.some((a) => ts.isSpreadElement(a))) return bump(ctx, name, "spread");
    if (call.typeArguments?.length) return bump(ctx, name, "type-arguments");
    if (args.length < rule.args.length || (!rule.rest && args.length > rule.args.length))
      return bump(ctx, name, "arity");
    for (const [i, a] of args.entries()) {
      const problem = argProblem(ctx, a, rule.args[i] ?? rule.rest!);
      if (problem) return bump(ctx, name, problem);
    }
    const argRanges = args.map((a) => [a.getStart(sf), a.getEnd()] as const);
    let outside = text.slice(call.getStart(sf), call.getEnd());
    for (const [s, e] of [...argRanges].reverse())
      outside = outside.slice(0, s - call.getStart(sf)) + outside.slice(e - call.getStart(sf));
    if (/\/[/*]/.test(outside)) return bump(ctx, name, "comment-in-call");
    if (rule.requires) {
      const problem = renameProblem(ctx, sf, ref, rule.requires);
      if (problem) return bump(ctx, name, problem);
    }
    const first = args[0]!;
    const receiver = /^\{0\}\./.test(rule.to);
    const standalone = rule.to === "{0}";
    plan.edits.push({
      start: call.getStart(sf),
      end: call.getEnd(),
      build: (inner) => {
        const argText = args.map((a) => inner(a.getStart(sf), a.getEnd()));
        if (standalone)
          return isPrimary(ts, first) || isSafeContext(ts, call) ? argText[0]! : `(${argText[0]!})`;
        const slot = (i: number): string =>
          receiver && i === 0 && !isPrimary(ts, first) ? `(${argText[0]!})` : argText[i]!;
        return rule.to
          .replaceAll("{*}", argText.join(", "))
          .replace(/\{(\d)\}/g, (_m, d: string) => slot(Number(d)));
      },
    });
    bump(ctx, name, "rewritten");
    plan.rewrittenLocals.add(ts.isIdentifier(callee) ? callee.text : "");
    if (rule.requires) {
      const key = importModuleOf(ts, sf, ts.isIdentifier(callee) ? callee.text : "");
      if (key) (plan.additions.get(key) ?? plan.additions.set(key, new Set()).get(key)!).add(rule.requires);
    }
  };
  visit(sf);
  plan.rewrittenLocals.delete("");
  return plan;
}

/** The text of the module specifier the local name was imported with, or null (namespace or property access calls). */
function importModuleOf(ts: typeof TS, sf: TS.SourceFile, local: string): string | null {
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || st.importClause?.isTypeOnly) continue;
    const nb = st.importClause?.namedBindings;
    if (nb && ts.isNamedImports(nb) && nb.elements.some((e) => e.name.text === local && !e.isTypeOnly))
      return (st.moduleSpecifier as TS.StringLiteral).text;
  }
  return null;
}

/** Why a RENAME rule cannot use `required` here: the module does not export it, or the name is taken in this file. */
function renameProblem(ctx: Ctx, sf: TS.SourceFile, ref: TS.MemberName, required: string): string | null {
  const { ts, checker } = ctx;
  const local = ref.text;
  const spec = [...sf.statements].find(
    (st): st is TS.ImportDeclaration =>
      ts.isImportDeclaration(st) &&
      !!st.importClause?.namedBindings &&
      ts.isNamedImports(st.importClause.namedBindings) &&
      st.importClause.namedBindings.elements.some((e) => e.name.text === local),
  );
  if (!spec) return "not-imported-by-name";
  const mod = checker.getSymbolAtLocation(spec.moduleSpecifier);
  if (!mod) return "module-unresolved";
  const exp = checker.getExportsOfModule(mod).find((s) => s.name === required);
  if (!exp) return `needs:${required}`;
  const bindings = (spec.importClause!.namedBindings as TS.NamedImports).elements;
  const already = bindings.some(
    (e) => (e.propertyName ?? e.name).text === required && e.name.text === required,
  );
  if (already) return null;
  const taken = checker
    .getSymbolsInScope(ref, ts.SymbolFlags.Value | ts.SymbolFlags.Type | ts.SymbolFlags.Namespace)
    .some((s) => s.name === required);
  return taken ? `name-clash:${required}` : null;
}

/** Rewrites the named imports: the shims no longer referenced go, the role-named helpers needed come. */
function fixImports(ts: typeof TS, text: string, plan: FilePlan, fileName: string): string {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const used = new Set<string>();
  const walk = (n: TS.Node): void => {
    if (ts.isImportDeclaration(n)) return;
    if (ts.isIdentifier(n)) used.add(n.text);
    ts.forEachChild(n, walk);
  };
  walk(sf);
  const edits: { start: number; end: number; text: string }[] = [];
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || st.importClause?.isTypeOnly) continue;
    const nb = st.importClause?.namedBindings;
    if (!nb || !ts.isNamedImports(nb)) continue;
    const mod = (st.moduleSpecifier as TS.StringLiteral).text;
    const add = [...(plan.additions.get(mod) ?? [])];
    const keep: string[] = [];
    let changed = false;
    for (const el of nb.elements) {
      if (plan.rewrittenLocals.has(el.name.text) && !used.has(el.name.text)) {
        changed = true;
        continue;
      }
      keep.push(el.getText(sf));
    }
    for (const a of add)
      if (!nb.elements.some((e) => e.name.text === a)) {
        keep.push(a);
        changed = true;
      }
    if (!changed) continue;
    if (keep.length === 0) {
      if (st.importClause?.name) {
        edits.push({ start: st.importClause.name.getEnd(), end: nb.getEnd(), text: "" });
      } else {
        let end = st.getEnd();
        if (text[end] === "\n") end++;
        edits.push({ start: st.getStart(sf), end, text: "" });
      }
      continue;
    }
    edits.push({ start: nb.getStart(sf), end: nb.getEnd(), text: `{ ${keep.join(", ")} }` });
  }
  let out = text;
  for (const e of edits.sort((a, b) => b.start - a.start))
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

function optionsFor(
  ts: typeof TS,
  root: string,
  file: string,
  cache: Map<string, TS.CompilerOptions>,
): { key: string; options: TS.CompilerOptions } {
  let dir = dirname(join(root, file));
  for (;;) {
    const cfg = join(dir, "tsconfig.json");
    if (existsSync(cfg)) {
      let options = cache.get(cfg);
      if (!options) {
        const read = ts.readConfigFile(cfg, ts.sys.readFile);
        if (read.error)
          throw new Error(`${cfg}: ${ts.flattenDiagnosticMessageText(read.error.messageText, "\n")}`);
        options = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(cfg)).options;
        if (!options.strictNullChecks && !options.strict)
          throw new Error(
            `${cfg}: strictNullChecks is off, the checker cannot tell string from string | undefined`,
          );
        cache.set(cfg, options);
      }
      return { key: cfg, options };
    }
    if (dir === root || dirname(dir) === dir) throw new Error(`no tsconfig.json above ${file}`);
    dir = dirname(dir);
  }
}

function programFor(ts: typeof TS, roots: string[], options: TS.CompilerOptions): TS.Program {
  return ts.createProgram({ rootNames: roots, options: { ...options, noEmit: true } });
}

const describe = (ts: typeof TS, d: TS.Diagnostic, root: string): string => {
  const pos = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start) : null;
  const where = d.file ? `${relative(root, d.file.fileName)}:${pos ? pos.line + 1 : 0}` : "";
  return `${where} TS${d.code}: ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`;
};

/** Rewrites (or, with `dryRun`, only counts) the calls of the string helpers in the given files and folders. */
export async function applyShims(opts: ShimOptions): Promise<ShimReport> {
  const ts = loadTypeScript();
  const root = realpathSync(opts.root);
  const rules = new Map(opts.rules.map((r) => [r.helper, r]));
  const names = new Set([...HELPERS, ...rules.keys()]);
  const report: Record<string, HelperReport> = {};
  const result: ShimReport = {
    helpers: report,
    files: {},
    excluded: [],
    notes: [],
    diagnostics: [],
    dryRun: opts.dryRun === true,
  };
  const wantFormat = opts.format !== false && !opts.dryRun;
  const prettier = wantFormat ? await loadPrettier(root) : null;
  const all = expand(root, opts.paths);
  const files: string[] = [];
  for (const f of all) {
    if (isExcluded(f)) result.excluded.push(f);
    else if (f.endsWith(".vue")) {
      if ([...names].some((n) => new RegExp(`\\b${n}\\b`).test(readFileSync(join(root, f), "utf8"))))
        result.notes.push(`${f}: .vue is not type-checked by this tool, left as is`);
    } else files.push(f);
  }
  const cache = new Map<string, TS.CompilerOptions>();
  const groups = new Map<string, { options: TS.CompilerOptions; files: string[] }>();
  for (const f of files) {
    const { key, options } = optionsFor(ts, root, f, cache);
    (groups.get(key) ?? groups.set(key, { options, files: [] }).get(key)!).files.push(f);
  }
  const ctxBase = { ts, rules, active: new Set(opts.enable ?? []), report, root };
  const size = opts.batch ?? 40;
  for (const { options, files: group } of groups.values()) {
    for (let i = 0; i < group.length; i += size) {
      const batch = group.slice(i, i + size);
      const program = programFor(
        ts,
        batch.map((f) => join(root, f)),
        options,
      );
      const ctx: Ctx = { ...ctxBase, checker: program.getTypeChecker() };
      const touched: { file: string; text: string; before: string[] }[] = [];
      for (const f of batch) {
        const sf = program.getSourceFile(join(root, f));
        if (!sf) {
          result.notes.push(`${f}: not part of the program`);
          continue;
        }
        const plan = planFile(ctx, sf, names);
        if (!plan.edits.length) continue;
        plan.edits.sort((a, b) => a.start - b.start || b.end - a.end);
        let text = render(sf.text, plan.edits, 0, sf.text.length);
        text = fixImports(ts, text, plan, f);
        result.files[f] = plan.edits.length;
        if (opts.dryRun) continue;
        if (prettier) {
          if (await prettier.clean(join(root, f), sf.text)) text = await prettier.format(join(root, f), text);
          else result.notes.push(`${f}: not prettier-clean before the change, left unformatted`);
        }
        const before = program.getSemanticDiagnostics(sf).map((d) => describe(ts, d, root));
        touched.push({ file: f, text, before });
      }
      for (const t of touched) writeFileSync(join(root, t.file), t.text);
      if (touched.length) {
        const after = programFor(
          ts,
          touched.map((t) => join(root, t.file)),
          options,
        );
        for (const t of touched) {
          const sf = after.getSourceFile(join(root, t.file))!;
          const known = [...t.before];
          for (const d of [...after.getSyntacticDiagnostics(sf), ...after.getSemanticDiagnostics(sf)]) {
            const line = describe(ts, d, root);
            const key = line.replace(/^\S+ /, "");
            const idx = known.findIndex((k) => k.replace(/^\S+ /, "") === key);
            if (idx >= 0) known.splice(idx, 1);
            else result.diagnostics.push(line);
          }
        }
      }
    }
  }
  return result;
}

interface PrettierApi {
  clean(file: string, text: string): Promise<boolean>;
  format(file: string, text: string): Promise<string>;
}

async function loadPrettier(root: string): Promise<PrettierApi | null> {
  let mod: typeof import("prettier");
  try {
    mod = createRequire(join(root, "package.json"))("prettier") as typeof import("prettier");
  } catch {
    return null;
  }
  const options = async (file: string): Promise<import("prettier").Options> => ({
    ...(await mod.resolveConfig(file)),
    filepath: file,
  });
  return {
    clean: async (file, text) => (await mod.format(text, await options(file))) === text,
    format: async (file, text) => mod.format(text, await options(file)),
  };
}

/** Per-helper lines of a report, and the totals. */
export function formatReport(r: ShimReport): string {
  const lines: string[] = [];
  let rewritten = 0;
  let left = 0;
  for (const [name, h] of Object.entries(r.helpers).sort(([a], [b]) => a.localeCompare(b))) {
    const l = Object.values(h.left).reduce((x, y) => x + y, 0);
    rewritten += h.rewritten;
    left += l;
    const why = Object.entries(h.left)
      .sort(([, a], [, b]) => b - a)
      .map(([k, n]) => `${k}=${n}`)
      .join(" ");
    lines.push(
      `${name}: ${r.dryRun ? "rewritable" : "rewritten"} ${h.rewritten}, left ${l}${why ? ` (${why})` : ""}`,
    );
  }
  lines.push(
    `TOTAL: ${r.dryRun ? "rewritable" : "rewritten"} ${rewritten}, left ${left}, files ${Object.keys(r.files).length}`,
  );
  for (const f of r.excluded) lines.push(`EXCLUDED ${f}`);
  for (const n of r.notes) lines.push(`NOTE ${n}`);
  for (const d of r.diagnostics) lines.push(`DIAGNOSTIC ${d}`);
  return lines.join("\n");
}

async function main(args: string[]): Promise<number> {
  try {
    const flagsWithValue = ["--root", "--rules", "--enable", "--batch"];
    const value = (flag: string): string | undefined =>
      args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
    const paths = args.filter((a, i) => !a.startsWith("--") && !flagsWithValue.includes(args[i - 1] ?? ""));
    if (!paths.length)
      throw new Error(
        "usage: shims.mts [--root <dir>] [--rules <file>] [--enable <a,b>] [--dry-run] [--json] [--batch <n>] <file|folder>…",
      );
    const root = value("--root") ?? process.cwd();
    const rulesFile =
      value("--rules") ?? join(dirname(import.meta.filename), "tables", "4.3-shim-rules.json");
    const batch = value("--batch");
    const r = await applyShims({
      root,
      paths,
      rules: validateRules(JSON.parse(readFileSync(rulesFile, "utf8")) as unknown),
      enable: value("--enable")?.split(",").filter(Boolean) ?? [],
      dryRun: args.includes("--dry-run"),
      ...(batch ? { batch: Number(batch) } : {}),
    });
    console.log(args.includes("--json") ? JSON.stringify(r, null, 2) : formatReport(r));
    return r.diagnostics.length ? 1 : 0;
  } catch (e) {
    console.error(`shims failed: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

// `import.meta.main` exists from Node 24.2 on: compare the file with the script otherwise.
if (import.meta.main ?? import.meta.filename === realpathSync(process.argv[1]!))
  process.exitCode = await main(process.argv.slice(2));
