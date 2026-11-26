#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/** tools/codemod/shims.mts — temporary tooling, deleted with tools/codemod/ at the end of phase 4 (when no call of these helpers is left): replace calls to the Python-emulation string helpers of @elpis/common by their native form, only where the TypeScript checker proves the static argument types the rule needs. Usage: `node tools/codemod/shims.mts [--root <dir>] [--rules <file>] [--dry-run] [--json] [--batch <n>] <file|folder>…`. */
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import type * as TS from "typescript";

/** What a rule demands of one argument: its static type, and for `nonEmptyStringLiteral` a non-empty literal type. */
export type ArgKind = "string" | "number" | "nonEmptyStringLiteral";

export interface ShimRule {
  readonly helper: string;
  /** Positional argument kinds; the call must have exactly this many arguments, plus any number of `rest` ones. Several rules may share a helper when their arities differ. */
  readonly args: readonly ArgKind[];
  readonly rest?: ArgKind;
  /** Replacement text: `{0}`, `{1}` are arguments, `{*}` all of them joined by ", ". */
  readonly to: string;
  /** Names of @elpis/common the replacement text uses (imported by the tool when missing). */
  readonly imports?: readonly string[];
  readonly note?: string;
}

export interface Tally {
  rewritten: number;
  left: Record<string, number>;
}
export interface ShimReport {
  readonly helpers: Record<string, Tally>;
  /** The same counts per component (package, app, core feature folder), with the files touched. */
  readonly components: Record<string, Tally & { files: number }>;
  readonly files: Record<string, number>;
  readonly excluded: string[];
  /** Files with a code point cut or index next to a UTF-16 length: their length and cut calls are left. */
  readonly mixedUnit: string[];
  readonly notes: string[];
  readonly diagnostics: string[];
  readonly dryRun: boolean;
}
export interface ShimOptions {
  readonly root: string;
  readonly paths: readonly string[];
  readonly rules: readonly ShimRule[];
  readonly dryRun?: boolean;
  /** Files per TypeScript program (memory bound); default 40. */
  readonly batch?: number;
  /** Keep the touched files prettier-clean (only when they were clean before); default true. */
  readonly format?: boolean;
}

/**
 * Never rewritten, whatever the rules say: the files that pin bytes or are frozen until their own lot (inventory 4.0:
 * K1 audit signing, K7 Fernet key derivation, K6 secrets; frozen zones of the plan), the data that must keep today's
 * output, and the definition and tests of the helpers themselves. The canonical functions K8 to K11 live in files
 * that are otherwise rewritten: they are excluded by function name in EXCLUDED_CALLS.
 */
export const EXCLUDED: readonly RegExp[] = [
  /(^|\/)node_modules\//,
  /(^|\/)(vecteurs|vectors|__snapshots__)\//,
  /^packages\/common\/(src|test)\//,
  /^packages\/security\/src\/audit(-[a-z]+)?\.ts$/,
  /^packages\/security\/src\/chiffrement\.ts$/,
  /^apps\/core\/src\/secrets\//,
  /^packages\/(rag|bureau)\//,
  /^apps\/core\/src\/(rag\/|bureau\.ts$|familles\/bureau\.ts$)/,
  /^apps\/toolhost\/src\/mcp\/desktop\.ts$/,
  /^packages\/auth\/src\/oauth\.ts$/,
  /^frontend\/src\/features\/(studio|rag)\//,
];

/** A call left for a hand lot: by file, then by enclosing function name and/or helper (decisions of the 4.3 review). */
export interface CallExclusion {
  readonly file: RegExp;
  /** Enclosing functions (any ancestor counts); absent: the whole file. */
  readonly functions?: readonly string[];
  /** Helpers concerned; absent: all. */
  readonly helpers?: readonly string[];
  /** Only calls with this number of arguments. */
  readonly argCount?: number;
  readonly reason: string;
}

const STRIPS = ["stripPy", "lstripPy", "rstripPy"];
const CUTS = ["longueurPy", "prefixePy", "suffixePy"];

