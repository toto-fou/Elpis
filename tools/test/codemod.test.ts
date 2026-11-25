// SPDX-License-Identifier: MIT
/** tools/test/codemod.test.ts — move.mts, rename.mts and lot-to-pr.sh on throwaway git repositories. */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { applyMoves } from "../codemod/move.mts";
import { applyRenames, renameInVue } from "../codemod/rename.mts";

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const git = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, encoding: "utf8" });

/** A committed repository holding the given files. */
function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "codemod-"));
  dirs.push(root);
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "t@example.org");
  git(root, "config", "user.name", "t");
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), c);
  }
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "fixture");
  return root;
}
const read = (root: string, p: string): string => readFileSync(join(root, p), "utf8");

const MOVE_FILES = {
  "package.json": '{"workspaces":["packages/*","apps/*"]}\n',
  "packages/commun/package.json":
    '{"name":"@elpis/commun","exports":{".":"./src/index.ts","./util":"./src/util.ts"}}\n',
  "packages/commun/src/index.ts":
    '// SPDX-License-Identifier: MIT\n/** packages/commun/src/index.ts — barrel */\nexport * from "./util.ts";\n',
  "packages/commun/src/util.ts": "export const x = 1;\n",
  "packages/commun/test/util.test.ts": 'import { x } from "../src/util.ts";\nexport default x;\n',
  "apps/core/package.json": '{"name":"@elpis/core","dependencies":{"@elpis/commun":"*"}}\n',
  "apps/core/src/main.ts": [
    'import { x } from "@elpis/commun";',
    'import { y } from "@elpis/commun/util";',
    'import { z } from "../../../packages/commun/src/util.ts";',
    'import { a } from "./boucle/a.ts";',
    'import { b } from "./boucle";',
    'const m = import.meta.glob("../../../packages/commun/src/*.ts");',
    'vi.mock("./boucle/a.ts");',
    'const later = await import("./boucle/a.js");',
    "",
  ].join("\n"),
  "apps/core/src/boucle/a.ts":
    '/** apps/core/src/boucle/a.ts — a */\nimport { w } from "../main.ts";\nimport { x } from "@elpis/commun";\n',
  "apps/core/src/boucle/index.ts": 'export * from "./a.ts";\n',
  "frontend/App.vue":
    '<script setup lang="ts">\nimport { z } from "../packages/commun/src/util.ts";\nimport "../apps/core/src/boucle/a.ts";\n</script>\n<template><i /></template>\n',
  "eslint.config.mjs":
    'export default [{ files: ["packages/commun/src/**/*.ts"] }, { ignores: ["apps/core/src/boucle/**"] }];\n',
  "vitest.config.mts": 'export default { dir: "../commun/src" };\n',
  "docs/a.md": "See packages/commun and @elpis/commun.\n",
};
const MOVE_TABLE = [
  { from: "packages/commun", to: "packages/common" },
  { from: "apps/core/src/boucle", to: "apps/core/src/loop" },
];

describe("move.mts", () => {
  it("rewrites specifiers, package names, headers and path strings, and reports the leftovers", () => {
    const root = fixture(MOVE_FILES);
    const report = applyMoves(root, MOVE_TABLE);
    expect(report.applied).toHaveLength(2);
    expect(read(root, "apps/core/src/main.ts")).toBe(
      [
        'import { x } from "@elpis/common";',
        'import { y } from "@elpis/common/util";',
        'import { z } from "../../../packages/common/src/util.ts";',
        'import { a } from "./loop/a.ts";',
        'import { b } from "./loop";',
        'const m = import.meta.glob("../../../packages/common/src/*.ts");',
        'vi.mock("./loop/a.ts");',
        'const later = await import("./loop/a.js");',
        "",
      ].join("\n"),
    );
    expect(read(root, "apps/core/src/loop/a.ts")).toBe(
      '/** apps/core/src/loop/a.ts — a */\nimport { w } from "../main.ts";\nimport { x } from "@elpis/common";\n',
    );
    expect(read(root, "packages/common/src/index.ts")).toContain(
      "/** packages/common/src/index.ts — barrel */",
    );
    expect(read(root, "packages/common/package.json")).toContain('"name":"@elpis/common"');
    expect(read(root, "apps/core/package.json")).toContain('"@elpis/common":"*"');
    expect(read(root, "frontend/App.vue")).toContain('from "../packages/common/src/util.ts"');
    expect(read(root, "frontend/App.vue")).toContain('import "../apps/core/src/loop/a.ts"');
    expect(read(root, "eslint.config.mjs")).toContain('"packages/common/src/**/*.ts"');
    expect(read(root, "eslint.config.mjs")).toContain('"apps/core/src/loop/**"');
    expect(read(root, "packages/common/test/util.test.ts")).toContain('"../src/util.ts"');
    expect(read(root, "docs/a.md")).toBe("See packages/commun and @elpis/commun.\n");
    const flagged = report.leftovers.map((l) => `${l.file}:${l.line}`);
    expect(flagged).toContain("vitest.config.mts:1");
    expect(flagged).toContain("docs/a.md:1");
    expect(flagged).not.toContain("eslint.config.mjs:1");
  });

  it("is a no-op the second time", () => {
    const root = fixture(MOVE_FILES);
    applyMoves(root, MOVE_TABLE);
    const snapshot = git(root, "status", "--porcelain") + git(root, "diff", "HEAD");
    const again = applyMoves(root, MOVE_TABLE);
    expect(again.applied).toHaveLength(0);
    expect(again.skipped).toHaveLength(2);
    expect(again.touched).toHaveLength(0);
    expect(git(root, "status", "--porcelain") + git(root, "diff", "HEAD")).toBe(snapshot);
  });

  it("refuses a table whose source is missing and whose target is absent", () => {
    const root = fixture(MOVE_FILES);
    expect(() => applyMoves(root, [{ from: "nope", to: "other" }])).toThrow(/source missing/);
    expect(() => applyMoves(root, [{ from: "../x", to: "y" }])).toThrow(/bad path/);
  });
});

