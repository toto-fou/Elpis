#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/** tools/codemod/shims.mts — temporary tooling, deleted with tools/codemod/ at the end of phase 4 (when no call of these helpers is left): replace calls to the Python-emulation helpers of @elpis/common (strings, coercions, dict access) by their native form, only where the TypeScript checker proves the static argument types the rule needs. Usage: `node tools/codemod/shims.mts [--root <dir>] [--rules <file>] [--dry-run] [--json] [--calls] [--batch <n>] <file|folder>…`. */
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import type * as TS from "typescript";

/**
 * What a rule demands of one argument: its static type (`...OrNullish`: the same plus `undefined` and `null`; `array`:
 * `T[]` or `readonly T[]` with `T` not `any`; `dict`: a plain-object type with a string index signature of `unknown`), a non-empty string literal type (`nonEmptyStringLiteral`), a string
 * literal in the source that is a safe object key (`safeKeyLiteral`), or nothing at all (`anything`).
 */
export type ArgKind =
  | "string"
  | "number"
  | "nonEmptyStringLiteral"
  | "boolean"
  | "booleanOrNullish"
  | "stringOrNullish"
  | "numberOrNullish"
  | "array"
  | "dict"
  | "safeKeyLiteral"
  | "anything";

const ARG_KINDS: readonly ArgKind[] = [
  "string",
  "number",
  "nonEmptyStringLiteral",
  "boolean",
  "booleanOrNullish",
  "stringOrNullish",
  "numberOrNullish",
  "array",
  "dict",
  "safeKeyLiteral",
  "anything",
];

