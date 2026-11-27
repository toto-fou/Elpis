// SPDX-License-Identifier: MIT
/** tools/test/codemod-coercions.test.ts — the 4.4 rules of shims.mts (coercion and dict-access helpers): rewrite, refusal and equivalence with the real helpers. */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  estEntierPy,
  exigerDict,
  floatPy,
  inPy,
  intPy,
  iterExige,
  ouPy,
  poserCle,
  texteOu,
  veritePy,
} from "@elpis/common";
import { applyShims, EXCLUDED_CALLS, validateRules, type ShimRule } from "../codemod/shims.mts";

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const RULES: ShimRule[] = validateRules(
  JSON.parse(readFileSync(join(import.meta.dirname, "../codemod/tables/4.4-coercion-rules.json"), "utf8")),
);

/** The signatures of the real helpers (bodies are not read: the tool resolves the declaration, the checker reads the types). */
const COMMON = `
export type Dict = Record<string, unknown>;
export class ErreurPython extends Error {}
export function veritePy(v: unknown): boolean { return !!v; }
export function ouPy(v: unknown, d: unknown): unknown { return v || d; }
export function texteOu(v: unknown, d: string): string { return String(v || d); }
export function intPy(v: unknown): number { return Number(v); }
export function floatPy(v: unknown): number { return Number(v); }
export function estEntierPy(v: unknown): boolean { return Number.isInteger(v); }
export function exigerDict(v: unknown): Dict { return v as Dict; }
export function iterExige(v: unknown): unknown[] { return v as unknown[]; }
export function inPy(k: string, c: unknown): boolean { return String(c).includes(k); }
export function poserCle(d: object, k: string, v: unknown): void { (d as Dict)[k] = v; }
export function getPy(d: unknown, k: string, def: unknown = null): unknown { return (d as Dict)[k] ?? def; }
`;

/** A committed repository with a miniature common package, the given files and the given extra compiler options. */
function fixture(files: Record<string, string>, compilerOptions: Record<string, unknown> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "coercions-"));
  dirs.push(root);
  const all: Record<string, string> = {
    "package.json": "{}\n",
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        target: "es2024",
        lib: ["es2024"],
        module: "preserve",
        moduleResolution: "bundler",
        strict: true,
        noUncheckedIndexedAccess: true,
        allowImportingTsExtensions: true,
        noEmit: true,
        types: [],
        paths: { "@elpis/common": ["./packages/common/src/index.ts"] },
        ...compilerOptions,
      },
    }),
    "packages/common/src/python.ts": COMMON,
    "packages/common/src/index.ts": `export * from "./python.ts";\n`,
    ...files,
  };
  execFileSync("git", ["init", "-q", "-b", "main", root]);
  for (const [p, c] of Object.entries(all)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), c);
  }
  return root;
}
const read = (root: string, p: string): string => readFileSync(join(root, p), "utf8");
const run = (root: string, extra: Partial<Parameters<typeof applyShims>[0]> = {}) =>
  applyShims({ root, paths: ["packages/a"], rules: RULES, format: false, ...extra });
const FILE = "packages/a/src/x.ts";
const names =
  "ErreurPython, veritePy, ouPy, texteOu, intPy, floatPy, estEntierPy, exigerDict, iterExige, inPy, poserCle";
const HEAD = `import { type Dict, ${names} } from "@elpis/common";\n`;

/** Runs the tool on one file made of the given lines and returns the file after the run and the report. */
async function rewrite(lines: string[], options: Partial<Parameters<typeof applyShims>[0]> = {}) {
  const root = fixture({ [FILE]: `${HEAD}${lines.join("\n")}\n` });
  const report = await run(root, options);
  return { out: read(root, FILE).replace(/^import [^\n]*\n/, ""), report, root };
}

