// SPDX-License-Identifier: MIT
/** tools/test/codemod-shims.test.ts — shims.mts on throwaway git repositories holding a miniature @elpis/common. */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  applyShims,
  componentOf,
  formatReport,
  isExcluded,
  validateRules,
  type ShimRule,
} from "../codemod/shims.mts";

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const RULES: ShimRule[] = validateRules(
  JSON.parse(readFileSync(join(import.meta.dirname, "../codemod/tables/4.3-shim-rules.json"), "utf8")),
);

const COMMON = `
export function strPy(v: unknown): string { return String(v); }
export function stripPy(s: string, chars?: string): string { return chars === undefined ? s.trim() : s; }
export function lstripPy(s: string, chars?: string): string { return chars === undefined ? s.trimStart() : s; }
export function rstripPy(s: string, chars?: string): string { return chars === undefined ? s.trimEnd() : s; }
export function lowerPy(s: string): string { return s.toLowerCase(); }
export function maxPy(a: number, ...b: number[]): number { return Math.max(a, ...b); }
export function minPy(a: number, ...b: number[]): number { return Math.min(a, ...b); }
export function splitPy(s: string, sep: string | null = null): string[] { return sep === null ? [s] : s.split(sep); }
export function longueurPy(s: string): number { return [...s].length; }
export function findPy(s: string, sub: string): number { return s.indexOf(sub); }
export function prefixePy(s: string, n: number): string { return s.slice(0, n); }
export function suffixePy(s: string, n: number): string { return s.slice(-n); }
`;
const SLICING = `
export function safeSlice(t: string, s: number, e?: number): string { return t.slice(s, e); }
export function trimChars(t: string, c: string): string { return t + c; }
export function trimStartChars(t: string, c: string): string { return t + c; }
export function trimEndChars(t: string, c: string): string { return t + c; }
`;

/** A committed repository with a miniature common package and the given extra files. */
function fixture(files: Record<string, string>): string {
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
        noUncheckedIndexedAccess: true,
        allowImportingTsExtensions: true,
        noEmit: true,
        types: [],
        paths: {
          "@elpis/common": ["./packages/common/src/index.ts"],
          "@elpis/common/text-slicing": ["./packages/common/src/text-slicing.ts"],
        },
      },
    }),
    "packages/common/src/python.ts": COMMON,
    "packages/common/src/text-slicing.ts": SLICING,
    "packages/common/src/index.ts": `export * from "./python.ts";\nexport * from "./text-slicing.ts";\n`,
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
const IMP = `import { strPy, stripPy, lowerPy, maxPy, minPy, splitPy, longueurPy, prefixePy } from "@elpis/common";\n`;
const imp = (...names: string[]): string => `import { ${names.join(", ")} } from "@elpis/common";\n`;