export interface ShimRule {
  readonly helper: string;
  /** Positional argument kinds; the call must have exactly this many arguments, plus any number of `rest` ones. Several rules may share a helper when their arities differ. */
  readonly args: readonly ArgKind[];
  readonly rest?: ArgKind;
  /**
   * Replacement text: `{0}`, `{1}` are arguments, `{*}` all of them joined by ", ". `{0:p}` is an argument used as an
   * operand or receiver (parenthesised unless primary, optional chains included); `{1:member}` is the string-literal
   * argument as a member access (`.name`, or `["name"]` when it is not an identifier or the project forbids dot access
   * on index signatures).
   */
  readonly to: string;
  /** Replacement used instead of `to` when the call is the test of an `if`/`while`/`?:`/`!`/`&&`/`||` that is itself a test. */
  readonly toTest?: string;
  /** `value`: the call result is used, a call that is a whole statement is left (a bare expression there fails the lint); `statement`: only a whole statement; absent: anywhere. */
  readonly where?: "value" | "statement";
  /** Arguments (by index) the replacement evaluates later or less often: they must be a name or a literal. */
  readonly pureArgs?: readonly number[];
  /** Type parameters and `{}` are refused, nullish members are told apart (the 4.4 rules). */
  readonly strictTypes?: boolean;
  /**
   * `fresh`: the receiver (first argument) must be a local variable initialised with an object literal in the same
   * function that has not escaped before the call, so that no Python key-order register can exist on it.
   */
  readonly receiver?: "fresh";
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
  /** With `listCalls`: one line `file:line helper outcome` per counted call. */
  calls?: string[];
  /** Rewritten calls per rule (`helper(arg kinds)`), then per component. */
  readonly rules: Record<string, Record<string, number>>;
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
  /** Fill `calls` of the report. */
  readonly listCalls?: boolean;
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
/** The coercion and dict-access helpers of step 4.4 (counted as "no-rule" when a table gives a rule for one of them). */
export const COERCIONS: readonly string[] = (
  "veritePy ouPy texteOu texteNet nonVidePy intPy floatPy entierOuNulPy estEntierPy " +
  "getPy getOu lire poserCle exigerDict dictPy copieDict mettreAJourPy inPy contientPy itemPy " +
  "iterPy iterExige copieProfondePy cleHashPy nomTypePy"
).split(" ");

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
    functions: ["liveStreamRest", "partEmettable", "onToken", "flush", "prefixerDejaEmis"],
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
  // K13: exact-integer values of the sandbox agent (size, mtime_ns, ino) and the ETag computed from them.
  {
    file: /^packages\/fichiers\/src\/agent\.ts$/,
    functions: ["objetJson", "entierBorne", "entreeValide"],
    helpers: COERCIONS,
    reason: "canonical-K13",
  },
  {
    file: /^apps\/toolhost\/src\/reponse-agent\.ts$/,
    functions: ["etagAgent", "mtimeS", "entier", "entierPy", "reponseAgent"],
    helpers: COERCIONS,
    reason: "canonical-K13",
  },
  {
    file: /^packages\/fichiers\/src\/ecritures\.ts$/,
    functions: ["sandboxStatMtime"],
    helpers: COERCIONS,
    reason: "canonical-K13",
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
  const kinds = new Set<string>(ARG_KINDS);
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
        !(Array.isArray(r.imports) && r.imports.every((n) => typeof n === "string"))) ||
      (r.toTest !== undefined && typeof r.toTest !== "string") ||
      (r.where !== undefined && r.where !== "value" && r.where !== "statement") ||
      (r.pureArgs !== undefined &&
        !(Array.isArray(r.pureArgs) && r.pureArgs.every((n) => Number.isInteger(n)))) ||
      (r.receiver !== undefined && r.receiver !== "fresh")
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

/** One counted call: the helper, `rewritten` or the reason it was left, and the id of the rule that rewrote it. */
type Count = readonly [helper: string, key: string, rule?: string, line?: number];

const ruleId = (r: ShimRule): string =>
  `${r.helper}(${[...r.args, ...(r.rest ? [`...${r.rest}`] : [])].join(", ")})`;

interface Ctx {
  readonly ts: typeof TS;
  readonly checker: TS.TypeChecker;
  readonly rules: ReadonlyMap<string, readonly ShimRule[]>;
  readonly root: string;
  readonly options: TS.CompilerOptions;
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

/** `.name`, or `["name"]` when the key is not an identifier or the project forbids dot access on index signatures. */
function memberText(ctx: Ctx, key: TS.Expression): string {
  const name = (key as TS.StringLiteralLike).text;
  return /^[A-Za-z_$][\w$]*$/.test(name) && !ctx.options.noPropertyAccessFromIndexSignature
    ? `.${name}`
    : `[${JSON.stringify(name)}]`;
}

function realpathSafe(ts: typeof TS, f: string): string {
  return ts.sys.realpath?.(f) ?? f;
}

/**
 * Why a type is not exactly what a kind needs, or null when it is. `strict` (the 4.4 rules): a type parameter is
 * refused (otherwise its constraint is read) and the object kinds `array` and `dict` are known.
 */
function typeProblem(ctx: Ctx, type: TS.Type, kind: ArgKind, strict: boolean): string | null {
  const { ts, checker } = ctx;
  const F = ts.TypeFlags;
  const flat: readonly TS.Type[] = type.isUnion() ? type.types : [type];
  const nullable = kind.endsWith("OrNullish");
  const base = kind.replace("OrNullish", "");
  const wanted =
    base === "string"
      ? F.StringLike
      : base === "number"
        ? F.NumberLike
        : base === "boolean"
          ? F.BooleanLike
          : 0;
  const rest: TS.Type[] = [];
  for (const raw of flat) {
    let t = raw;
    if (t.flags & F.Any) return "any";
    if (t.flags & F.Unknown) return "unknown";
    if (t.flags & F.Never) return "never";
    if (t.flags & (strict ? F.InstantiableNonPrimitive : F.TypeParameter)) {
      if (strict) return "type-parameter";
      const c = checker.getBaseConstraintOfType(t);
      if (!c || c.flags & (F.Any | F.Unknown)) return "unconstrained-generic";
      t = c;
    }
    if (t.flags & (F.Undefined | F.Null | F.Void)) {
      if (nullable && t.flags & (F.Undefined | F.Null)) continue;
      return flat.length > 1 ? "union-with-undefined" : "type-undefined";
    }
    if (wanted) {
      if (t.flags & wanted) continue;
      if (t.flags & F.Intersection && (t as TS.IntersectionType).types.some((m) => m.flags & wanted))
        continue;
      return flat.length > 1 ? "union-type" : `type-${checker.typeToString(raw)}`;
    }
    rest.push(t);
  }
  if (wanted) return flat.every((t) => t.flags & (F.Undefined | F.Null)) ? "type-undefined" : null;
  if (rest.length !== 1) return "union-type";
  const t = rest[0]!;
  if (base === "array") {
    if (!checker.isArrayType(t)) return `type-${checker.typeToString(t)}`;
    const element = checker.getTypeArguments(t as TS.TypeReference)[0];
    return !element || element.flags & F.Any ? "any-array" : null;
  }
  if (base === "dict") {
    if ((t.symbol?.flags ?? 0) & ts.SymbolFlags.Class) return "class-instance";
    if (!(t.flags & F.Object) || checker.isArrayType(t)) return `type-${checker.typeToString(t)}`;
    const indexed = checker
      .getIndexInfosOfType(t)
      .some((i) => i.keyType.flags & F.String && i.type.flags & F.Unknown);
    return indexed && t.getCallSignatures().length === 0 ? null : `type-${checker.typeToString(t)}`;
  }
  return `kind-${kind}`;
}

/** True when the expression contains a type assertion, `as` cast or non-null assertion: its static type is then a claim, not a proof. */
function hasAssertion(ts: typeof TS, e: TS.Node): boolean {
  if (ts.isAsExpression(e) || ts.isTypeAssertionExpression(e) || ts.isNonNullExpression(e)) return true;
  return ts.forEachChild(e, (c) => (hasAssertion(ts, c) ? true : undefined)) ?? false;
}

/** Why an argument does not satisfy a kind, or null when it does. */
function argProblem(ctx: Ctx, arg: TS.Expression, kind: ArgKind, strict: boolean): string | null {
  if (kind === "anything") return null;
  if (kind === "safeKeyLiteral") {
    if (!ctx.ts.isStringLiteralLike(arg)) return "dynamic-key";
    if (arg.text === "__proto__") return "proto-key";
    // A member of Object.prototype gives the property its inherited type (`d.constructor` is a Function): the assignment would not compile.
    if (arg.text in Object.prototype) return "prototype-member-key";
    return /^[0-9]+$/.test(arg.text) ? "integer-like-key" : null;
  }
  if (strict && hasAssertion(ctx.ts, arg)) return "asserted-type";
  const type = ctx.checker.getTypeAtLocation(arg);
  if (kind !== "nonEmptyStringLiteral") return typeProblem(ctx, type, kind, strict);
  const p = typeProblem(ctx, type, "string", strict);
  if (p) return p;
  const flat: readonly TS.Type[] = type.isUnion() ? type.types : [type];
  return flat.every((t) => t.isStringLiteral() && t.value !== "") ? null : "non-literal-arg";
}

/** Loose positions: the text of a call can be put there without parentheses, unless it is a comma, assignment, arrow or conditional (the rules never emit one in a value position). */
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
    ((ts.isIfStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p)) && p.expression === call) ||
    (ts.isForStatement(p) && p.condition === call) ||
    (ts.isArrowFunction(p) && p.body === call)
  );
}