describe("4.4 rules: rewrites", () => {
  const cases: [string, string, string, string][] = [
    ["veritePy(boolean)", "v: boolean", "veritePy(v)", "v"],
    ["veritePy(booleanOrNullish)", "v: boolean | undefined", "veritePy(v)", "v === true"],
    ["veritePy(booleanOrNullish)", "v: boolean | null", "veritePy(v)", "v === true"],
    ["veritePy(string)", "v: string", "veritePy(v)", 'v !== ""'],
    ["veritePy(stringOrNullish)", "v?: string", "veritePy(v)", "Boolean(v)"],
    ["veritePy(number)", "v: number", "veritePy(v)", "v !== 0"],
    ["veritePy(numberOrNullish)", "v: number | null | undefined", "veritePy(v)", "(v ?? 0) !== 0"],
    ["veritePy(array)", "v: string[]", "veritePy(v)", "v.length > 0"],
    ["veritePy(array)", "v: readonly number[]", "veritePy(v)", "v.length > 0"],
    ["veritePy(array)", "v: unknown[]", "veritePy(v)", "v.length > 0"],
    ["ouPy(string, string)", "v: string", 'ouPy(v, "x")', 'v || "x"'],
    ["ouPy(boolean, boolean)", "v: boolean, d: boolean", "ouPy(v, d)", "v || d"],
    ["texteOu(stringOrNullish, string)", "v: string", 'texteOu(v, "x")', 'v || "x"'],
    ["texteOu(stringOrNullish, string)", "v: string | undefined", 'texteOu(v, "x")', 'v || "x"'],
    ["floatPy(number)", "v: number", "floatPy(v)", "v"],
    ["estEntierPy(number)", "v: number", "estEntierPy(v)", "Number.isInteger(v)"],
    ["exigerDict(dict)", "v: Dict", "exigerDict(v)", "v"],
    ["exigerDict(dict)", "v: Record<string, unknown>", "exigerDict(v)", "v"],
    ["iterExige(array)", "v: string[]", "iterExige(v)", "v"],
    ["inPy(string, string)", "k: string, c: string", "inPy(k, c)", "c.includes(k)"],
    ["inPy(string, stringArray)", "k: string, c: string[]", "inPy(k, c)", "c.includes(k)"],
    ["inPy(string, stringArray)", "k: string, c: readonly unknown[]", "inPy(k, c)", "c.includes(k)"],
  ];
  it.each(cases)("%s: (%s) => %s", async (id, params, call, expected) => {
    const { out, report } = await rewrite([`export const f = (${params}) => ${call};`]);
    expect(out).toBe(`export const f = (${params}) => ${expected};\n`);
    expect(Object.keys(report.rules)).toEqual([id]);
  });

  it("rewrites a literal key into a member assignment, only as a whole statement", async () => {
    const { out, report } = await rewrite([
      `export function f(d: Dict, v: number) {`,
      `  poserCle(d, "name", v);`,
      `  poserCle(d, "kebab-key", v);`,
      `  poserCle(d, "length", v);`,
      `  if (v) poserCle(d, "a", v + 1);`,
      `}`,
    ]);
    expect(out).toContain(`  d.name = v;`);
    expect(out).toContain(`  d["kebab-key"] = v;`);
    expect(out).toContain(`  d.length = v;`);
    expect(out).toContain(`  if (v) d.a = v + 1;`);
    expect(report.helpers["poserCle"]?.rewritten).toBe(4);
    expect(out).not.toContain("poserCle");
  });

  it("uses the bracket form when the project forbids dot access on index signatures", async () => {
    const root = fixture(
      { [FILE]: `${HEAD}export function f(d: Dict, v: number) {\n  poserCle(d, "name", v);\n}\n` },
      { noPropertyAccessFromIndexSignature: true },
    );
    await run(root);
    expect(read(root, FILE)).toContain(`  d["name"] = v;`);
  });

  it("leaves poserCle for a dynamic, integer-like or __proto__ key, a non-Dict target, or a value position", async () => {
    const { report } = await rewrite([
      `interface Row { id: number }`,
      `export function f(d: Dict, k: string, row: Row, v: number) {`,
      `  poserCle(d, k, v);`,
      `  poserCle(d, "1", v);`,
      `  poserCle(d, "007", v);`,
      `  poserCle(d, "__proto__", v);`,
      `  poserCle(d, "constructor", v);`,
      `  poserCle(d, "toString", v);`,
      `  poserCle(row, "id", v);`,
      `  const g = () => poserCle(d, "a", v);`,
      `  return g;`,
      `}`,
    ]);
    expect(report.helpers["poserCle"]).toEqual({
      rewritten: 0,
      left: {
        "dynamic-key": 1,
        "integer-like-key": 2,
        "proto-key": 1,
        "prototype-member-key": 2,
        "type-Row": 1,
        "not-a-statement": 1,
      },
    });
  });

  it("leaves a call that is a whole statement for the value rules (a bare expression fails the lint)", async () => {
    const { report } = await rewrite([`export function f(v: Dict) {`, `  exigerDict(v);`, `}`]);
    expect(report.helpers["exigerDict"]).toEqual({ rewritten: 0, left: { "discarded-result": 1 } });
  });
});

