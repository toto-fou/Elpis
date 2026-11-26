// SPDX-License-Identifier: MIT
/** tools/test/codemod-shims.test.ts — shims.mts on throwaway git repositories holding a miniature @elpis/common. */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { applyShims, isExcluded, validateRules, type ShimRule } from "../codemod/shims.mts";

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const RULES: ShimRule[] = validateRules(
  JSON.parse(readFileSync(join(import.meta.dirname, "../codemod/tables/4.3-shim-rules.json"), "utf8")),
);

const COMMON = `
export function strPy(v: unknown): string { return String(v); }
export function stripPy(s: string): string { return s.trim(); }
export function lowerPy(s: string): string { return s.toLowerCase(); }
export function maxPy(a: number, ...b: number[]): number { return Math.max(a, ...b); }
export function minPy(a: number, ...b: number[]): number { return Math.min(a, ...b); }
export function splitPy(s: string, sep: string | null = null): string[] { return sep === null ? [s] : s.split(sep); }
export function longueurPy(s: string): number { return [...s].length; }
export function findPy(s: string, sub: string): number { return s.indexOf(sub); }
export function prefixePy(s: string, n: number): string { return s.slice(0, n); }
`;
const ROLE_NAMES = `
export function codePointLength(s: string): number { return [...s].length; }
export function truncateCodePoints(s: string, n: number): string { return [...s].slice(0, n).join(""); }
`;

/** A committed repository with a miniature common package and the given extra files. */
function fixture(files: Record<string, string>, withRoleNames = false): string {
  const root = mkdtempSync(join(tmpdir(), "shims-"));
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
        allowImportingTsExtensions: true,
        noEmit: true,
        types: [],
      },
    }),
    "packages/common/src/python.ts": COMMON + (withRoleNames ? ROLE_NAMES : ""),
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
const run = (root: string, paths: string[], extra: Partial<Parameters<typeof applyShims>[0]> = {}) =>
  applyShims({ root, paths, rules: RULES, format: false, ...extra });
const IMP = `import { strPy, stripPy, lowerPy, maxPy, minPy, splitPy, longueurPy, prefixePy } from "../../common/src/index.ts";\n`;

