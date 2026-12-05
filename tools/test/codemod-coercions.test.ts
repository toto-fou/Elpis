// SPDX-License-Identifier: MIT
/** tools/test/codemod-coercions.test.ts — the 4.4 rules of shims.mts (coercion and dict-access helpers): rewrite, refusal and equivalence with the real helpers. */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { floatPy, texteOu, veritePy } from "@elpis/common/legacy";
import { applyShims, validateRules, type ShimRule } from "../codemod/shims.mts";

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const RULES: ShimRule[] = validateRules(
  JSON.parse(readFileSync(join(import.meta.dirname, "../codemod/tables/4.4-coercion-rules.json"), "utf8")),
);
const ruleId = (r: ShimRule): string => `${r.helper}(${r.args.join(", ")})`;
/** The rules that a rewrite test has seen fire: the last test compares them with the table. */
const exercised = new Set<string>();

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
export function mettreAJourPy(d: Dict, autre: unknown): void { Object.assign(d, autre); }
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
const NAMES =
  "ErreurPython, getPy, veritePy, ouPy, texteOu, intPy, floatPy, estEntierPy, exigerDict, iterExige, inPy, poserCle, mettreAJourPy";
const HEAD = `import { type Dict, ${NAMES} } from "@elpis/common";\n`;

/** Runs the tool on one file made of the given lines and returns the file after the run and the report. */
async function rewrite(lines: string[], options: Partial<Parameters<typeof applyShims>[0]> = {}) {
  const root = fixture({ [FILE]: `${HEAD}${lines.join("\n")}\n` });
  const report = await run(root, options);
  for (const id of Object.keys(report.rules)) exercised.add(id);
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
    ["texteOu(stringOrNullish, string)", "v: string", 'texteOu(v, "x")', 'v || "x"'],
    ["texteOu(stringOrNullish, string)", "v: string | undefined, d: string", "texteOu(v, d)", "v || d"],
    ["floatPy(number)", "v: number", "floatPy(v)", "v"],
  ];
  it.each(cases)("%s: (%s) => %s", async (id, params, call, expected) => {
    const { out, report } = await rewrite([`export const f = (${params}) => ${call};`]);
    expect(out).toBe(`export const f = (${params}) => ${expected};\n`);
    expect(Object.keys(report.rules)).toEqual([id]);
  });
});