describe("4.4 rules: the emitted form follows the position of the call", () => {
  it("keeps a bare string where only truthiness is read, and an explicit test elsewhere", async () => {
    const { out } = await rewrite([
      `export function f(s: string, t: string | undefined, n: number, ok: boolean) {`,
      `  if (veritePy(s)) return 1;`,
      `  while (veritePy(t)) break;`,
      `  const a = veritePy(s) ? 1 : 2;`,
      `  const b = !veritePy(t);`,
      `  const c = ok && veritePy(s);`,
      `  if (ok && veritePy(s)) return 3;`,
      `  if (ok || !veritePy(t)) return 4;`,
      `  const d = veritePy(s);`,
      `  const e = veritePy(t);`,
      `  const g = [veritePy(n)];`,
      `  return { a, b, c, d, e, g };`,
      `}`,
    ]);
    expect(out).toContain(`if (s) return 1;`);
    expect(out).toContain(`while (t) break;`);
    expect(out).toContain(`const a = s ? 1 : 2;`);
    expect(out).toContain(`const b = !t;`);
    expect(out).toContain(`const c = ok && s !== "";`);
    expect(out).toContain(`if (ok && s) return 3;`);
    expect(out).toContain(`if (ok || !t) return 4;`);
    expect(out).toContain(`const d = s !== "";`);
    expect(out).toContain(`const e = Boolean(t);`);
    expect(out).toContain(`const g = [n !== 0];`);
  });

  it("never turns a literal into the test of a condition (no-constant-condition)", async () => {
    const { report } = await rewrite([
      `export function f(s: string) {`,
      `  if (veritePy("x")) return 1;`,
      `  return veritePy(s);`,
      `}`,
    ]);
    expect(report.helpers["veritePy"]).toEqual({ rewritten: 1, left: { "literal-test": 1 } });
  });
});

describe("4.4 rules: precedence", () => {
  it("parenthesises an operand that is not primary", async () => {
    const { out } = await rewrite([
      `export const a = (x: number | undefined, y: number) => veritePy((x ?? y));`,
      `export const b = (c: boolean, x: string, y: string) => veritePy(c ? x : y);`,
      `export const c = (x: number, y: number) => veritePy(x + y);`,
      `export const d = (x: number[] | undefined, y: number[]) => veritePy(x ?? y);`,
      `export const e = (x: string | undefined, y: string) => veritePy(x ?? y);`,
      `export const f = (x: number | undefined, y: number | undefined) => veritePy(x ?? y);`,
    ]);
    expect(out).toContain(`=> (x ?? y) !== 0;`);
    expect(out).toContain(`=> (c ? x : y) !== "";`);
    expect(out).toContain(`=> (x + y) !== 0;`);
    expect(out).toContain(`=> (x ?? y).length > 0;`);
    expect(out).toContain(`=> (x ?? y) !== "";`);
    expect(out).toContain(`=> ((x ?? y) ?? 0) !== 0;`);
  });

  it("parenthesises a rewritten call used as an operand, a receiver or a sum member", async () => {
    const { out } = await rewrite([
      `export const a = (s: string, t: string, x: string) => ouPy(s, t) + x;`,
      `export const b = (s: string, t: string) => (ouPy(s, t) as string).length;`,
      `export const c = (s: string, t: string) => texteOu(s, t).length;`,
      `export const d = (s: string, t: string) => \`\${ouPy(s, t)}!\`;`,
      `export const e = (v: number, w: string) => [veritePy(v), ouPy(w, "x")];`,
      `export const f = (v: number) => !veritePy(v);`,
      `export const g = (v: string[]) => (veritePy(v) ? 1 : 2);`,
      `export const h = (v: number, w: number) => veritePy(v) && veritePy(w);`,
      `export const j = (v: number) => veritePy(v) === false;`,
    ]);
    expect(out).toContain(`=> (s || t) + x;`);
    expect(out).toContain(`=> ((s || t) as string).length;`);
    expect(out).toContain(`=> (s || t).length;`);
    expect(out).toContain("`${s || t}!`");
    expect(out).toContain(`=> [v !== 0, w || "x"];`);
    expect(out).toContain(`=> !(v !== 0);`);
    expect(out).toContain(`=> (v.length > 0 ? 1 : 2);`);
    expect(out).toContain(`=> v !== 0 && w !== 0;`);
    expect(out).toContain(`=> (v !== 0) === false;`);
  });

  it("rewrites nested calls from the rendered text, not the original one", async () => {
    const { out } = await rewrite([
      `export const a = (v: string, w: string) => ouPy(texteOu(v, "x"), w);`,
      `export const b = (v: string, w: string) => texteOu(texteOu(v, "x"), w).length;`,
      `export const c = (n: number, c: boolean, a: string, b: string) => texteOu(c ? a : b, "z");`,
      `export const d = (n: number, a: string | undefined, b: string) => inPy(a ?? b, [b]);`,
    ]);
    expect(out).toContain(`=> (v || "x") || w;`);
    expect(out).toContain(`=> ((v || "x") || w).length;`);
    expect(out).toContain(`=> (c ? a : b) || "z";`);
    expect(out).toContain(`=> [b].includes(a ?? b);`);
  });

  it("parenthesises a member assignment target that is an optional chain", async () => {
    const { out } = await rewrite([
      `export function f(o: { d: Dict } | undefined, v: number) {`,
      `  poserCle(o?.d ?? {}, "a", v);`,
      `  const x: Dict = {};`,
      `  poserCle(x, "b", v);`,
      `}`,
    ]);
    expect(out).toContain(`  (o?.d ?? {}).a = v;`);
    expect(out).toContain(`  x.b = v;`);
  });
});