/** True when only the truthiness of the call result is used: the test of an `if`/`while`/`do`/`for`/`?:`, a `!` operand, or an operand of `&&`/`||` that is itself such a test. */
function isTestPosition(ts: typeof TS, call: TS.Expression): boolean {
  let n: TS.Node = call;
  for (;;) {
    const p: TS.Node = n.parent;
    if (ts.isParenthesizedExpression(p)) n = p;
    else if (
      ts.isBinaryExpression(p) &&
      [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken].includes(p.operatorToken.kind)
    )
      n = p;
    else if (ts.isPrefixUnaryExpression(p)) return p.operator === ts.SyntaxKind.ExclamationToken;
    else if (ts.isIfStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p)) return p.expression === n;
    else if (ts.isForStatement(p)) return p.condition === n;
    else if (ts.isConditionalExpression(p)) return p.condition === n;
    else return false;
  }
}

/** A comparison needs no parentheses as an operand of `&&`, `||`, `??` or as the condition of `?:`. */
function isComparisonIn(ts: typeof TS, call: TS.CallExpression, text: string): boolean {
  const K = ts.SyntaxKind;
  const e = parseExpression(ts, text);
  const comparison =
    e !== undefined &&
    ts.isBinaryExpression(e) &&
    [K.EqualsEqualsEqualsToken, K.ExclamationEqualsEqualsToken, K.GreaterThanToken, K.LessThanToken].includes(
      e.operatorToken.kind,
    );
  const p = call.parent;
  return (
    comparison &&
    ((ts.isBinaryExpression(p) &&
      [K.AmpersandAmpersandToken, K.BarBarToken, K.QuestionQuestionToken].includes(p.operatorToken.kind)) ||
      (ts.isConditionalExpression(p) && p.condition === call))
  );
}