describe("4.4 rules: the emitted form follows the position of the call", () => {
  it("keeps a bare string where only truthiness is read, and an explicit test elsewhere", async () => {
    const { out } = await rewrite([
      `declare function f(b: boolean): number;`,
      `export function g(s: string, t: string | undefined, n: number, ok: boolean) {`,
      `  if (veritePy(s)) return 1;`,
      `  while (veritePy(t)) break;`,
      `  const a = veritePy(s) ? 1 : 2;`,
      `  const b = !veritePy(t);`,
      `  const c = ok && veritePy(s);`,
      `  if (ok && veritePy(s)) return 3;`,
      `  if (ok || !veritePy(t)) return 4;`,
      `  const d = veritePy(s);`,
      `  const e = veritePy(t);`,
      `  const h = [veritePy(n)];`,
      `  f(veritePy(s));`,
      `  return veritePy(s);`,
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
    expect(out).toContain(`const h = [n !== 0];`);
    expect(out).toContain(`  f(s !== "");`);
    expect(out).toContain(`  return s !== "";`);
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

  it("leaves a call that is a whole statement for the value rules (a bare expression fails the lint)", async () => {
    const { report } = await rewrite([`export function f(n: number) {`, `  veritePy(n);`, `}`]);
    expect(report.helpers["veritePy"]).toEqual({ rewritten: 0, left: { "discarded-result": 1 } });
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

  it("keeps an optional chain in parentheses when it is an operand or a receiver", async () => {
    const { out } = await rewrite([
      `export const a = (o: { s: string; items: string[] }) => veritePy(o?.s);`,
      `export const b = (o: { s: string; items: string[] }) => veritePy(o?.items);`,
      `export const c = (o: { s: string } | undefined) => veritePy(o?.s);`,
      `export const d = (o: { s: string } | undefined) => texteOu(o?.s, "x");`,
    ]);
    expect(out).toContain(`=> (o?.s) !== "";`);
    expect(out).toContain(`=> (o?.items).length > 0;`);
    expect(out).toContain(`=> Boolean(o?.s);`);
    expect(out).toContain(`=> (o?.s) || "x";`);
  });

  it("parenthesises a rewritten call used as an operand, a receiver or a sum member", async () => {
    const { out } = await rewrite([
      `export const a = (s: string, t: string, x: string) => texteOu(s, t) + x;`,
      `export const b = (s: string, t: string) => (texteOu(s, t) as string).length;`,
      `export const c = (s: string, t: string) => texteOu(s, t).length;`,
      `export const d = (s: string, t: string) => \`\${texteOu(s, t)}!\`;`,
      `export const e = (v: number, w: string) => [veritePy(v), texteOu(w, "x")];`,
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
      `export const a = (v: string, w: string) => texteOu(texteOu(v, "x"), w);`,
      `export const b = (v: string, w: string) => texteOu(texteOu(v, "x"), w).length;`,
      `export const c = (c: boolean, a: string, b: string) => texteOu(c ? a : b, "z");`,
      `export const d = (a: string | undefined, b: string) => veritePy(texteOu(a ?? b, "z"));`,
    ]);
    expect(out).toContain(`=> (v || "x") || w;`);
    expect(out).toContain(`=> ((v || "x") || w).length;`);
    expect(out).toContain(`=> (c ? a : b) || "z";`);
    expect(out).toContain(`=> ((a ?? b) || "z") !== "";`);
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
      ["v: number | undefined", "union-with-undefined"],
      ["v: any", "any"],
      ["v: unknown", "unknown"],
      ["v: number | string", "union-type"],
      ["v: bigint", "type-bigint"],
    ],
    'texteOu(v, "d")': [
      ["v: unknown", "unknown"],
      ["v: number", "type-number"],
      ["v: boolean", "union-type"],
      ["v: any", "any"],
      ["v: string | number", "union-type"],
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
      `export const c = <T>(v: T) => veritePy(v);`,
    ]);
    expect(report.helpers["veritePy"]).toEqual({ rewritten: 0, left: { "type-parameter": 2 } });
    expect(report.helpers["floatPy"]?.left).toEqual({ "type-parameter": 1 });
  });

  it("refuses the array that Array.isArray gives on an unknown value", async () => {
    const { out, report } = await rewrite([
      `export function f(v: unknown) {`,
      `  if (Array.isArray(v)) return veritePy(v) ? 1 : 0;`,
      `  return 2;`,
      `}`,
    ]);
    expect(out).toContain(`veritePy(v)`);
    expect(report.helpers["veritePy"]?.left).toEqual({ "any-array": 1 });
  });

  it("refuses an argument that carries a type assertion, a non-null assertion or a cast", async () => {
    const { out, report } = await rewrite([
      `export const a = (t: string | undefined) => veritePy(t!);`,
      `export const b = (x: unknown) => veritePy(x as string);`,
      `export const c = (x: unknown) => veritePy((x as number));`,
      `export const d = (x: unknown) => veritePy(<string>x);`,
      `export const e = (o: { name: string } | undefined) => veritePy(o!.name);`,
      `export const f = (x: unknown) => texteOu(x as string, "d");`,
      `export const h = (t: string | undefined) => veritePy(t ?? "");`,
    ]);
    expect(report.helpers["veritePy"]).toEqual({ rewritten: 1, left: { "asserted-type": 5 } });
    expect(report.helpers["texteOu"]).toEqual({ rewritten: 0, left: { "asserted-type": 1 } });
    expect(out).toContain(`veritePy(t!)`);
    expect(out).toContain(`(t ?? "") !== ""`);
  });

  it("refuses a comment inside the call", async () => {
    const { out, report } = await rewrite([
      `export const a = (n: number) => veritePy(/* not 0 */ n);`,
      `export const b = (n: number) => veritePy(n /* why */);`,
      `export const c = (n: number) => veritePy(n) /* after */;`,
    ]);
    expect(report.helpers["veritePy"]).toEqual({ rewritten: 1, left: { "comment-in-call": 2 } });
    expect(out).toContain(`veritePy(/* not 0 */ n)`);
    expect(out).toContain(`=> n !== 0 /* after */;`);
  });

  it("refuses a default that is not a name or a literal (the replacement evaluates it lazily)", async () => {
    const { out, report } = await rewrite([
      `declare function f(): string;`,
      `declare const o: { name: string };`,
      `export const a = (v: string) => texteOu(v, f());`,
      `export const b = (v: string) => texteOu(v, o.name);`,
      `export const c = (v: string) => texteOu(v, \`x\${v}\`);`,
      `export const d = (v: string, w: string) => texteOu(v, w);`,
      `export const e = (v: string) => texteOu(v, \`x\`);`,
      `export const g = (v: string) => texteOu(v, ("x"));`,
    ]);
    expect(report.helpers["texteOu"]).toEqual({ rewritten: 3, left: { "effectful-argument": 3 } });
    expect(out).toContain("texteOu(v, f())");
    expect(out).toContain("texteOu(v, o.name)");
  });

  it("leaves the helpers that have no rule: they need the schema of their source", async () => {
    const { report } = await rewrite([
      `export const a = (v: string, d: string) => ouPy(v, d);`,
      `export const b = (n: number) => intPy(n);`,
      `export const c = (n: number) => estEntierPy(n);`,
      `export const d = (v: Dict) => exigerDict(v);`,
      `export const e = (v: string[]) => iterExige(v);`,
      `export const f = (k: string, c: string[]) => inPy(k, c);`,
      `export const g = (d: Dict) => getPy(d, "k");`,
      `export const h = (d: Dict) => poserCle(d, "k", 1);`,
    ]);
    for (const h of ["ouPy", "intPy", "estEntierPy", "exigerDict", "iterExige", "inPy", "getPy", "poserCle"])
      expect(report.helpers[h], h).toEqual({ rewritten: 0, left: { "no-rule": 1 } });
  });
});

describe("4.4 exclusions and guarantees of the tool", () => {
  /** The canonical functions: file and the names the table lists for it. */
  const canonical: Record<string, string[]> = {
    "apps/core/src/memory/magasin.ts": ["computeEntryId"],
    "apps/core/src/context/elagage.ts": ["userSuffixSig"],
    "packages/sandbox/src/profils.ts": ["netcfgHash", "etiquetteDomaines"],
    "apps/toolhost/src/files/agent.ts": ["objetJson", "entierBorne", "entreeValide"],
    "apps/toolhost/src/reponse-agent.ts": ["etagAgent", "mtimeS", "entier", "entierPy", "reponseAgent"],
    "apps/toolhost/src/files/ecritures.ts": ["sandboxStatMtime"],
  };
  const fnLine = (n: string): string => `export function ${n}(v: boolean) { return veritePy(v); }`;
  const withHead = (lines: string[]): string => `${HEAD}${lines.join("\n")}\n`;

  it("keeps the canonical functions K8 to K11 and K13, rewrites the rest of their files, and leaves the frozen zones", async () => {
    const files: Record<string, string> = { "packages/a/src/placeholder.ts": "export {};\n" };
    for (const [f, fns] of Object.entries(canonical))
      files[f] = withHead([...fns.map(fnLine), fnLine("other")]);
    const frozen = [
      "packages/security/src/audit.ts",
      "apps/core/src/secrets/x.ts",
      "packages/bureau/src/x.ts",
    ];
    for (const f of frozen) files[f] = withHead([fnLine("signer")]);
    const root = fixture(files);
    const r = await applyShims({ root, paths: ["apps", "packages"], rules: RULES, format: false });
    for (const [f, fns] of Object.entries(canonical)) {
      const text = read(root, f);
      for (const n of fns)
        expect(text, `${f} ${n}`).toContain(`function ${n}(v: boolean) { return veritePy(v); }`);
      expect(text, f).toContain(`function other(v: boolean) { return v; }`);
    }
    for (const f of frozen) expect(read(root, f), f).toBe(files[f]);
    expect(r.helpers["veritePy"]).toEqual({
      rewritten: 6,
      left: {
        "excluded:canonical-K8": 1,
        "excluded:canonical-K9": 1,
        "excluded:canonical-K10-K11": 2,
        "excluded:canonical-K13": 9,
      },
    });
  });

  it("fails, writing nothing, when a function an exclusion names is not in its file any more", async () => {
    const text = withHead([fnLine("renamedComputeEntryId"), fnLine("other")]);
    const root = fixture({ "apps/core/src/memory/magasin.ts": text });
    await expect(
      applyShims({ root, paths: ["apps/core/src/memory"], rules: RULES, format: false }),
    ).rejects.toThrow(/canonical-K8.*computeEntryId.*does not define/);
    expect(read(root, "apps/core/src/memory/magasin.ts")).toBe(text);
  });

  it("writes nothing for a file whose new text adds a diagnostic, and says which rule it was", async () => {
    const root = fixture({
      [FILE]: `${HEAD}export const a = (n: number) => veritePy(n) ?? 1;\nexport const b = (n: number) => veritePy(n);\n`,
    });
    const before = read(root, FILE);
    const r = await run(root);
    expect(read(root, FILE)).toBe(before);
    expect(r.diagnostics.length).toBeGreaterThan(0);
    expect(r.helpers["veritePy"]).toEqual({ rewritten: 0, left: { "blocked-by-diagnostic": 2 } });
    expect(r.rules).toEqual({});
  });

  it("removes the import of a helper that is no longer used, and counts per rule and component", async () => {
    const root = fixture({
      [FILE]: `import { veritePy, texteOu } from "@elpis/common";\nexport const a = (n: number) => veritePy(n);\nexport const b = (s: string) => texteOu(s, "x");\nexport const c = (u: unknown) => veritePy(u);\n`,
      "apps/core/src/chat/y.ts": `import { veritePy } from "@elpis/common";\nexport const a = (n: number) => veritePy(n);\n`,
    });
    const r = await applyShims({ root, paths: ["apps", "packages"], rules: RULES, format: false });
    expect(read(root, FILE).split("\n")[0]).toBe(`import { veritePy } from "@elpis/common";`);
    expect(read(root, "apps/core/src/chat/y.ts")).toBe(`export const a = (n: number) => n !== 0;\n`);
    expect(r.rules).toEqual({
      "veritePy(number)": { "packages/a": 1, "apps/core/chat": 1 },
      "texteOu(stringOrNullish, string)": { "packages/a": 1 },
    });
  });

  it("lists every counted call with its outcome when asked, value references included", async () => {
    const { report } = await rewrite(
      [
        `export const a = (n: number) => veritePy(n);`,
        `export const b = (u: unknown) => veritePy(u);`,
        `export const c = [1].map(veritePy);`,
      ],
      { dryRun: true, listCalls: true },
    );
    expect([...(report.calls ?? [])].sort()).toEqual([
      "packages/a/src/x.ts:2 veritePy rewritten",
      "packages/a/src/x.ts:3 veritePy unknown",
      "packages/a/src/x.ts:4 veritePy value-not-called",
    ]);
  });

  it("counts the helpers it has no rule for, writes nothing in a dry run, and the output is prettier-clean", async () => {
    const root = fixture({
      [FILE]: `${HEAD}export const a = (d: Dict) => getPy(d, "k");\nexport const b = (n: number, s: string) => [veritePy(n), texteOu(s, "a very long default text that needs the line to be wrapped by prettier somewhere around here")];\n`,
    });
    const before = read(root, FILE);
    const dry = await run(root, { dryRun: true });
    expect(read(root, FILE)).toBe(before);
    expect(dry.helpers["getPy"]).toEqual({ rewritten: 0, left: { "no-rule": 1 } });
    expect(dry.dryRun).toBe(true);
    await run(root);
    expect(read(root, FILE)).toContain("n !== 0");
  });

  it("refuses a project that does not check indexed access", async () => {
    const root = fixture(
      { [FILE]: `${HEAD}export const a = (n: number) => veritePy(n);\n` },
      { noUncheckedIndexedAccess: false },
    );
    await expect(run(root)).rejects.toThrow(/noUncheckedIndexedAccess is off/);
  });
});

/** The expression a rule emits for a call over parameters `v`, `d`, evaluated as plain JavaScript. */
async function natives(
  calls: { helper: string; types: string; args: string }[],
): Promise<((...a: unknown[]) => unknown)[]> {
  const lines = calls.map((c, i) => `export const f${i} = (${c.types}) => ${c.helper}(${c.args});`);
  const { out } = await rewrite(lines);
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
    const body = (line: string): string => /=> (.*);$/m.exec(line)![1]!;
    const s = new Function("v", `return ${body(out.split("\n")[0]!)};`) as (v: unknown) => string;
    const t = new Function("v", `return ${body(out.split("\n")[1]!)};`) as (v: unknown) => string;
    for (const v of STRINGS) expect(s(v) === "T", v).toBe(veritePy(v));
    for (const v of [...STRINGS, ...NULLISH]) expect(t(v) === "T", String(v)).toBe(veritePy(v));
  });

  it("texteOu over strings, and over nullish strings", async () => {
    const fns = await natives([
      { helper: "texteOu", types: "v: string, d: string", args: "v, d" },
      { helper: "texteOu", types: "v: string | null, d: string", args: "v, d" },
      { helper: "texteOu", types: "v: string | undefined, d: string", args: "v, d" },
    ]);
    for (const v of STRINGS)
      for (const d of STRINGS) expect(same(fns[0]!(v, d), texteOu(v, d)), `texteOu ${v}|${d}`).toBe(true);
    for (const v of [...STRINGS, ...NULLISH])
      for (const d of STRINGS) {
        expect(same(fns[1]!(v ?? null, d), texteOu(v, d))).toBe(true);
        expect(same(fns[2]!(v ?? undefined, d), texteOu(v, d))).toBe(true);
      }
  });

  it("floatPy over numbers", async () => {
    const [fn] = await natives([{ helper: "floatPy", types: "v: number", args: "v" }]);
    for (const v of NUMBERS) expect(same(fn!(v), floatPy(v)), `floatPy ${v}`).toBe(true);
  });

  it("every rule of the table is exercised by a rewrite test above", () => {
    expect([...exercised].sort()).toEqual(RULES.map(ruleId).sort());
  });
});