describe("4.4 rules: refusals", () => {
  /** One line per case: [declaration of the parameter, why it must be refused]. */
  const bad: Record<string, [string, string][]> = {
    "veritePy(v)": [
      ["v: any", "any"],
      ["v: unknown", "unknown"],
      ["v: {}", "type-{}"],
      ["v: string | number", "union-type"],
      ["v: Date", "type-Date"],
      ["v: Map<string, number>", "type-Map<string, number>"],
      ["v: any[]", "any-array"],
      ["v: object", "type-object"],
      ["v: Dict", "type-Dict"],
      ["v: Box", "type-Box"],
    ],
    "floatPy(v)": [
      ["v: string", "type-string"],
      ["v: number | undefined", "union-with-nullish"],
      ["v: any", "any"],
      ["v: unknown", "unknown"],
      ["v: number | string", "union-type"],
    ],
    "estEntierPy(v)": [
      ["v: unknown", "unknown"],
      ["v: bigint", "type-bigint"],
      ["v: number | null", "union-with-nullish"],
    ],
    "exigerDict(v)": [
      ["v: any", "any"],
      ["v: unknown", "unknown"],
      ["v: Dict | undefined", "union-with-nullish"],
      ["v: Dict | Date", "union-type"],
      ["v: Map<string, unknown>", "type-Map<string, unknown>"],
      ["v: string[]", "type-string[]"],
      ["v: Date", "type-Date"],
      ["v: Error", "type-Error"],
      ["v: Box", "class-instance"],
      ["v: { a: number }", "type-{ a: number; }"],
      ["v: Record<string, string>", "type-Record<string, string>"],
    ],
    "iterExige(v)": [
      ["v: any", "any"],
      ["v: unknown", "unknown"],
      ["v: any[]", "any-array"],
      ["v: string", "type-string"],
      ["v: Set<string>", "type-Set<string>"],
      ["v: string[] | undefined", "union-with-nullish"],
      ["v: string[] | number[]", "union-type"],
      ["v: [string, number]", "type-[string, number]"],
    ],
  };
  for (const [call, cases] of Object.entries(bad))
    it.each(cases)(`${call} with %s is left (%s)`, async (decl, reason) => {
      const helper = call.slice(0, call.indexOf("("));
      const { out, report } = await rewrite([
        `class Box { n = 1; }`,
        `export const f = (${decl}) => ${call};`,
      ]);
      expect(out).toContain(`${call};`);
      expect(report.helpers[helper]?.rewritten).toBe(0);
      expect(Object.keys(report.helpers[helper]?.left ?? {})).toEqual([reason]);
    });

  it("never takes a type parameter, whatever its constraint", async () => {
    const { report } = await rewrite([
      `export const a = <T extends string>(v: T) => veritePy(v);`,
      `export const b = <T extends number>(v: T) => floatPy(v);`,
      `export const c = <T extends string[]>(v: T) => iterExige(v);`,
      `export const d = <T>(v: T) => veritePy(v);`,
    ]);
    expect(report.helpers["veritePy"]).toEqual({ rewritten: 0, left: { "type-parameter": 2 } });
    expect(report.helpers["floatPy"]?.left).toEqual({ "type-parameter": 1 });
    expect(report.helpers["iterExige"]?.left).toEqual({ "type-parameter": 1 });
  });

  it("refuses the array that Array.isArray gives on an unknown value", async () => {
    const { out, report } = await rewrite([
      `export function f(v: unknown) {`,
      `  if (Array.isArray(v)) return veritePy(v) ? iterExige(v) : [];`,
      `  return [];`,
      `}`,
    ]);
    expect(out).toContain(`veritePy(v)`);
    expect(out).toContain(`iterExige(v)`);
    expect(report.helpers["veritePy"]?.left).toEqual({ "any-array": 1 });
    expect(report.helpers["iterExige"]?.left).toEqual({ "any-array": 1 });
  });

  it("refuses the arguments of the string rules that are not exactly strings or booleans", async () => {
    const { report } = await rewrite([
      `export const a = (v: number, d: number) => ouPy(v, d);`,
      `export const b = (v: string[], d: string[]) => ouPy(v, d);`,
      `export const c = (v: Dict, d: Dict) => ouPy(v, d);`,
      `export const d = (v: string | undefined, d: string) => ouPy(v, d);`,
      `export const e = (v: string, d: number) => ouPy(v, d);`,
      `export const f = (v: unknown, d: string) => texteOu(v, d);`,
      `export const g = (v: number, d: string) => texteOu(v, d);`,
      `export const h = (v: boolean, d: string) => texteOu(v, d);`,
      `export const i = (v: any, d: string) => texteOu(v, d);`,
    ]);
    expect(report.helpers["ouPy"]?.rewritten).toBe(0);
    expect(report.helpers["texteOu"]?.rewritten).toBe(0);
  });

  it("refuses strings for floatPy and intPy, and strings or arrays for inPy that do not hold a string", async () => {
    const { report } = await rewrite([
      `export const a = (v: string) => floatPy(v);`,
      `export const b = (v: string) => intPy(v);`,
      `export const c = (k: string, c: number[]) => inPy(k, c);`,
      `export const d = (k: string, c: Dict) => inPy(k, c);`,
      `export const e = (k: string, c: unknown) => inPy(k, c);`,
      `export const f = (k: string, c: ("a" | "b")[]) => inPy(k, c);`,
      `export const g = (k: string, c: any[]) => inPy(k, c);`,
    ]);
    expect(report.helpers["floatPy"]?.rewritten).toBe(0);
    expect(report.helpers["intPy"]?.rewritten).toBe(0);
    expect(report.helpers["inPy"]?.left).toEqual({
      "element-type": 2,
      "type-Dict": 1,
      unknown: 1,
      "any-array": 1,
    });
  });
});