/** True for a name or a literal: evaluating it later or not at all cannot be seen (a member read could run a getter). */
function isPure(ts: typeof TS, e: TS.Node): boolean {
  const K = ts.SyntaxKind;
  if (ts.isParenthesizedExpression(e)) return isPure(ts, e.expression);
  return (
    ts.isIdentifier(e) ||
    ts.isStringLiteralLike(e) ||
    ts.isNumericLiteral(e) ||
    [K.ThisKeyword, K.TrueKeyword, K.FalseKeyword, K.NullKeyword].includes(e.kind)
  );
}

/** The text parsed as an expression, or undefined. */
function parseExpression(ts: typeof TS, text: string): TS.Expression | undefined {
  const sf = ts.createSourceFile("expr.ts", `const _ = ${text};`, ts.ScriptTarget.Latest, false);
  const st = sf.statements[0];
  return st && ts.isVariableStatement(st) ? st.declarationList.declarations[0]?.initializer : undefined;
}

/** True when `text`, as an expression, can take `.member` or a unary minus in front without parentheses (decided on the rendered text, after nested rewrites). */
function isPrimaryText(ts: typeof TS, text: string): boolean {
  const e = parseExpression(ts, text);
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

/** Primary, and not an optional chain (`(a?.b).c` and `a?.b.c` differ when `a` is nullish). */
function isOperandText(ts: typeof TS, text: string): boolean {
  const e = parseExpression(ts, text);
  return isPrimaryText(ts, text) && !(e && e.flags & ts.NodeFlags.OptionalChain);
}

/** The name a function is known by (declaration, method, or arrow or function expression bound to a variable or property), or undefined. */
function functionName(ts: typeof TS, n: TS.Node): string | undefined {
  if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name) return n.name.getText();
  if (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) {
    const p = n.parent;
    if ((ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p)) && ts.isIdentifier(p.name))
      return p.name.text;
  }
  return undefined;
}

/** Names of the functions around a node, innermost first. */
function enclosingFunctions(ts: typeof TS, node: TS.Node): string[] {
  const out: string[] = [];
  for (let n: TS.Node | undefined = node.parent; n; n = n.parent) {
    const name = functionName(ts, n);
    if (name !== undefined) out.push(name);
  }
  return out;
}