describe("shims.mts", () => {
  it("rewrites a call only when the argument is exactly a string", async () => {
    const root = fixture({
      "packages/a/src/x.ts": [
        `import { strPy } from "@elpis/common";`,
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
      "packages/a/src/x.ts": `${imp("strPy")}export const a = (s: string) => strPy(s);\n`,
    });
    await run(root, ["packages/a"]);
    expect(read(root, "packages/a/src/x.ts")).toBe(`export const a = (s: string) => s;\n`);
  });

  it("handles nested calls, aliases and namespace imports", async () => {
    const root = fixture({
      "packages/a/src/x.ts": [
        `import { strPy as toText } from "@elpis/common";`,
        `import * as py from "@elpis/common";`,
        `export const a = (s: string) => toText(toText(s));`,
        `export const b = (s: string) => py.strPy(s);`,
        "",
      ].join("\n"),
    });
    await run(root, ["packages/a"]);
    expect(read(root, "packages/a/src/x.ts")).toBe(
      [
        `import * as py from "@elpis/common";`,
        `export const a = (s: string) => s;`,
        `export const b = (s: string) => s;`,
        "",
      ].join("\n"),
    );
  });

  describe("parentheses are decided on the rendered text", () => {
    it("keeps them when the argument itself needs them", async () => {
      const root = fixture({
        "packages/a/src/x.ts": `${imp("strPy")}export const a = (s: string, t: string) => strPy(s || t).length;\nexport const b = (s: string, t: string) => strPy(s || t) + "!";\n`,
      });
      await run(root, ["packages/a"]);
      const out = read(root, "packages/a/src/x.ts");
      expect(out).toContain(`(s || t).length`);
      expect(out).toContain(`(s || t) + "!"`);
    });

    it("regression: a conditional unwrapped by a nested rewrite stays one receiver", async () => {
      const root = fixture({
        "packages/a/src/x.ts": `${imp("stripPy", "strPy")}export const f = (c: boolean, a: string, b: string) => stripPy(strPy(c ? a : b));\n`,
      });
      const r = await run(root, ["packages/a"]);
      expect(read(root, "packages/a/src/x.ts")).toBe(
        `export const f = (c: boolean, a: string, b: string) => (c ? a : b).trim();\n`,
      );
      expect(r.diagnostics).toEqual([]);
    });

    it("regression: a nullish coalescing unwrapped by a nested rewrite stays one receiver", async () => {
      const root = fixture({
        "packages/a/src/x.ts": `${imp("lowerPy", "strPy")}export const f = (d: string | null, b: string) => lowerPy(strPy(d ?? b));\n`,
      });
      await run(root, ["packages/a"]);
      expect(read(root, "packages/a/src/x.ts")).toContain(`(d ?? b).toLowerCase()`);
    });

    it("regression: the cap of a slice is not lost behind an unwrapped fallback", async () => {
      const root = fixture({
        "packages/a/src/x.ts": `${imp("prefixePy", "strPy")}export const f = (model: string | null) => prefixePy(strPy(model || ""), 120);\n`,
      });
      await run(root, ["packages/a"]);
      const out = read(root, "packages/a/src/x.ts");
      expect(out).toContain(`safeSlice(model || "", 0, 120)`);
      expect(out).toContain(`import { safeSlice } from "@elpis/common";`);
    });

    it("parenthesises the count of a negative slice and an unwrapped standalone argument", async () => {
      const root = fixture({
        "packages/a/src/x.ts": `${imp("suffixePy", "strPy")}export const f = (s: string, a: number, b: number, c: string, d: string) => [suffixePy(s, a + b), suffixePy(s, 4), strPy(c || d).length];\n`,
      });
      await run(root, ["packages/a"]);
      const out = read(root, "packages/a/src/x.ts");
      expect(out).toContain(`safeSlice(s, -(a + b)), safeSlice(s, -4), (c || d).length`);
    });
  });

  it("maxPy and minPy become Math.max and Math.min for numbers, and an unknown type is left", async () => {
    const root = fixture({
      "packages/a/src/x.ts": `${IMP}export const f = (n: number, m: number, u: unknown) => [maxPy(n, 0), maxPy(0, n), minPy(n, m), maxPy(n, u as number)];\n`,
    });
    const r = await run(root, ["packages/a"]);
    expect(r.helpers["maxPy"]).toEqual({ rewritten: 3, left: {} });
    expect(r.helpers["minPy"]).toEqual({ rewritten: 1, left: {} });
    expect(read(root, "packages/a/src/x.ts")).toContain(
      `Math.max(n, 0), Math.max(0, n), Math.min(n, m), Math.max(n, u as number)`,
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

  it("every rule is on: whitespace strips, lower, length and prefix are rewritten", async () => {
    const root = fixture({
      "packages/a/src/x.ts": `${IMP}export const f = (s: string, n: number) => [stripPy(s), lowerPy(s), longueurPy(s), prefixePy(s, 3), prefixePy(s, n - 1)];\n`,
    });
    await run(root, ["packages/a"]);
    expect(read(root, "packages/a/src/x.ts")).toBe(
      `import { strPy, maxPy, minPy, splitPy, longueurPy, prefixePy } from "@elpis/common";\nexport const f = (s: string, n: number) => [s.trim(), s.toLowerCase(), longueurPy(s), prefixePy(s, 3), prefixePy(s, n - 1)];\n`,
    );
  });

  it("every rule is on: length and prefix are rewritten in a file that does not mix units", async () => {
    const root = fixture({
      "packages/a/src/x.ts": `${imp("longueurPy", "prefixePy")}export const f = (s: string) => [longueurPy(s), prefixePy(s, 3)];\n`,
    });
    await run(root, ["packages/a"]);
    expect(read(root, "packages/a/src/x.ts")).toBe(
      `import { safeSlice } from "@elpis/common";\nexport const f = (s: string) => [s.length, safeSlice(s, 0, 3)];\n`,
    );
  });

  it("two-argument strips become the trimChars family, never a regex or a bare slice", async () => {
    const root = fixture({
      "packages/a/src/x.ts": `${imp("stripPy", "lstripPy", "rstripPy")}export const f = (s: string, set: string) => [stripPy(s, "/"), lstripPy(s, ".;"), rstripPy(s, set)];\n`,
    });
    await run(root, ["packages/a"]);
    expect(read(root, "packages/a/src/x.ts")).toBe(
      `import { trimChars, trimEndChars, trimStartChars } from "@elpis/common";\nexport const f = (s: string, set: string) => [trimChars(s, "/"), trimStartChars(s, ".;"), trimEndChars(s, set)];\n`,
    );
  });

  it("adds the new names to an existing import of @elpis/common, or imports from the subpath in the frontend", async () => {
    const root = fixture({
      "packages/a/src/x.ts": `import { prefixePy, findPy } from "@elpis/common";\nexport const f = (s: string) => [prefixePy(s, 3), findPy(s, "a")];\n`,
      "apps/frontend/src/x.ts": `import { rstripPy } from "@elpis/common/python";\nexport const f = (s: string) => rstripPy(s, "/");\n`,
      "apps/frontend/tsconfig.json": JSON.stringify({
        extends: "../../tsconfig.json",
        compilerOptions: {
          paths: {
            "@elpis/common/python": ["../../packages/common/src/python.ts"],
            "@elpis/common/text-slicing": ["../../packages/common/src/text-slicing.ts"],
          },
        },
      }),
    });
    await run(root, ["packages/a", "apps/frontend"]);
    expect(read(root, "packages/a/src/x.ts")).toContain(`import { findPy, safeSlice } from "@elpis/common";`);
    const front = read(root, "apps/frontend/src/x.ts");
    expect(front).toContain(`import { trimEndChars } from "@elpis/common/text-slicing";`);
    expect(front).not.toContain("rstripPy");
  });

  it("leaves a call when the file already has another binding of the new name", async () => {
    const root = fixture({
      "packages/a/src/x.ts": `${imp("prefixePy")}const safeSlice = 1;\nexport const f = (s: string) => [prefixePy(s, 3), safeSlice];\n`,
    });
    const r = await run(root, ["packages/a"]);
    expect(r.helpers["prefixePy"]).toEqual({ rewritten: 0, left: { "name-clash": 1 } });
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
    const call = `import { strPy } from "@elpis/common";\nexport const a = (s: string) => strPy(s);\n`;
    const paths = [
      "packages/security/src/chiffrement.ts",
      "packages/security/src/audit.ts",
      "apps/core/src/secrets/portee.ts",
      "packages/rag/src/x.ts",
      "packages/a/test/vectors/v.ts",
      "packages/a/src/__snapshots__/s.ts",
      "packages/common/src/other.ts",
    ];
    const files: Record<string, string> = { "packages/a/src/ok.ts": call };
    for (const p of paths) files[p] = call;
    const root = fixture(files);
    const r = await run(root, ["."]);
    expect(r.excluded.sort()).toEqual([...paths, "packages/common/src/python.ts"].sort());
    for (const p of paths) expect(read(root, p)).toBe(files[p]);
    expect(read(root, "packages/a/src/ok.ts")).not.toContain("strPy");
  });

  it("the exclusion list covers the canonical files of the inventory", () => {
    for (const p of [
      "packages/security/src/audit.ts",
      "packages/security/src/audit-verification.ts",
      "packages/security/src/chiffrement.ts",
      "apps/core/src/secrets/stockage.ts",
      "packages/auth/src/oauth.ts",
      "apps/toolhost/src/mcp/desktop.ts",
      "apps/core/src/familles/bureau.ts",
      "apps/frontend/src/features/studio/a.ts",
      "apps/frontend/src/features/rag/a.ts",
      "apps/core/src/rag/chat.ts",
      "packages/bureau/src/agent.ts",
      "packages/x/test/vecteurs/a.ts",
    ])
      expect(isExcluded(p), p).toBe(true);
    for (const p of [
      "packages/security/src/ssrf.ts",
      "apps/core/src/memory/store.ts",
      "apps/core/src/memory/magasin.ts",
      "apps/core/src/context/elagage.ts",
      "packages/sandbox/src/profils.ts",
      "apps/core/src/loop/a.ts",
    ])
      expect(isExcluded(p), p).toBe(false);
  });

  it("the canonical functions are skipped by name while the rest of their file is rewritten", async () => {
    const body = (fn: string): string =>
      `${imp("stripPy", "prefixePy")}export function ${fn}(s: string): string { return stripPy(s); }\nexport function other(s: string): string { return prefixePy(s, 3); }\nexport const arrow = (s: string): string => stripPy(s);\n`;
    const root = fixture({
      "apps/core/src/memory/magasin.ts": body("computeEntryId"),
      "apps/core/src/context/elagage.ts": body("userSuffixSig"),
      "packages/sandbox/src/profils.ts": `${body("netcfgHash")}export function etiquetteDomaines(s: string): string { return s; }\n`,
      "apps/core/src/memory/other.ts": body("remember"),
    });
    const r = await run(root, ["apps", "packages/sandbox"]);
    const magasin = read(root, "apps/core/src/memory/magasin.ts");
    expect(magasin).toContain(`return stripPy(s);`);
    expect(magasin).toContain(`safeSlice(s, 0, 3)`);
    expect(magasin).toContain(`const arrow = (s: string): string => stripPy(s);`);
    expect(read(root, "apps/core/src/context/elagage.ts")).toContain(
      `userSuffixSig(s: string): string { return stripPy(s); }`,
    );
    expect(read(root, "apps/core/src/context/elagage.ts")).toContain(
      `const arrow = (s: string): string => s.trim();`,
    );
    expect(read(root, "packages/sandbox/src/profils.ts")).toContain(
      `netcfgHash(s: string): string { return stripPy(s); }`,
    );
    expect(read(root, "apps/core/src/memory/other.ts")).toContain(`return stripPy(s);`);
    expect(r.helpers["stripPy"]?.left).toEqual({
      "excluded:canonical-K8": 1,
      "excluded:memory-entry-text": 3,
      "excluded:canonical-K9": 1,
      "excluded:canonical-K10-K11": 1,
    });
  });

  it("an excluded function bound to a variable (arrow) is skipped by name too, and a name the file no longer defines fails the run", async () => {
    const root = fixture({
      "apps/core/src/turn/execution.ts": `${imp("prefixePy")}export const corpsWorker = (s: string): string => prefixePy(s, 3);\nexport const other = (s: string): string => prefixePy(s, 3);\n`,
    });
    await run(root, ["apps"]);
    const out = read(root, "apps/core/src/turn/execution.ts");
    expect(out).toContain(`const corpsWorker = (s: string): string => prefixePy(s, 3);`);
    expect(out).toContain(`const other = (s: string): string => safeSlice(s, 0, 3);`);
    const renamed = fixture({
      "apps/core/src/turn/execution.ts": `${imp("prefixePy")}export const corpsRenamed = (s: string): string => prefixePy(s, 3);\n`,
    });
    await expect(run(renamed, ["apps"])).rejects.toThrow(/corpsWorker.*does not define/);
  });

  it("computes and prints the mixed-unit files and leaves their length and cut calls", async () => {
    const root = fixture({
      "packages/a/src/mixed.ts": `${imp("longueurPy", "findPy", "stripPy", "prefixePy")}export const f = (s: string) => [longueurPy(s), findPy(s, "a"), prefixePy(s, 3), stripPy(s)];\n`,
      "packages/a/src/mixed-variable.ts": `${imp("longueurPy", "prefixePy")}export const f = (s: string, n: number) => [longueurPy(s), prefixePy(s, n)];\n`,
      "packages/a/src/literal-only.ts": `${imp("longueurPy", "prefixePy")}export const f = (s: string) => [longueurPy(s), prefixePy(s, 3)];\n`,
      "packages/a/src/find-only.ts": `${imp("findPy")}export const f = (s: string) => findPy(s, "a");\n`,
    });
    const r = await run(root, ["packages/a"]);
    expect(r.mixedUnit).toEqual(["packages/a/src/mixed-variable.ts", "packages/a/src/mixed.ts"]);
    expect(read(root, "packages/a/src/mixed.ts")).toContain(
      `[longueurPy(s), findPy(s, "a"), prefixePy(s, 3), s.trim()]`,
    );
    expect(read(root, "packages/a/src/literal-only.ts")).toContain(`[s.length, safeSlice(s, 0, 3)]`);
    expect(r.helpers["longueurPy"]?.left).toEqual({ "mixed-unit-file": 2 });
    expect(formatReport(r)).toContain("MIXED packages/a/src/mixed.ts");
  });

  it("writes nothing for a file whose new text adds a diagnostic, and reports it", async () => {
    const root = fixture({
      "packages/common/src/python.ts": COMMON.replace(
        "export function lowerPy(s: string): string",
        `export function lowerPy(s: string): "x"`,
      ),
      "packages/a/src/x.ts": `${imp("lowerPy")}export const a = (s: string) => { const v: "x" = lowerPy(s); return v; };\n`,
      "packages/a/src/y.ts": `${imp("strPy")}export const b = (s: string) => strPy(s);\n`,
    });
    const before = read(root, "packages/a/src/x.ts");
    const r = await run(root, ["packages/a"]);
    expect(read(root, "packages/a/src/x.ts")).toBe(before);
    expect(r.diagnostics).toHaveLength(1);
    expect(r.diagnostics[0]).toMatch(/packages\/a\/src\/x\.ts:\d+ TS2322/);
    expect(r.helpers["lowerPy"]).toEqual({ rewritten: 0, left: { "blocked-by-diagnostic": 1 } });
    expect(read(root, "packages/a/src/y.ts")).toBe(`export const b = (s: string) => s;\n`);
  });

  it("does not report a diagnostic the file already had", async () => {
    const root = fixture({
      "packages/a/src/x.ts": `${imp("strPy")}export const a = (s: string): number => { strPy(s); return "no"; };\n`,
    });
    const r = await run(root, ["packages/a"]);
    expect(r.diagnostics).toEqual([]);
    expect(read(root, "packages/a/src/x.ts")).toContain(`{ s; return "no"; }`);
  });

  it("reports per component: packages, apps and core feature folders", async () => {
    const root = fixture({
      "packages/a/src/x.ts": `${imp("strPy", "findPy")}export const a = (s: string) => [strPy(s), findPy(s, "a")];\n`,
      "apps/toolhost/src/x.ts": `${imp("strPy")}export const a = (s: string) => strPy(s);\n`,
      "apps/core/src/loop/x.ts": `${imp("strPy")}export const a = (s: string) => strPy(s);\n`,
      "apps/core/src/loop/y.ts": `${imp("strPy")}export const a = (s: string | undefined) => strPy(s);\n`,
    });
    const r = await run(root, ["."], { dryRun: true });
    expect(r.components["packages/a"]).toEqual({ rewritten: 1, left: { "no-rule": 1 }, files: 1 });
    expect(r.components["apps/toolhost"]).toEqual({ rewritten: 1, left: {}, files: 1 });
    expect(r.components["apps/core/loop"]).toEqual({
      rewritten: 1,
      left: { "union-with-undefined": 1 },
      files: 1,
    });
    expect(formatReport(r)).toContain(
      "apps/core/loop: rewritable 1, left 1, files 1 (union-with-undefined=1)",
    );
    expect(componentOf("apps/core/src/app.ts")).toBe("apps/core/(root files)");
    expect(componentOf("apps/core/test/a.test.ts")).toBe("apps/core/test");
    expect(componentOf("apps/frontend/src/features/a/b.ts")).toBe("apps/frontend");
  });

  it("counts a helper that has no rule and mentions the .vue files that use one", async () => {
    const root = fixture({
      "packages/a/src/x.ts": `${imp("findPy")}export const a = (s: string) => findPy(s, "a");\n`,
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
      "packages/a/src/x.ts": `${imp("strPy")}export const a = strPy("a");\n`,
    });
    await expect(run(root, ["packages/a"])).rejects.toThrow(/strictNullChecks/);
  });

  it("rejects a malformed rules table", () => {
    expect(() => validateRules([{ helper: "x" }])).toThrow();
    expect(() => validateRules([{ helper: "x", args: ["bogus"], to: "{0}" }])).toThrow();
  });
});