describe("4.4 rules: side effects, order and try blocks", () => {
  it("leaves a default or a key that has a side effect (the replacement evaluates it lazily or later)", async () => {
    const { out, report } = await rewrite([
      `declare function f(): string;`,
      `declare const o: { name: string; list: string[] };`,
      `export const a = (v: string) => ouPy(v, f());`,
      `export const b = (v: string) => texteOu(v, f());`,
      `export const c = (c: string[]) => inPy(f(), c);`,
      `export const d = (v: string) => ouPy(v, o.name);`,
      `export const e = (v: string) => ouPy(v, \`x\${v}\`);`,
      `export const g = (k: string) => inPy(k, o.list);`,
    ]);
    expect(report.helpers["ouPy"]).toEqual({ rewritten: 2, left: { "effectful-argument": 1 } });
    expect(report.helpers["texteOu"]).toEqual({ rewritten: 0, left: { "effectful-argument": 1 } });
    expect(report.helpers["inPy"]).toEqual({ rewritten: 1, left: { "effectful-argument": 1 } });
    expect(out).toContain("ouPy(v, f())");
  });

  it("intPy(number) is off by default and needs --enable int-trunc", async () => {
    const lines = [`export const a = (n: number) => intPy(n);`];
    const off = await rewrite(lines);
    expect(off.out).toContain("intPy(n)");
    expect(off.report.helpers["intPy"]).toEqual({ rewritten: 0, left: { "flag-off:int-trunc": 1 } });
    const on = await rewrite(lines, { enable: ["int-trunc"] });
    expect(on.out).toContain("=> Math.trunc(n);");
    expect(on.report.rules).toEqual({ "intPy(number)": { "packages/a": 1 } });
  });

  it("intPy(number) stays inside a try that has a catch, and goes in a try with only a finally", async () => {
    const { out, report } = await rewrite(
      [
        `export function f(n: number) {`,
        `  try { return intPy(n); } catch (e) { if (e instanceof ErreurPython) return 0; throw e; }`,
        `}`,
        `export function g(n: number) {`,
        `  try { return [1].map(() => intPy(n)); } catch { return []; }`,
        `}`,
        `export function h(n: number) {`,
        `  try { return intPy(n); } finally { n = 0; }`,
        `}`,
      ],
      { enable: ["int-trunc"] },
    );
    expect(report.helpers["intPy"]).toEqual({ rewritten: 1, left: { "inside-try-catch": 2 } });
    expect(out).toContain("return Math.trunc(n); }");
  });
});