export const EXCLUDED_CALLS: readonly CallExclusion[] = [
  { file: /^apps\/core\/src\/memory\/magasin\.ts$/, functions: ["computeEntryId"], reason: "canonical-K8" },
  { file: /^apps\/core\/src\/context\/elagage\.ts$/, functions: ["userSuffixSig"], reason: "canonical-K9" },
  {
    file: /^packages\/sandbox\/src\/profils\.ts$/,
    functions: ["netcfgHash", "etiquetteDomaines"],
    reason: "canonical-K10-K11",
  },
  { file: /^apps\/core\/src\/memory\//, helpers: STRIPS, argCount: 1, reason: "memory-entry-text" },
  {
    file: /^apps\/core\/src\/loop\/chat-commun\.ts$/,
    functions: ["splitOrphanThinkClose", "extractThinking"],
    helpers: STRIPS,
    reason: "streamed-text-strip",
  },
  {
    file: /^apps\/core\/src\/loop\/tour-llm\.ts$/,
    functions: ["callLlm"],
    helpers: STRIPS,
    reason: "streamed-text-strip",
  },
  {
    file: /^apps\/core\/src\/loop\/texte-direct\.ts$/,
    functions: ["liveStreamRest", "partEmettable", "apres", "onToken", "flush", "prefixerDejaEmis"],
    reason: "streamed-text-units",
  },
  {
    file: /^apps\/core\/src\/loop\/flux-llm\.ts$/,
    functions: ["skipping", "resumeCutStream"],
    reason: "streamed-text-units",
  },
  {
    file: /^apps\/core\/src\/turn\/execution\.ts$/,
    functions: ["corpsWorker"],
    helpers: CUTS,
    reason: "suffix-room-units",
  },
  {
    file: /^apps\/core\/src\/loop\/orchestrateur\.ts$/,
    functions: ["runImpl"],
    helpers: CUTS,
    reason: "suffix-room-units",
  },
  {
    file: /^apps\/toolhost\/src\/mcp\/fs\/lecture\.ts$/,
    functions: ["coupeLigne", "porteLigneCoupee"],
    reason: "cut-line-guard",
  },
  {
    file: /^apps\/toolhost\/src\/mcp\/fs\/ecriture\.ts$/,
    functions: ["refusContenuElide"],
    reason: "cut-line-guard",
  },
  {
    file: /^apps\/core\/src\/llm\/reprises\.ts$/,
    functions: ["retryAfterSeconds"],
    helpers: ["maxPy", "minPy"],
    reason: "nan-prone",
  },
  {
    file: /^apps\/core\/src\/admin\/routes-config\.ts$/,
    functions: ["borneFlottant"],
    helpers: ["maxPy", "minPy"],
    reason: "nan-prone",
  },
  {
    file: /^apps\/core\/src\/voice\/config\.ts$/,
    functions: ["nombre"],
    helpers: ["maxPy", "minPy"],
    reason: "nan-prone",
  },
  {
    file: /^apps\/core\/src\/observability\/providers\/usage\.ts$/,
    functions: ["fmtTokens"],
    helpers: ["maxPy", "minPy"],
    reason: "nan-prone",
  },
  {
    file: /^apps\/core\/src\/skills\/bibliotheque\.ts$/,
    functions: ["preparerChamps", "slugFromSkillMd"],
    helpers: CUTS,
    reason: "skill-slug",
  },
  {
    file: /^apps\/core\/src\/skills\/outils\.ts$/,
    functions: ["skillSave"],
    helpers: CUTS,
    reason: "skill-slug",
  },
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
  const kinds = new Set<string>(["string", "number", "nonEmptyStringLiteral"]);
  return table.map((raw: unknown, i) => {
    const r = raw as Partial<ShimRule> | null;
    if (
      !r ||
      typeof r.helper !== "string" ||
      typeof r.to !== "string" ||
      !Array.isArray(r.args) ||
      !r.args.every((a) => kinds.has(a as string)) ||
      (r.rest !== undefined && !kinds.has(r.rest)) ||
      (r.imports !== undefined &&
        !(Array.isArray(r.imports) && r.imports.every((n) => typeof n === "string")))
    )
      throw new Error(`rule ${i}: {helper, args, to} expected`);
    return r as ShimRule;
  });
}

export function isExcluded(relPath: string): boolean {
  return EXCLUDED.some((re) => re.test(relPath));
}

/** Where a path is counted in the report: a package, an app, or a core feature folder. */
export function componentOf(rel: string): string {
  const p = rel.split("/");
  if (p[0] === "packages" || (p[0] === "apps" && p[1] !== "core")) return `${p[0]}/${p[1]}`;
  if (p[0] === "apps")
    return p[2] === "src"
      ? p.length > 4
        ? `apps/core/${p[3]}`
        : "apps/core/(root files)"
      : `apps/core/${p[2]}`;
  return p[0] ?? ".";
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

/** One counted call: the helper and `rewritten` or the reason it was left. */
type Count = readonly [helper: string, key: string];

interface Ctx {
  readonly ts: typeof TS;
  readonly checker: TS.TypeChecker;
  readonly rules: ReadonlyMap<string, readonly ShimRule[]>;
  readonly root: string;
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
  const type = ctx.checker.getTypeAtLocation(arg);
  if (kind !== "nonEmptyStringLiteral") return typeProblem(ctx, type, kind);
  const p = typeProblem(ctx, type, "string");
  if (p) return p;
  const flat: TS.Type[] = type.isUnion() ? type.types : [type];
  return flat.every((t) => t.isStringLiteral() && t.value !== "") ? null : "non-literal-arg";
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

/** True when `text`, as an expression, can take `.member` or a unary minus in front without parentheses (decided on the rendered text, after nested rewrites). */
function isPrimaryText(ts: typeof TS, text: string): boolean {
  const sf = ts.createSourceFile("expr.ts", `const _ = ${text};`, ts.ScriptTarget.Latest, false);
  const st = sf.statements[0];
  const e = st && ts.isVariableStatement(st) ? st.declarationList.declarations[0]?.initializer : undefined;
  return (
    e !== undefined &&
    (ts.isIdentifier(e) ||
      ts.isPropertyAccessExpression(e) ||
      ts.isElementAccessExpression(e) ||
      ts.isCallExpression(e) ||
      ts.isParenthesizedExpression(e) ||
      ts.isStringLiteral(e) ||
      ts.isNumericLiteral(e) ||
      ts.isNoSubstitutionTemplateLiteral(e) ||
      ts.isTemplateExpression(e) ||
      ts.isNonNullExpression(e) ||
      ts.isArrayLiteralExpression(e) ||
      e.kind === ts.SyntaxKind.ThisKeyword)
  );
}

/** Names of the functions around a node, innermost first. */
function enclosingFunctions(ts: typeof TS, node: TS.Node): string[] {
  const out: string[] = [];
  for (let n: TS.Node | undefined = node.parent; n; n = n.parent) {
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name) out.push(n.name.getText());
    else if (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) {
      const p = n.parent;
      if ((ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p)) && ts.isIdentifier(p.name))
        out.push(p.name.text);
    }
  }
  return out;
}

function exclusionReason(
  ts: typeof TS,
  rel: string,
  helper: string,
  call: TS.CallExpression,
  exclusions: readonly CallExclusion[],
): string | null {
  let around: string[] | null = null;
  for (const x of exclusions) {
    if (!x.file.test(rel)) continue;
    if (x.helpers && !x.helpers.includes(helper)) continue;
    if (x.argCount !== undefined && call.arguments.length !== x.argCount) continue;
    if (x.functions) {
      around ??= enclosingFunctions(ts, call);
      if (!around.some((f) => x.functions!.includes(f))) continue;
    }
    return `excluded:${x.reason}`;
  }
  return null;
}

/** The module the new helpers are imported from (the frontend imports subpaths only). */
function commonSpecifier(rel: string): string {
  return rel.startsWith("frontend/") ? "@elpis/common/text-slicing" : "@elpis/common";
}

interface FilePlan {
  readonly edits: Edit[];
  /** Local names of the shims whose calls were rewritten. */
  readonly rewrittenLocals: Set<string>;
  /** Names of @elpis/common the rewritten text uses. */
  readonly needs: Set<string>;
  readonly counts: Count[];
  /** The file holds a UTF-16 length next to a code point cut or index. */
  readonly mixedUnit: boolean;
}

/** Decides, call by call, what to rewrite in one source file. */
function planFile(
  ctx: Ctx,
  sf: TS.SourceFile,
  names: ReadonlySet<string>,
  rel: string,
  exclusions: readonly CallExclusion[],
): FilePlan {
  const { ts } = ctx;
  const plan: { -readonly [K in keyof FilePlan]: FilePlan[K] } = {
    edits: [],
    rewrittenLocals: new Set(),
    needs: new Set(),
    counts: [],
    mixedUnit: false,
  };
  const spec = commonSpecifier(rel);
  const aliasLocals = new Set<string>();
  const importedFromCommon = new Set<string>();
  for (const st of sf.statements)
    if (
      ts.isImportDeclaration(st) &&
      st.importClause?.namedBindings &&
      ts.isNamedImports(st.importClause.namedBindings)
    )
      for (const el of st.importClause.namedBindings.elements) {
        if (el.propertyName && names.has(el.propertyName.text)) aliasLocals.add(el.name.text);
        if (ts.isStringLiteral(st.moduleSpecifier) && st.moduleSpecifier.text === spec && !el.propertyName)
          importedFromCommon.add(el.name.text);
      }
  const identifiers = new Set<string>();
  const found: { call: TS.CallExpression; name: string }[] = [];
  const text = sf.text;

  const visit = (node: TS.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isIdentifier(node)) identifiers.add(node.text);
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const ref = ts.isIdentifier(callee)
        ? callee
        : ts.isPropertyAccessExpression(callee)
          ? callee.name
          : null;
      if (ref && (names.has(ref.text) || aliasLocals.has(ref.text))) {
        const name = shimName(ctx, ref, names);
        if (name) found.push({ call: node, name });
      }
    } else if (ts.isIdentifier(node) && (names.has(node.text) || aliasLocals.has(node.text))) {
      const parent = node.parent;
      const callee = ts.isCallExpression(parent) && parent.expression === node;
      const member = ts.isPropertyAccessExpression(parent) && parent.name === node;
      const memberCallee =
        member && ts.isCallExpression(parent.parent) && parent.parent.expression === parent;
      if (!callee && !memberCallee && !(ts.isPropertyAssignment(parent) && parent.name === node)) {
        const n = shimName(ctx, node, names);
        if (n) plan.counts.push([n, "value-not-called"]);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  const has = (n: string): boolean => found.some((f) => f.name === n);
  const variableCut = found.some((f) => {
    if (f.name !== "prefixePy" && f.name !== "suffixePy") return false;
    const arg = f.call.arguments[1];
    if (!arg) return false;
    const t = ctx.checker.getTypeAtLocation(arg);
    return !(t.isUnion() ? t.types : [t]).every((u) => u.isNumberLiteral());
  });
  plan.mixedUnit = has("longueurPy") && (has("findPy") || variableCut);

  const handle = (call: TS.CallExpression, name: string): void => {
    const left = (why: string): void => void plan.counts.push([name, why]);
    const candidates = ctx.rules.get(name);
    if (!candidates) return left("no-rule");
    const args = call.arguments;
    const rule = candidates.find((r) =>
      r.rest ? args.length >= r.args.length : args.length === r.args.length,
    );
    if (!rule) return left("arity");
    const why = exclusionReason(ts, rel, name, call, exclusions);
    if (why) return left(why);
    if (plan.mixedUnit && ["longueurPy", "prefixePy", "suffixePy"].includes(name))
      return left("mixed-unit-file");
    if (args.some((a) => ts.isSpreadElement(a))) return left("spread");
    if (call.typeArguments?.length) return left("type-arguments");
    const clash = (rule.imports ?? []).some((n) => identifiers.has(n) && !importedFromCommon.has(n));
    if (clash) return left("name-clash");
    let problem: string | null = null;
    for (const [i, a] of args.entries()) problem ??= argProblem(ctx, a, rule.args[i] ?? rule.rest!);
    if (problem) return left(problem);
    const start = call.getStart(sf);
    let outside = text.slice(start, call.getEnd());
    for (const [s, e] of args.map((a) => [a.getStart(sf), a.getEnd()] as const).reverse())
      outside = outside.slice(0, s - start) + outside.slice(e - start);
    if (/\/[/*]/.test(outside)) return left("comment-in-call");
    plan.edits.push({
      start,
      end: call.getEnd(),
      build: (inner) => {
        const argText = args.map((a) => inner(a.getStart(sf), a.getEnd()));
        if (rule.to === "{0}")
          return isSafeContext(ts, call) || isPrimaryText(ts, argText[0]!) ? argText[0]! : `(${argText[0]!})`;
        return rule.to
          .replaceAll("{*}", argText.join(", "))
          .replace(/(-?)\{(\d)\}(\.?)/g, (_m, neg: string, d: string, dot: string) => {
            const t = argText[Number(d)]!;
            return (neg || dot) && !isPrimaryText(ts, t) ? `${neg}(${t})${dot}` : `${neg}${t}${dot}`;
          });
      },
    });
    plan.counts.push([name, "rewritten"]);
    for (const n of rule.imports ?? []) plan.needs.add(n);
    if (ts.isIdentifier(call.expression)) plan.rewrittenLocals.add(call.expression.text);
  };
  for (const { call, name } of found) handle(call, name);
  return plan;
}

/** Adds the helpers a rewrite uses to the file's import from @elpis/common (a new import line when it has none). */
function addImports(
  ts: typeof TS,
  text: string,
  fileName: string,
  needs: ReadonlySet<string>,
  spec: string,
): string {
  if (!needs.size) return text;
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const imports = sf.statements.filter(ts.isImportDeclaration);
  for (const st of imports) {
    const nb = st.importClause?.namedBindings;
    if (!ts.isStringLiteral(st.moduleSpecifier) || st.moduleSpecifier.text !== spec) continue;
    if (st.importClause?.isTypeOnly || !nb || !ts.isNamedImports(nb)) continue;
    const have = new Set(nb.elements.map((e) => e.name.text));
    const names = [
      ...nb.elements.map((e) => e.getText(sf)),
      ...[...needs].filter((n) => !have.has(n)).sort(),
    ];
    return text.slice(0, nb.getStart(sf)) + `{ ${names.join(", ")} }` + text.slice(nb.getEnd());
  }
  const line = `import { ${[...needs].sort().join(", ")} } from "${spec}";\n`;
  const last = imports[imports.length - 1];
  if (last) {
    let end = last.getEnd();
    if (text[end] === "\n") end++;
    return text.slice(0, end) + line + text.slice(end);
  }
  const at = sf.statements[0]?.getStart(sf) ?? 0;
  return text.slice(0, at) + line + text.slice(at);
}

/** Removes from the named imports the shims that are no longer referenced (and the whole import when nothing is left). */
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
    const keep: string[] = [];
    let changed = false;
    for (const el of nb.elements) {
      if (plan.rewrittenLocals.has(el.name.text) && !used.has(el.name.text)) {
        changed = true;
        continue;
      }
      keep.push(el.getText(sf));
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

function programFor(
  ts: typeof TS,
  roots: string[],
  options: TS.CompilerOptions,
  host?: TS.CompilerHost,
): TS.Program {
  return ts.createProgram({
    rootNames: roots,
    options: { ...options, noEmit: true },
    ...(host ? { host } : {}),
  });
}

const describe = (ts: typeof TS, d: TS.Diagnostic, root: string): string => {
  const pos = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start) : null;
  const where = d.file ? `${relative(root, d.file.fileName)}:${pos ? pos.line + 1 : 0}` : "";
  return `${where} TS${d.code}: ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`;
};

interface Candidate {
  readonly file: string;
  readonly text: string;
  readonly before: string[];
}

/** Diagnostics the would-be files have and the current ones do not (compared without positions), computed with the new texts held in memory. */
function newDiagnostics(
  ts: typeof TS,
  root: string,
  options: TS.CompilerOptions,
  candidates: readonly Candidate[],
): Map<string, string[]> {
  const overrides = new Map(candidates.map((c) => [resolve(root, c.file), c.text]));
  const host = ts.createCompilerHost({ ...options, noEmit: true }, true);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (name, languageVersionOrOptions, onError, shouldCreate) => {
    const text = overrides.get(resolve(name));
    return text === undefined
      ? getSourceFile(name, languageVersionOrOptions, onError, shouldCreate)
      : ts.createSourceFile(name, text, languageVersionOrOptions, true);
  };
  const readFile = host.readFile.bind(host);
  host.readFile = (name) => overrides.get(resolve(name)) ?? readFile(name);
  const program = programFor(ts, [...overrides.keys()], options, host);
  const out = new Map<string, string[]>();
  for (const c of candidates) {
    const sf = program.getSourceFile(join(root, c.file));
    const known = [...c.before];
    const fresh: string[] = [];
    if (!sf) fresh.push(`${c.file}: not part of the program`);
    else
      for (const d of [...program.getSyntacticDiagnostics(sf), ...program.getSemanticDiagnostics(sf)]) {
        const line = describe(ts, d, root);
        const key = line.replace(/^\S+ /, "");
        const idx = known.findIndex((k) => k.replace(/^\S+ /, "") === key);
        if (idx >= 0) known.splice(idx, 1);
        else fresh.push(line);
      }
    out.set(c.file, fresh);
  }
  return out;
}

function tally(t: Tally, key: string): void {
  if (key === "rewritten") t.rewritten++;
  else t.left[key] = (t.left[key] ?? 0) + 1;
}

/** Rewrites (or, with `dryRun`, only counts) the calls of the string helpers in the given files and folders; a file is written only when its new text adds no TypeScript diagnostic. */
export async function applyShims(opts: ShimOptions): Promise<ShimReport> {
  const ts = loadTypeScript();
  const root = realpathSync(opts.root);
  const rules = new Map<string, ShimRule[]>();
  for (const r of opts.rules) (rules.get(r.helper) ?? rules.set(r.helper, []).get(r.helper)!).push(r);
  const names = new Set([...HELPERS, ...rules.keys()]);
  const mention = new RegExp(`\\b(${[...names].join("|")})\\b`);
  const result: ShimReport = {
    helpers: {},
    components: {},
    files: {},
    excluded: [],
    mixedUnit: [],
    notes: [],
    diagnostics: [],
    dryRun: opts.dryRun === true,
  };
  const count = (file: string, helper: string, key: string): void => {
    tally((result.helpers[helper] ??= { rewritten: 0, left: {} }), key);
    tally((result.components[componentOf(file)] ??= { rewritten: 0, left: {}, files: 0 }), key);
  };
  const wantFormat = opts.format !== false && !opts.dryRun;
  const prettier = wantFormat ? await loadPrettier(root) : null;
  const files: string[] = [];
  for (const f of expand(root, opts.paths)) {
    const source = readFileSync(join(root, f), "utf8");
    if (!mention.test(source)) continue;
    if (isExcluded(f)) result.excluded.push(f);
    else if (f.endsWith(".vue")) result.notes.push(`${f}: .vue is not type-checked by this tool, left as is`);
    else files.push(f);
  }
  const cache = new Map<string, TS.CompilerOptions>();
  const groups = new Map<string, { options: TS.CompilerOptions; files: string[] }>();
  for (const f of files) {
    const { key, options } = optionsFor(ts, root, f, cache);
    (groups.get(key) ?? groups.set(key, { options, files: [] }).get(key)!).files.push(f);
  }
  const size = opts.batch ?? 40;
  for (const { options, files: group } of groups.values()) {
    for (let i = 0; i < group.length; i += size) {
      const batch = group.slice(i, i + size);
      const program = programFor(
        ts,
        batch.map((f) => join(root, f)),
        options,
      );
      const ctx: Ctx = { ts, rules, root, checker: program.getTypeChecker() };
      const pending: (Candidate & { plan: FilePlan })[] = [];
      for (const f of batch) {
        const sf = program.getSourceFile(join(root, f));
        if (!sf) {
          result.notes.push(`${f}: not part of the program`);
          continue;
        }
        const plan = planFile(ctx, sf, names, f, EXCLUDED_CALLS);
        if (plan.mixedUnit) result.mixedUnit.push(f);
        if (!plan.edits.length) {
          for (const [h, k] of plan.counts) count(f, h, k);
          continue;
        }
        plan.edits.sort((a, b) => a.start - b.start || b.end - a.end);
        let text = render(sf.text, plan.edits, 0, sf.text.length);
        text = fixImports(ts, addImports(ts, text, f, plan.needs, commonSpecifier(f)), plan, f);
        if (prettier) {
          if (await prettier.clean(join(root, f), sf.text)) text = await prettier.format(join(root, f), text);
          else result.notes.push(`${f}: not prettier-clean before the change, left unformatted`);
        }
        const before = program.getSemanticDiagnostics(sf).map((d) => describe(ts, d, root));
        pending.push({ file: f, text, before, plan });
      }
      if (!pending.length) continue;
      const fresh = newDiagnostics(ts, root, options, pending);
      for (const p of pending) {
        const bad = fresh.get(p.file) ?? [];
        for (const [h, k] of p.plan.counts)
          count(p.file, h, bad.length && k === "rewritten" ? "blocked-by-diagnostic" : k);
        if (bad.length) {
          result.diagnostics.push(...bad);
          continue;
        }
        result.files[p.file] = p.plan.edits.length;
        (result.components[componentOf(p.file)] ??= { rewritten: 0, left: {}, files: 0 }).files++;
        if (!opts.dryRun) writeFileSync(join(root, p.file), p.text);
      }
    }
  }
  result.mixedUnit.sort();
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

const reasons = (left: Record<string, number>): string =>
  Object.entries(left)
    .sort(([, a], [, b]) => b - a)
    .map(([k, n]) => `${k}=${n}`)
    .join(" ");
const sum = (left: Record<string, number>): number => Object.values(left).reduce((x, y) => x + y, 0);

/** Per-helper lines, per-component lines and the totals of a report. */
export function formatReport(r: ShimReport): string {
  const verb = r.dryRun ? "rewritable" : "rewritten";
  const lines: string[] = [];
  let rewritten = 0;
  let left = 0;
  for (const [name, h] of Object.entries(r.helpers).sort(([a], [b]) => a.localeCompare(b))) {
    rewritten += h.rewritten;
    left += sum(h.left);
    lines.push(
      `${name}: ${verb} ${h.rewritten}, left ${sum(h.left)}${h.left ? ` (${reasons(h.left)})` : ""}`,
    );
  }
  lines.push(`TOTAL: ${verb} ${rewritten}, left ${left}, files ${Object.keys(r.files).length}`);
  lines.push("", "PER COMPONENT (calls, left with reasons, files touched)");
  for (const [c, t] of Object.entries(r.components).sort(([a], [b]) => a.localeCompare(b)))
    lines.push(
      `${c}: ${verb} ${t.rewritten}, left ${sum(t.left)}, files ${t.files}${sum(t.left) ? ` (${reasons(t.left)})` : ""}`,
    );
  lines.push("", `MIXED-UNIT FILES (${r.mixedUnit.length})`);
  for (const f of r.mixedUnit) lines.push(`MIXED ${f}`);
  for (const f of r.excluded) lines.push(`EXCLUDED ${f}`);
  for (const n of r.notes) lines.push(`NOTE ${n}`);
  for (const d of r.diagnostics) lines.push(`DIAGNOSTIC ${d}`);
  return lines.join("\n");
}

async function main(args: string[]): Promise<number> {
  try {
    const flagsWithValue = ["--root", "--rules", "--batch"];
    const value = (flag: string): string | undefined =>
      args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
    const paths = args.filter((a, i) => !a.startsWith("--") && !flagsWithValue.includes(args[i - 1] ?? ""));
    if (!paths.length)
      throw new Error(
        "usage: shims.mts [--root <dir>] [--rules <file>] [--dry-run] [--json] [--batch <n>] <file|folder>…",
      );
    const root = value("--root") ?? process.cwd();
    const rulesFile =
      value("--rules") ?? join(dirname(import.meta.filename), "tables", "4.3-shim-rules.json");
    const batch = value("--batch");
    const r = await applyShims({
      root,
      paths,
      rules: validateRules(JSON.parse(readFileSync(rulesFile, "utf8")) as unknown),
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