const RENAME_FILES = {
  "tsconfig.json":
    '{"compilerOptions":{"target":"ES2023","module":"NodeNext","moduleResolution":"NodeNext","allowImportingTsExtensions":true,"noEmit":true,"strict":true,"types":[]},"include":["src"]}\n',
  "src/a.ts": "export function lire(n: number): number {\n  return n;\n}\nexport const ou = 1;\n",
  "src/b.ts":
    'import { lire, ou } from "./a.ts";\nexport const o = { lire };\nexport const y = lire(1) + ou;\nexport const lireur = 2;\nexport const text = "lire";\n',
  "src/c.ts": "export const read = 3;\n",
  "src/View.vue":
    '<script setup lang="ts">\nimport { lire } from "./a.ts";\nconst v = lire(2);\nconst lireur = 1;\n</script>\n<template><p :title="lire(1)">{{ lire(3) + lireur }}</p></template>\n',
};

describe("rename.mts", () => {
  it("renames through the language service and in .vue by whole word, then is idempotent", () => {
    const root = fixture(RENAME_FILES);
    const table = [{ file: "src/a.ts", name: "lire", to: "load" }];
    const report = applyRenames(root, table);
    expect(report.manual).toEqual([]);
    expect(report.done[0]!.files).toEqual({ "src/a.ts": 1, "src/b.ts": 3 });
    expect(read(root, "src/a.ts")).toContain("export function load(");
    expect(read(root, "src/b.ts")).toBe(
      'import { load, ou } from "./a.ts";\nexport const o = { lire: load };\nexport const y = load(1) + ou;\nexport const lireur = 2;\nexport const text = "lire";\n',
    );
    const vue = read(root, "src/View.vue");
    expect(vue).toContain('import { load } from "./a.ts";');
    expect(vue).toContain("const v = load(2);");
    expect(vue).toContain(':title="load(1)"');
    expect(vue).toContain("{{ load(3) + lireur }}");
    const before = git(root, "diff");
    const again = applyRenames(root, table);
    expect(again.skipped).toHaveLength(1);
    expect(git(root, "diff")).toBe(before);
  });

  it("refuses a target name that already exists in scope and writes nothing", () => {
    const root = fixture({ ...RENAME_FILES, "src/b.ts": `${RENAME_FILES["src/b.ts"]}const read = 5;\n` });
    const table = [{ file: "src/a.ts", name: "ou", to: "read" }];
    const r = applyRenames(root, table);
    expect(r.done).toHaveLength(0);
    expect(r.refused[0]!.reason).toMatch(/read already exists/);
    expect(git(root, "status", "--porcelain")).toBe("");
  });

  it("whole-word replacement leaves property names and keys alone", () => {
    const r = renameInVue(
      "<script setup>\nconst a = { lire: 1 };\nconst b = o.lire;\nconst c = lire();\nconst d = { lire };\n</script>\n",
      "lire",
      "load",
    );
    expect(r.text).toContain("{ lire: 1 }");
    expect(r.text).toContain("o.lire");
    expect(r.text).toContain("= load()");
    expect(r.manual).toBe(2);
  });
});

describe("lot-to-pr.sh", () => {
  const script = join(import.meta.dirname, "..", "lot-to-pr.sh");

  it("stages the lot's diff without tests on a lot branch cut from main, and does not push", () => {
    const root = fixture({ "src/a.ts": "one\n", "src/test/a.test.ts": "t1\n", "tests/x.ts": "x\n" });
    git(root, "switch", "-q", "-c", "wip/3.1-demo");
    writeFileSync(join(root, "src/a.ts"), "two\n");
    writeFileSync(join(root, "src/test/a.test.ts"), "t2\n");
    writeFileSync(join(root, "tests/x.ts"), "y\n");
    writeFileSync(join(root, "src/new.ts"), "new\n");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "lot");
    execFileSync("bash", [script, "wip/3.1-demo", "main"], { cwd: root, encoding: "utf8" });
    expect(git(root, "branch", "--show-current").trim()).toBe("lot/3.1-demo");
    expect(git(root, "diff", "--cached", "--name-only").trim().split("\n").sort()).toEqual([
      "src/a.ts",
      "src/new.ts",
    ]);
    expect(read(root, "src/test/a.test.ts")).toBe("t1\n");
    expect(() =>
      execFileSync("bash", [script, "wip/3.1-demo", "main"], { cwd: root, stdio: "pipe" }),
    ).toThrow();
  });
});