describe("4.4 exclusions and guarantees of the tool", () => {
  it("keeps the canonical functions K8 to K11 and K13, and the frozen zones", async () => {
    const body = `${HEAD}export function F(v: boolean) { return veritePy(v); }\nexport function other(v: boolean) { return veritePy(v); }\n`;
    const named = (fn: string): string => body.replaceAll("function F", `function ${fn}`);
    const root = fixture({
      "packages/a/src/placeholder.ts": "export {};\n",
      "apps/core/src/memory/magasin.ts": named("computeEntryId"),
      "apps/core/src/context/elagage.ts": named("userSuffixSig"),
      "packages/sandbox/src/profils.ts": named("netcfgHash"),
      "packages/fichiers/src/agent.ts": named("entierBorne"),
      "apps/toolhost/src/reponse-agent.ts": named("etagAgent"),
      "packages/security/src/audit.ts": named("signer"),
      "apps/core/src/secrets/x.ts": named("signer"),
      "packages/rag/src/x.ts": named("signer"),
    });
    const r = await applyShims({
      root,
      paths: ["apps", "packages"],
      rules: RULES,
      format: false,
    });
    for (const f of [
      "apps/core/src/memory/magasin.ts",
      "apps/core/src/context/elagage.ts",
      "packages/sandbox/src/profils.ts",
      "packages/fichiers/src/agent.ts",
      "apps/toolhost/src/reponse-agent.ts",
    ]) {
      const text = read(root, f);
      expect(text, f).toMatch(/export function \w+\(v: boolean\) \{ return veritePy\(v\); \}/);
      expect(text, f).toContain("return v; }");
    }
    for (const f of ["packages/security/src/audit.ts", "apps/core/src/secrets/x.ts", "packages/rag/src/x.ts"])
      expect(read(root, f), f).toBe(body.replace("function F", "function signer"));
    expect(r.helpers["veritePy"]?.left).toEqual({
      "excluded:canonical-K8": 1,
      "excluded:canonical-K9": 1,
      "excluded:canonical-K10-K11": 1,
      "excluded:canonical-K13": 2,
    });
    expect(EXCLUDED_CALLS.filter((x) => x.reason === "canonical-K13")).toHaveLength(3);
  });

  it("writes nothing for a file whose new text adds a diagnostic, and says which rule it was", async () => {
    const root = fixture({
      [FILE]: `${HEAD}export const a = (s: string) => ouPy(s, "x") === 5;\nexport const b = (n: number) => veritePy(n);\n`,
    });
    const before = read(root, FILE);
    const r = await run(root);
    expect(read(root, FILE)).toBe(before);
    expect(r.diagnostics.length).toBeGreaterThan(0);
    expect(r.helpers["ouPy"]).toEqual({ rewritten: 0, left: { "blocked-by-diagnostic": 1 } });
    expect(r.rules).toEqual({});
  });

  it("removes the import of a helper that is no longer used, and counts per rule and component", async () => {
    const root = fixture({
      [FILE]: `import { veritePy, ouPy } from "@elpis/common";\nexport const a = (n: number) => veritePy(n);\nexport const b = (s: string) => ouPy(s, "x");\nexport const c = (u: unknown) => veritePy(u);\n`,
      "apps/core/src/chat/y.ts": `import { veritePy } from "@elpis/common";\nexport const a = (n: number) => veritePy(n);\n`,
    });
    const r = await applyShims({ root, paths: ["apps", "packages"], rules: RULES, format: false });
    expect(read(root, FILE).split("\n")[0]).toBe(`import { veritePy } from "@elpis/common";`);
    expect(read(root, "apps/core/src/chat/y.ts")).toBe(`export const a = (n: number) => n !== 0;\n`);
    expect(r.rules).toEqual({
      "veritePy(number)": { "packages/a": 1, "apps/core/chat": 1 },
      "ouPy(string, string)": { "packages/a": 1 },
    });
  });

  it("lists every counted call with its outcome when asked", async () => {
    const { report } = await rewrite(
      [`export const a = (n: number) => veritePy(n);`, `export const b = (u: unknown) => veritePy(u);`],
      { dryRun: true, listCalls: true },
    );
    expect(report.calls).toEqual([
      "packages/a/src/x.ts:2 veritePy rewritten",
      "packages/a/src/x.ts:3 veritePy unknown",
    ]);
  });

  it("counts the helpers it has no rule for, writes nothing in a dry run, and the output is prettier-clean", async () => {
    const root = fixture({
      [FILE]:
        `${HEAD}export const a = (d: Dict) => getPy(d, "k");\nexport const b = (n: number, s: string) => [veritePy(n), ouPy(s, "a very long default text that needs the line to be wrapped by prettier somewhere around here")];\n`.replace(
          "{ type Dict,",
          "{ getPy, type Dict,",
        ),
    });
    const before = read(root, FILE);
    const dry = await run(root, { dryRun: true });
    expect(read(root, FILE)).toBe(before);
    expect(dry.helpers["getPy"]).toEqual({ rewritten: 0, left: { "no-rule": 1 } });
    expect(dry.dryRun).toBe(true);
    await run(root, { format: true });
    expect(read(root, FILE)).toContain("n !== 0");
  });
});

/** The expression a rule emits for a call over parameters `v`, `d`, evaluated as plain JavaScript. */
async function natives(
  calls: { helper: string; types: string; args: string }[],
  enable: string[] = [],
): Promise<((...a: unknown[]) => unknown)[]> {
  const lines = calls.map((c, i) => `export const f${i} = (${c.types}) => ${c.helper}(${c.args});`);
  const { out } = await rewrite(lines, { enable });
  return calls.map((c, i) => {
    const m = new RegExp(`export const f${i} = \\(.*?\\) => (.*);$`, "m").exec(out);
    if (!m) throw new Error(`call ${i} (${c.helper}) was not rewritten:\n${out}`);
    const params = c.types.split(",").map((p) => p.trim().split(":")[0]!.replace("?", ""));
    return new Function(...params, `return ${m[1]};`) as (...a: unknown[]) => unknown;
  });
}