/** Every function name of a file, as the exclusions know them. */
function definedFunctions(ts: typeof TS, sf: TS.SourceFile): Set<string> {
  const out = new Set<string>();
  const walk = (n: TS.Node): void => {
    const name = functionName(ts, n);
    if (name !== undefined) out.add(name);
    ts.forEachChild(n, walk);
  };
  walk(sf);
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

/** A call whose receiver is a local variable initialised with an object literal. */
interface FreshReceiver {
  readonly symbol: TS.Symbol;
  readonly declaration: TS.VariableDeclaration;
  readonly scope: TS.Node;
}
interface FreshCall {
  readonly call: TS.CallExpression;
  readonly receiver: FreshReceiver;
  readonly emit: () => void;
  readonly left: (why: string) => void;
}

/** The function (or file, or static block) a node belongs to. */
function scopeOf(ts: typeof TS, node: TS.Node): TS.Node | undefined {
  for (let n: TS.Node | undefined = node.parent; n; n = n.parent)
    if (ts.isFunctionLike(n) || ts.isSourceFile(n) || ts.isClassStaticBlockDeclaration(n)) return n;
  return undefined;
}

/** The receiver as a fresh local object: `const d = {...}` in the same function as the call (not exported, no methods or accessors), or why not. */
function freshReceiver(ctx: Ctx, id: TS.Expression): FreshReceiver | string {
  const { ts, checker } = ctx;
  const no = "receiver-not-local-literal";
  if (!ts.isIdentifier(id)) return no;
  const symbol = checker.getSymbolAtLocation(id);
  const declaration = symbol?.valueDeclaration;
  if (!symbol || !declaration || !ts.isVariableDeclaration(declaration) || !declaration.initializer)
    return no;
  if (
    !ts.isIdentifier(declaration.name) ||
    ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Export
  )
    return no;
  let init: TS.Expression = declaration.initializer;
  while (ts.isParenthesizedExpression(init)) init = init.expression;
  if (!ts.isObjectLiteralExpression(init)) return no;
  if (init.properties.some((m) => ts.isMethodDeclaration(m) || ts.isAccessor(m))) return no;
  const scope = scopeOf(ts, declaration);
  return scope && scope === scopeOf(ts, id) ? { symbol, declaration, scope } : no;
}

/**
 * True when no Python key-order register (ordre.ts) can exist on the receiver at the call: every earlier reference to
 * the object (and every one in a loop that holds the call but not the declaration, and every one in a nested function)
 * is a property read, a plain property assignment, or the receiver of another call that is rewritten too. A register
 * is only made by a helper that was given the object, so an object that never left this function has none.
 */
function isFresh(
  ctx: Ctx,
  sf: TS.SourceFile,
  f: FreshCall,
  kept: ReadonlySet<TS.CallExpression>,
  cache: Map<TS.Symbol, TS.Identifier[]>,
): boolean {
  const { ts, checker } = ctx;
  const { symbol, declaration, scope } = f.receiver;
  let refs = cache.get(symbol);
  if (!refs) {
    refs = [];
    const found = refs;
    const walk = (n: TS.Node): void => {
      if (ts.isIdentifier(n) && n.text === symbol.name && n !== declaration.name) {
        const shorthand = ts.isShorthandPropertyAssignment(n.parent) && n.parent.name === n;
        const sym = shorthand
          ? checker.getShorthandAssignmentValueSymbol(n.parent)
          : checker.getSymbolAtLocation(n);
        if (sym === symbol) found.push(n);
      }
      ts.forEachChild(n, walk);
    };
    walk(scope);
    cache.set(symbol, refs);
  }
  const at = f.call.getStart(sf);
  const loops: TS.Node[] = [];
  for (let n: TS.Node = f.call; n !== scope && n.parent; n = n.parent)
    if (ts.isIterationStatement(n, false) && !(n.pos <= declaration.pos && declaration.end <= n.end))
      loops.push(n);
  const allowed = (r: TS.Identifier): boolean => {
    if (scopeOf(ts, r) !== scope) return false;
    const p = r.parent;
    if (ts.isCallExpression(p) && p.arguments[0] === r) return kept.has(p);
    if ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === r) {
      const q = p.parent;
      if (ts.isBinaryExpression(q) && q.left === p) return q.operatorToken.kind === ts.SyntaxKind.EqualsToken;
      if (ts.isDeleteExpression(q) || ts.isPostfixUnaryExpression(q)) return false;
      if (ts.isPrefixUnaryExpression(q))
        return q.operator !== ts.SyntaxKind.PlusPlusToken && q.operator !== ts.SyntaxKind.MinusMinusToken;
      return !(ts.isCallExpression(q) && q.expression === p);
    }
    return false;
  };
  return refs.every((r) => {
    if (r === f.call.arguments[0]) return true;
    const relevant =
      scopeOf(ts, r) !== scope || r.getStart(sf) < at || loops.some((l) => l.pos <= r.pos && r.end <= l.end);
    return !relevant || allowed(r);
  });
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
  for (const x of exclusions) {
    if (!x.functions || !x.file.test(rel)) continue;
    const defined = definedFunctions(ts, sf);
    for (const name of x.functions)
      if (!defined.has(name))
        throw new Error(
          `exclusion "${x.reason}" names the function ${name}, which ${rel} does not define: it was renamed or moved, and its guard would silently stop working`,
        );
  }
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
        if (n)
          plan.counts.push([
            n,
            "value-not-called",
            undefined,
            sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
          ]);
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

  // Calls whose receiver must be a fresh local object (rule.receiver "fresh"), decided together once all are known.
  const fresh: FreshCall[] = [];
  const refsCache = new Map<TS.Symbol, TS.Identifier[]>();
  const localLiteral = (id: TS.Expression): FreshReceiver | string => freshReceiver(ctx, id);
  const settleFresh = (): void => {
    const kept = new Set(fresh.map((f) => f.call));
    for (let changed = true; changed;) {
      changed = false;
      for (const f of fresh)
        if (kept.has(f.call) && !isFresh(ctx, sf, f, kept, refsCache)) {
          kept.delete(f.call);
          changed = true;
        }
    }
    for (const f of fresh)
      if (kept.has(f.call)) f.emit();
      else f.left("receiver-not-fresh");
  };

  const handle = (call: TS.CallExpression, name: string): void => {
    const left = (why: string): void =>
      void plan.counts.push([
        name,
        why,
        undefined,
        sf.getLineAndCharacterOfPosition(call.getStart(sf)).line + 1,
      ]);
    const candidates = ctx.rules.get(name);
    if (!candidates) return left("no-rule");
    const args = call.arguments;
    const sameArity = candidates.filter((r) =>
      r.rest ? args.length >= r.args.length : args.length === r.args.length,
    );
    if (!sameArity.length) return left("arity");
    const why = exclusionReason(ts, rel, name, call, exclusions);
    if (why) return left(why);
    if (plan.mixedUnit && ["longueurPy", "prefixePy", "suffixePy"].includes(name))
      return left("mixed-unit-file");
    if (args.some((a) => ts.isSpreadElement(a))) return left("spread");
    if (call.typeArguments?.length) return left("type-arguments");
    // The first rule of the table whose imports are free and whose argument kinds all hold; else the last one's problem.
    let rule: ShimRule | undefined;
    let lastProblem: string | null = null;
    for (const r of sameArity) {
      let problem: string | null = (r.imports ?? []).some(
        (n) => identifiers.has(n) && !importedFromCommon.has(n),
      )
        ? "name-clash"
        : null;
      if (!problem)
        for (const [i, a] of args.entries())
          problem ??= argProblem(ctx, a, r.args[i] ?? r.rest!, r.strictTypes === true);
      if (!problem) {
        rule = r;
        break;
      }
      lastProblem = problem;
    }
    if (!rule) return left(lastProblem ?? "no-rule");
    const discarded = ts.isExpressionStatement(call.parent);
    if (rule.where === "statement" && !discarded) return left("not-a-statement");
    if (rule.where === "value" && discarded) return left("discarded-result");
    if ((rule.pureArgs ?? []).some((i) => !isPure(ts, args[i]!))) return left("effectful-argument");
    const testPosition = rule.toTest !== undefined && isTestPosition(ts, call);
    if (
      testPosition &&
      args.some(
        (a) =>
          ts.isLiteralExpression(a) ||
          a.kind === ts.SyntaxKind.TrueKeyword ||
          a.kind === ts.SyntaxKind.FalseKeyword,
      )
    )
      return left("literal-test");
    const start = call.getStart(sf);
    let outside = text.slice(start, call.getEnd());
    for (const [s, e] of args.map((a) => [a.getStart(sf), a.getEnd()] as const).reverse())
      outside = outside.slice(0, s - start) + outside.slice(e - start);
    if (/\/[/*]/.test(outside)) return left("comment-in-call");
    const chosen = rule;
    const emit = (): void => {
      plan.edits.push({
        start,
        end: call.getEnd(),
        build: (inner) => {
          const argText = args.map((a) => inner(a.getStart(sf), a.getEnd()));
          const template = testPosition ? chosen.toTest! : chosen.to;
          if (template === "{0}")
            return isSafeContext(ts, call) || isPrimaryText(ts, argText[0]!)
              ? argText[0]!
              : `(${argText[0]!})`;
          const out = template
            .replaceAll("{*}", argText.join(", "))
            .replace(
              /(-?)\{(\d)(?::(p|member))?\}(\.?)/g,
              (_m, neg: string, d: string, form: string, dot: string) => {
                const i = Number(d);
                const t = argText[i]!;
                if (form === "member") return `${memberText(ctx, args[i]!)}${dot}`;
                if (form === "p") return `${isOperandText(ts, t) ? t : `(${t})`}${dot}`;
                return (neg || dot) && !isPrimaryText(ts, t) ? `${neg}(${t})${dot}` : `${neg}${t}${dot}`;
              },
            );
          return isSafeContext(ts, call) || isPrimaryText(ts, out) || isComparisonIn(ts, call, out)
            ? out
            : `(${out})`;
        },
      });
      plan.counts.push([
        name,
        "rewritten",
        ruleId(rule),
        sf.getLineAndCharacterOfPosition(call.getStart(sf)).line + 1,
      ]);
      for (const n of rule.imports ?? []) plan.needs.add(n);
      if (ts.isIdentifier(call.expression)) plan.rewrittenLocals.add(call.expression.text);
    };
    if (chosen.receiver !== "fresh") return emit();
    const receiver = localLiteral(args[0]!);
    if (typeof receiver === "string") return left(receiver);
    fresh.push({ call, receiver, emit, left });
  };
  for (const { call, name } of found) handle(call, name);
  settleFresh();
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
        if (!options.noUncheckedIndexedAccess)
          throw new Error(
            `${cfg}: noUncheckedIndexedAccess is off, an index read is typed without undefined`,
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
  const names = new Set([
    ...HELPERS,
    ...rules.keys(),
    ...([...rules.keys()].some((h) => COERCIONS.includes(h)) ? COERCIONS : []),
  ]);
  const mention = new RegExp(`\\b(${[...names].join("|")})\\b`);
  const result: ShimReport = {
    helpers: {},
    rules: {},
    components: {},
    files: {},
    excluded: [],
    mixedUnit: [],
    notes: [],
    diagnostics: [],
    dryRun: opts.dryRun === true,
  };
  const count = (file: string, helper: string, key: string, rule?: string, line?: number): void => {
    if (opts.listCalls && line !== undefined) (result.calls ??= []).push(`${file}:${line} ${helper} ${key}`);
    tally((result.helpers[helper] ??= { rewritten: 0, left: {} }), key);
    tally((result.components[componentOf(file)] ??= { rewritten: 0, left: {}, files: 0 }), key);
    if (rule && key === "rewritten") {
      const per = (result.rules[rule] ??= {});
      per[componentOf(file)] = (per[componentOf(file)] ?? 0) + 1;
    }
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
      const ctx: Ctx = { ts, rules, root, options, checker: program.getTypeChecker() };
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
          for (const [h, k, r, l] of plan.counts) count(f, h, k, r, l);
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
        for (const [h, k, r, l] of p.plan.counts)
          count(p.file, h, bad.length && k === "rewritten" ? "blocked-by-diagnostic" : k, r, l);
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
  const ruleLines = Object.entries(r.rules).sort(([a], [b]) => a.localeCompare(b));
  if (ruleLines.length) lines.push("", "PER RULE (calls, then per component)");
  for (const [id, per] of ruleLines)
    lines.push(
      `${id}: ${verb} ${sum(per)} (${Object.entries(per)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([c, n]) => `${c}=${n}`)
        .join(" ")})`,
    );
  lines.push("", "PER COMPONENT (calls, left with reasons, files touched)");
  for (const [c, t] of Object.entries(r.components).sort(([a], [b]) => a.localeCompare(b)))
    lines.push(
      `${c}: ${verb} ${t.rewritten}, left ${sum(t.left)}, files ${t.files}${sum(t.left) ? ` (${reasons(t.left)})` : ""}`,
    );
  lines.push("", `MIXED-UNIT FILES (${r.mixedUnit.length})`);
  for (const f of r.mixedUnit) lines.push(`MIXED ${f}`);
  for (const f of r.excluded) lines.push(`EXCLUDED ${f}`);
  for (const c of r.calls ?? []) lines.push(`CALL ${c}`);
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
        "usage: shims.mts [--root <dir>] [--rules <file>] [--dry-run] [--json] [--calls] [--batch <n>] <file|folder>…",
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
      listCalls: args.includes("--calls"),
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