describe("shims.mts", () => {
  it("rewrites a call only when the argument is exactly a string", async () => {
    const root = fixture({
      "packages/a/src/x.ts": [
        `import { strPy } from "../../common/src/index.ts";`,
        `export const lit = strPy("a");`,
        `export const typed = (s: string) => strPy(s);`,
        `export const opt = (s: string | undefined) => strPy(s);`,
        `export const nullable = (s: string | number) => strPy(s);`,
        `export const loose = (s: any) => strPy(s);`,
        `export const unk = (s: unknown) => strPy(s);`,
        `export const spread = (a: string[]) => strPy(...a);`,
        `export const asValue = ["a"].map(strPy);`,
        `export const num = (n: number) => strPy(n);`,
        "",
      ].join("\n"),
    });
    const r = await run(root, ["packages/a"]);
    expect(r.helpers["strPy"]).toEqual({
      rewritten: 2,
      left: {
        "union-with-undefined": 1,
        "union-type": 1,
        any: 1,
        unknown: 1,
        spread: 1,
        "value-not-called": 1,
        "type-number": 1,
      },
    });
    const out = read(root, "packages/a/src/x.ts");
    expect(out).toContain(`export const lit = "a";`);
    expect(out).toContain(`export const typed = (s: string) => s;`);
    expect(out).toContain(`strPy(s)`);
    expect(out).toContain(`import { strPy } from`);
  });

  it("removes an import that is no longer used and keeps the others", async () => {
    const root = fixture({
      "packages/a/src/x.ts": `${IMP}export const a = (s: string, t: string | undefined) => [strPy(s), strPy(t)];\nexport const b = (s: string) => strPy(s);\n`,
      "packages/a/src/y.ts": `${IMP}export const a = (s: string) => strPy(s);\n`,
    });
    await run(root, ["packages/a"]);
    expect(read(root, "packages/a/src/x.ts")).toContain(
      `import { strPy, stripPy, lowerPy, maxPy, minPy, splitPy, longueurPy, prefixePy } from`,
    );
    const y = read(root, "packages/a/src/y.ts");
    expect(y).toContain(`import { stripPy, lowerPy, maxPy`);
    expect(y).not.toMatch(/\bstrPy\b/);
  });

  it("drops the whole import line when nothing is left", async () => {
    const root = fixture({
      "packages/a/src/x.ts": `import { strPy } from "../../common/src/index.ts";\nexport const a = (s: string) => strPy(s);\n`,
    });
    await run(root, ["packages/a"]);
    expect(read(root, "packages/a/src/x.ts")).toBe(`export const a = (s: string) => s;\n`);
  });

  it("handles nested calls, aliases and namespace imports", async () => {
    const root = fixture({
      "packages/a/src/x.ts": [
        `import { strPy as toText } from "../../common/src/index.ts";`,
        `import * as py from "../../common/src/index.ts";`,
        `export const a = (s: string) => toText(toText(s));`,
        `export const b = (s: string) => py.strPy(s);`,
        "",
      ].join("\n"),
    });
    await run(root, ["packages/a"]);
    expect(read(root, "packages/a/src/x.ts")).toBe(
      [
        `import * as py from "../../common/src/index.ts";`,
        `export const a = (s: string) => s;`,
        `export const b = (s: string) => s;`,
        "",
      ].join("\n"),
    );
  });

  it("adds parentheses where the argument needs them", async () => {
    const root = fixture({
      "packages/a/src/x.ts": `import { strPy } from "../../common/src/index.ts";\nexport const a = (s: string, t: string) => strPy(s || t).length;\nexport const b = (s: string, t: string) => strPy(s || t) + "!";\n`,
    });
    await run(root, ["packages/a"]);
    const out = read(root, "packages/a/src/x.ts");
    expect(out).toContain(`(s || t).length`);
    expect(out).toContain(`(s || t) + "!"`);
  });

  it("maxPy and minPy become Math.max and Math.min only when no later argument can be NaN", async () => {
    const root = fixture({
      "packages/a/src/x.ts": `${IMP}export const f = (n: number, m: number, s: string) => [maxPy(n, 0), maxPy(0, n), minPy(n, s.length), minPy(n, m), maxPy(n, 1, 2)];\n`,
    });
    const r = await run(root, ["packages/a"]);
    expect(r.helpers["maxPy"]).toEqual({ rewritten: 2, left: { "maybe-NaN": 1 } });
    expect(r.helpers["minPy"]).toEqual({ rewritten: 1, left: { "maybe-NaN": 1 } });
    const out = read(root, "packages/a/src/x.ts");
    expect(out).toContain(
      `Math.max(n, 0), maxPy(0, n), Math.min(n, s.length), minPy(n, m), Math.max(n, 1, 2)`,
    );
  });

  it("splitPy needs a separator proven non-empty by its type", async () => {
    const root = fixture({
      "packages/a/src/x.ts": `${IMP}const SEP = ",";\nexport const f = (s: string, sep: string) => [splitPy(s, ","), splitPy(s, SEP), splitPy(s, sep), splitPy(s), splitPy(s, "")];\n`,
    });
    const r = await run(root, ["packages/a"]);
    expect(r.helpers["splitPy"]).toEqual({ rewritten: 2, left: { "non-literal-arg": 2, arity: 1 } });
    expect(read(root, "packages/a/src/x.ts")).toContain(
      `[s.split(","), s.split(SEP), splitPy(s, sep), splitPy(s), splitPy(s, "")]`,
    );
  });

  it("a decision rule stays off until it is enabled by decision id or helper name", async () => {
    const files = {
      "packages/a/src/x.ts": `${IMP}export const f = (s: string) => [stripPy(s), lowerPy(s)];\n`,
    };
    const off = fixture(files);
    const r = await run(off, ["packages/a"]);
    expect(r.helpers["stripPy"]).toEqual({ rewritten: 0, left: { "decision:strip": 1 } });
    expect(read(off, "packages/a/src/x.ts")).toBe(files["packages/a/src/x.ts"]);
    const on = fixture(files);
    await run(on, ["packages/a"], { enable: ["strip", "lowerPy"] });
    expect(read(on, "packages/a/src/x.ts")).toContain(`[s.trim(), s.toLowerCase()]`);
  });

  it("a RENAME rule waits for the role-named helper, then adds it to the import it came with", async () => {
    const files = {
      "packages/a/src/x.ts": `import { longueurPy, prefixePy } from "../../common/src/index.ts";\nexport const f = (s: string, n: number) => [longueurPy(s), prefixePy(s, 3), prefixePy(s, n)];\n`,
    };
    const before = fixture(files);
    const r = await run(before, ["packages/a"]);
    expect(r.helpers["longueurPy"]).toEqual({ rewritten: 0, left: { "needs:codePointLength": 1 } });
    expect(read(before, "packages/a/src/x.ts")).toBe(files["packages/a/src/x.ts"]);
    const after = fixture(files, true);
    const r2 = await run(after, ["packages/a"]);
    expect(r2.helpers["prefixePy"]).toEqual({ rewritten: 1, left: { "non-literal-arg": 1 } });
    expect(read(after, "packages/a/src/x.ts")).toBe(
      `import { prefixePy, codePointLength, truncateCodePoints } from "../../common/src/index.ts";\nexport const f = (s: string, n: number) => [codePointLength(s), truncateCodePoints(s, 3), prefixePy(s, n)];\n`,
    );
  });

  it("a RENAME is refused when the role name is already taken in the file", async () => {
    const root = fixture(
      {
        "packages/a/src/x.ts": `import { longueurPy } from "../../common/src/index.ts";\nconst codePointLength = 1;\nexport const f = (s: string) => [longueurPy(s), codePointLength];\n`,
      },
      true,
    );
    const r = await run(root, ["packages/a"]);
    expect(r.helpers["longueurPy"]).toEqual({ rewritten: 0, left: { "name-clash:codePointLength": 1 } });
  });

  it("is idempotent and a dry run writes nothing", async () => {
    const files = {
      "packages/a/src/x.ts": `${IMP}export const f = (s: string, t: string | undefined) => [strPy(s), strPy(t), maxPy(1, 2)];\n`,
    };
    const root = fixture(files);
    const dry = await run(root, ["packages/a"], { dryRun: true });
    expect(dry.dryRun).toBe(true);
    expect(dry.helpers["strPy"]?.rewritten).toBe(1);
    expect(read(root, "packages/a/src/x.ts")).toBe(files["packages/a/src/x.ts"]);
    await run(root, ["packages/a"]);
    const once = read(root, "packages/a/src/x.ts");
    const second = await run(root, ["packages/a"]);
    expect(Object.values(second.helpers).reduce((n, h) => n + h.rewritten, 0)).toBe(0);
    expect(read(root, "packages/a/src/x.ts")).toBe(once);
  });

  it("never touches the excluded paths, even when given explicitly", async () => {
    const call = `import { strPy } from "../../common/src/index.ts";\nexport const a = (s: string) => strPy(s);\n`;
    const paths = [
      "packages/security/src/chiffrement.ts",
      "packages/security/src/audit.ts",
      "packages/sandbox/src/profils.ts",
      "apps/core/src/secrets/portee.ts",
      "apps/core/src/context/elagage.ts",
      "apps/core/src/memory/magasin.ts",
      "packages/rag/src/x.ts",
      "packages/a/test/vectors/v.ts",
      "packages/a/src/__snapshots__/s.ts",
      "packages/common/src/other.ts",
    ];
    const files: Record<string, string> = { "packages/a/src/ok.ts": call };
    for (const p of paths)
      files[p] = call.replaceAll("../../common", "../".repeat(p.split("/").length - 1) + "packages/common");
    const root = fixture(files);
    const r = await run(root, ["."]);
    expect(r.excluded.sort()).toEqual(
      [...paths, "packages/common/src/index.ts", "packages/common/src/python.ts"].sort(),
    );
    for (const p of paths) expect(read(root, p)).toBe(files[p]);
    expect(read(root, "packages/a/src/ok.ts")).not.toContain("strPy");
  });

  it("the exclusion list covers the canonical files of the inventory", () => {
    for (const p of [
      "packages/security/src/audit.ts",
      "packages/security/src/audit-verification.ts",
      "packages/security/src/chiffrement.ts",
      "apps/core/src/memory/magasin.ts",
      "apps/core/src/context/elagage.ts",
      "packages/sandbox/src/profils.ts",
      "apps/core/src/secrets/stockage.ts",
      "packages/auth/src/oauth.ts",
      "apps/toolhost/src/mcp/desktop.ts",
      "apps/core/src/familles/bureau.ts",
      "frontend/src/features/studio/a.ts",
      "frontend/src/features/rag/a.ts",
      "apps/core/src/rag/chat.ts",
      "packages/bureau/src/agent.ts",
      "packages/x/test/vecteurs/a.ts",
    ])
      expect(isExcluded(p), p).toBe(true);
    for (const p of [
      "packages/security/src/ssrf.ts",
      "apps/core/src/memory/store.ts",
      "apps/core/src/loop/a.ts",
    ])
      expect(isExcluded(p), p).toBe(false);
  });

  it("reports the diagnostics a rewrite introduces, and only those", async () => {
    const root = fixture({
      "packages/a/src/x.ts": `import { strPy } from "../../common/src/index.ts";\nexport const a = (s: string): number => strPy(s);\n`,
    });
    const r = await run(root, ["packages/a"]);
    expect(r.diagnostics).toEqual([]);
  });

  it("counts a helper that has no rule and mentions the .vue files that use one", async () => {
    const root = fixture({
      "packages/a/src/x.ts": `import { findPy } from "../../common/src/index.ts";\nexport const a = (s: string) => findPy(s, "a");\n`,
      "packages/a/src/Uses.vue": `<script setup lang="ts">\nconst a = stripPy("x");\n</script>\n`,
      "packages/a/src/Plain.vue": `<script setup lang="ts">\nconst a = 1;\n</script>\n`,
    });
    const r = await run(root, ["packages/a"]);
    expect(r.helpers["findPy"]).toEqual({ rewritten: 0, left: { "no-rule": 1 } });
    expect(r.notes).toEqual(["packages/a/src/Uses.vue: .vue is not type-checked by this tool, left as is"]);
  });

  it("refuses a project without strict null checks", async () => {
    const root = fixture({
      "tsconfig.json": `{"compilerOptions":{"strict":false,"noEmit":true}}`,
      "packages/a/src/x.ts": "export const a = 1;\n",
    });
    await expect(run(root, ["packages/a"])).rejects.toThrow(/strictNullChecks/);
  });

  it("rejects a malformed rules table", () => {
    expect(() => validateRules([{ helper: "x" }])).toThrow();
    expect(() =>
      validateRules([{ helper: "x", verdict: "KEEP-FOR-NOW", args: ["string"], to: "{0}" }]),
    ).toThrow(/decision/);
  });
});