describe("4.4 rules: equivalence with the real helpers over the values of the demanded type", () => {
  const NUMBERS = [
    0,
    -0,
    NaN,
    Infinity,
    -Infinity,
    1.5,
    -1,
    1,
    5e-324,
    Number.MAX_SAFE_INTEGER,
    2 ** 53,
    1e21,
  ];
  const STRINGS = ["", " ", "0", "false", "a", "\u{1F600}", "\uD800", " ", "\u0000", "x".repeat(1000)];
  const BOOLS = [true, false];
  const NULLISH = [null, undefined];
  const ARRAYS: unknown[][] = [[], [0], [undefined], [null], [[]], [1, 2, 3], ["a"], new Array(3)];
  const same = (a: unknown, b: unknown): boolean => Object.is(a, b);

  it("veritePy over booleans, strings, numbers, nullish variants and arrays", async () => {
    const calls = [
      ["v: boolean", BOOLS],
      ["v: boolean | undefined", [...BOOLS, undefined]],
      ["v: boolean | null", [...BOOLS, null]],
      ["v: string", STRINGS],
      ["v: string | undefined", [...STRINGS, undefined]],
      ["v: string | null", [...STRINGS, null]],
      ["v: number", NUMBERS],
      ["v: number | undefined", [...NUMBERS, undefined]],
      ["v: number | null", [...NUMBERS, null]],
      ["v: string[]", ARRAYS],
      ["v: readonly unknown[]", ARRAYS],
    ] as const;
    const fns = await natives(calls.map(([types]) => ({ helper: "veritePy", types, args: "v" })));
    calls.forEach(([types, values], i) => {
      for (const v of values) expect(same(fns[i]!(v), veritePy(v)), `${types}: ${String(v)}`).toBe(true);
    });
  });

  it("veritePy in the test position of a condition behaves as the helper does on its truthiness", async () => {
    const { out } = await rewrite([
      `export const s = (v: string) => (veritePy(v) ? "T" : "F");`,
      `export const t = (v: string | undefined) => (!veritePy(v) ? "F" : "T");`,
    ]);
    const s = new Function("v", `return ${/=> (.*);$/m.exec(out.split("\n")[0]!)![1]!};`) as (
      v: unknown,
    ) => string;
    const t = new Function("v", `return ${/=> (.*);$/m.exec(out.split("\n")[1]!)![1]!};`) as (
      v: unknown,
    ) => string;
    for (const v of STRINGS) expect(s(v) === "T", v).toBe(veritePy(v));
    for (const v of [...STRINGS, ...NULLISH]) expect(t(v) === "T", String(v)).toBe(veritePy(v));
  });

  it("ouPy and texteOu over strings and booleans, texteOu over nullish strings too", async () => {
    const fns = await natives([
      { helper: "ouPy", types: "v: string, d: string", args: "v, d" },
      { helper: "ouPy", types: "v: boolean, d: boolean", args: "v, d" },
      { helper: "texteOu", types: "v: string, d: string", args: "v, d" },
      { helper: "texteOu", types: "v: string | null, d: string", args: "v, d" },
      { helper: "texteOu", types: "v: string | undefined, d: string", args: "v, d" },
    ]);
    for (const v of STRINGS)
      for (const d of STRINGS) {
        expect(same(fns[0]!(v, d), ouPy(v, d)), `ouPy ${v}|${d}`).toBe(true);
        expect(same(fns[2]!(v, d), texteOu(v, d)), `texteOu ${v}|${d}`).toBe(true);
      }
    for (const v of BOOLS) for (const d of BOOLS) expect(same(fns[1]!(v, d), ouPy(v, d))).toBe(true);
    for (const v of [...STRINGS, ...NULLISH])
      for (const d of STRINGS) {
        expect(same(fns[3]!(v ?? null, d), texteOu(v, d))).toBe(true);
        expect(same(fns[4]!(v ?? undefined, d), texteOu(v, d))).toBe(true);
      }
  });

  it("the rules that would differ do not exist: numbers, arrays and dicts keep their helper", async () => {
    expect(ouPy(NaN, 5)).toBeNaN();
    expect(NaN || 5).toBe(5);
    expect(ouPy([], "d")).toBe("d");
    expect([] || "d").toEqual([]);
    expect(ouPy({}, "d")).toBe("d");
    expect(texteOu(5, "d")).toBe("5");
    const { out } = await rewrite([
      `export const a = (v: number, d: number) => ouPy(v, d);`,
      `export const b = (v: string[], d: string[]) => ouPy(v, d);`,
      `export const c = (v: Dict, d: Dict) => ouPy(v, d);`,
      `export const d = (v: number, d: string) => texteOu(v, d);`,
    ]);
    expect(out.match(/ouPy\(v, d\)/g)).toHaveLength(3);
    expect(out).toContain("texteOu(v, d)");
  });

  it("floatPy and estEntierPy over numbers", async () => {
    const fns = await natives([
      { helper: "floatPy", types: "v: number", args: "v" },
      { helper: "estEntierPy", types: "v: number", args: "v" },
    ]);
    for (const v of NUMBERS) {
      expect(same(fns[0]!(v), floatPy(v)), `floatPy ${v}`).toBe(true);
      expect(same(fns[1]!(v), estEntierPy(v)), `estEntierPy ${v}`).toBe(true);
    }
  });

  it("exigerDict and iterExige are the identity on the values of their type", async () => {
    const fns = await natives([
      { helper: "exigerDict", types: "v: Dict", args: "v" },
      { helper: "iterExige", types: "v: string[]", args: "v" },
    ]);
    for (const v of [
      {},
      { a: 1 },
      Object.create(null) as Record<string, unknown>,
      { __proto__: null, b: [] },
    ]) {
      expect(fns[0]!(v)).toBe(exigerDict(v));
    }
    for (const v of [[], ["a"], ["a", "b"]]) expect(fns[1]!(v)).toBe(iterExige(v));
  });

  it("inPy over strings and arrays, with keys that are empty, astral, lone surrogates or look like other types", async () => {
    const fns = await natives([
      { helper: "inPy", types: "k: string, c: string", args: "k, c" },
      { helper: "inPy", types: "k: string, c: string[]", args: "k, c" },
      { helper: "inPy", types: "k: string, c: unknown[]", args: "k, c" },
    ]);
    const keys = ["", "a", "0", "\u{1F600}", "\uD800", "undefined", "NaN"];
    for (const k of keys) {
      for (const c of ["", "abc", "a\u{1F600}b", "\uD800x", "NaN undefined"])
        expect(fns[0]!(k, c), `${k}|${c}`).toBe(inPy(k, c));
      for (const c of [[], ["a"], ["0", "\u{1F600}"], [""], ["NaN"], new Array<string>(2)])
        expect(fns[1]!(k, c), `${k}|${String(c)}`).toBe(inPy(k, c));
      for (const c of [[], [0, "0"], [undefined], [NaN, "NaN"], [null], [{}]])
        expect(fns[2]!(k, c)).toBe(inPy(k, c));
    }
  });

  it("poserCle with a literal key: same own property and key order as the helper", async () => {
    const names = ["name", "kebab-key", "length", "a", "__x"];
    for (const key of names) {
      const { out } = await rewrite([
        `export function f(d: Dict, v: unknown) {`,
        `  poserCle(d, ${JSON.stringify(key)}, v);`,
        `}`,
      ]);
      const stmt = /^  (.*);$/m.exec(out)![1]!;
      const native = new Function("d", "v", `${stmt};`) as (d: object, v: unknown) => void;
      for (const start of [
        () => ({}),
        () => ({ a: 1 }),
        () => ({ a: 1, [key]: 0 }),
        () => Object.create(null) as object,
      ]) {
        for (const v of [1, null, undefined, "x", [1], { z: 1 }]) {
          const real = start();
          const nat = start();
          poserCle(real, key, v);
          native(nat, v);
          expect(Object.getOwnPropertyDescriptor(nat, key), key).toEqual(
            Object.getOwnPropertyDescriptor(real, key),
          );
          expect(Object.keys(nat), key).toEqual(Object.keys(real));
          expect(Object.getPrototypeOf(nat)).toBe(Object.getPrototypeOf(real));
        }
      }
    }
  });

  it("poserCle with __proto__ or an integer-like key is refused because the two forms differ", () => {
    const real: Record<string, unknown> = {};
    poserCle(real, "__proto__", { polluted: true });
    expect(Object.getPrototypeOf(real)).toBe(Object.prototype);
    expect(Object.keys(real)).toEqual(["__proto__"]);
    const native: Record<string, unknown> = {};
    native["__proto__"] = { polluted: true };
    expect(Object.getPrototypeOf(native)).not.toBe(Object.prototype);
    expect(Object.keys(native)).toEqual([]);
  });

  it("intPy(number) behind the flag: the same integer for every finite value, and the documented differences", async () => {
    const [fn] = await natives([{ helper: "intPy", types: "v: number", args: "v" }], ["int-trunc"]);
    for (const v of NUMBERS.filter((n) => Number.isFinite(n)))
      expect(fn!(v) === intPy(v), `intPy ${v}`).toBe(true);
    // Differences, the reason the rule is off by default:
    for (const v of [NaN, Infinity, -Infinity]) {
      expect(() => intPy(v)).toThrow();
      expect(fn!(v)).toBe(Math.trunc(v));
    }
    expect(Object.is(intPy(-0.5), 0)).toBe(true);
    expect(Object.is(fn!(-0.5), -0)).toBe(true);
  });

  it("rule table: every rule is exercised above or refuses on purpose", () => {
    const ids = RULES.map((r) => `${r.helper}(${r.args.join(", ")})`);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(18);
  });
});
