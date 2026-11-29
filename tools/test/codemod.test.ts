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
    git(root, "commit", "-qam", "renamed");
    const again = applyRenames(root, table);
    expect(again.skipped).toHaveLength(1);
    expect(git(root, "status", "--porcelain")).toBe("");
  });

  it("refuses a target name that already exists in scope and writes nothing", () => {
    const root = fixture({ ...RENAME_FILES, "src/b.ts": `${RENAME_FILES["src/b.ts"]}const read = 5;\n` });
    const table = [{ file: "src/a.ts", name: "ou", to: "read" }];
    const r = applyRenames(root, table);
    expect(r.done).toHaveLength(0);
    expect(r.refused[0]!.reason).toMatch(/read already exists/);
    expect(git(root, "status", "--porcelain")).toBe("");
  });

  it("whole-word replacement leaves member accesses alone and blocks a file with a key or a shorthand", () => {
    const ok = renameInVue(
      "<script setup>\nconst b = o.lire;\nconst c = lire();\n</script>\n",
      "lire",
      "load",
    );
    expect(ok.text).toContain("o.lire");
    expect(ok.text).toContain("= load()");
    expect(ok.members).toBe(1);
    const blocked = renameInVue(
      "<script setup>\nconst c = lire();\nconst d = { lire };\n</script>\n",
      "lire",
      "load",
    );
    expect(blocked.blocked).toHaveLength(1);
    expect(blocked.text).toContain("= lire();");
  });

  it("finds script blocks whatever the tag case and with blanks or attributes in the end tag", () => {
    for (const [open, close] of [
      ["<script setup>", "</script>"],
      ["<SCRIPT setup>", "</SCRIPT>"],
      ['<Script lang="ts">', "</sCrIpT>"],
      ["<script>", "</script >"],
      ["<script>", "</script\t\n foo>"],
    ]) {
      const r = renameInVue(`${open}\nconst c = lire();\n${close}\n`, "lire", "load");
      expect(r.text, open + close).toBe(`${open}\nconst c = load();\n${close}\n`);
      expect(r.count).toBe(1);
    }
    const scripts = renameInVue("<scripts>lire()</scripts><script>lire()</scriptx></script>", "lire", "load");
    expect(scripts.text).toBe("<scripts>lire()</scripts><script>load()</scriptx></script>");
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

describe("move.mts, chained and interrupted runs", () => {
  const CHAIN_FILES = {
    "apps/core/src/boucle/a.ts": "export const a = 1;\n",
    "apps/core/src/b.ts": 'import { a } from "./boucle/a.ts";\nexport const b = a;\n',
    "frontend/x.ts":
      'import { a } from "../apps/core/src/boucle/a.ts";\nconst g = import.meta.glob(["../apps/core/src/boucle/*.ts", "!../apps/core/src/boucle/skip.ts"]);\nexport default a;\n',
    "py/job.py": "# apps/core/src/boucle/job.py — a job\nprint(1)\n",
    "apps/core/src/boucle/job.py": "# apps/core/src/boucle/job.py — a job\nprint(1)\n",
    "eslint.config.mjs": 'export default ["apps/core/src/boucle/**/*.ts"];\n',
  };
  const CHAIN = [
    { from: "apps/core", to: "apps/kernel" },
    { from: "apps/kernel/src/boucle", to: "apps/kernel/src/loop" },
  ];

  it("composes entries in table order for specifiers, globs, headers and path strings", () => {
    const root = fixture(CHAIN_FILES);
    applyMoves(root, CHAIN);
    expect(read(root, "frontend/x.ts")).toBe(
      'import { a } from "../apps/kernel/src/loop/a.ts";\nconst g = import.meta.glob(["../apps/kernel/src/loop/*.ts", "!../apps/kernel/src/loop/skip.ts"]);\nexport default a;\n',
    );
    expect(read(root, "apps/kernel/src/b.ts")).toContain('"./loop/a.ts"');
    expect(read(root, "apps/kernel/src/loop/job.py")).toBe(
      "# apps/kernel/src/loop/job.py — a job\nprint(1)\n",
    );
    expect(read(root, "eslint.config.mjs")).toBe('export default ["apps/kernel/src/loop/**/*.ts"];\n');
  });

  it("composes a file moved next to its importer and then its folder moved", () => {
    const root = fixture({
      "src/old/a.ts": "export const a = 1;\n",
      "src/old/b.ts": 'import { a } from "./a.ts";\nexport default a;\n',
      "src/use.ts": 'import b from "./old/b.ts";\nimport { a } from "./old/a.ts";\nexport { a, b };\n',
    });
    applyMoves(root, [
      { from: "src/old/a.ts", to: "src/new/a.ts" },
      { from: "src/new", to: "src/final" },
    ]);
    expect(read(root, "src/use.ts")).toBe(
      'import b from "./old/b.ts";\nimport { a } from "./final/a.ts";\nexport { a, b };\n',
    );
    expect(read(root, "src/old/b.ts")).toContain('from "../final/a.ts"');
  });

  it("handles an inner entry listed before its outer folder", () => {
    const root = fixture({
      "x/in/a.ts": "export const a = 1;\n",
      "use.ts": 'import { a } from "./x/in/a.ts";\nexport default a;\n',
    });
    applyMoves(root, [
      { from: "x/in", to: "x/inner" },
      { from: "x", to: "y" },
    ]);
    expect(read(root, "use.ts")).toContain('"./y/inner/a.ts"');
  });

  it("recovers after a crash between git mv and the rewrite, and rewrites nothing twice", () => {
    const root = fixture(CHAIN_FILES);
    expect(() =>
      applyMoves(root, CHAIN, {
        beforeRewrite: () => {
          throw new Error("crash");
        },
      }),
    ).toThrow("crash");
    expect(read(root, "frontend/x.ts")).toContain("apps/core/src/boucle/a.ts");
    const report = applyMoves(root, CHAIN);
    expect(report.applied).toHaveLength(2);
    expect(read(root, "frontend/x.ts")).toContain('"../apps/kernel/src/loop/a.ts"');
    const snapshot = git(root, "diff", "HEAD");
    expect(applyMoves(root, CHAIN).applied).toHaveLength(0);
    expect(git(root, "diff", "HEAD")).toBe(snapshot);
  });

  it("validates the whole table before the first move", () => {
    const root = fixture(CHAIN_FILES);
    expect(() =>
      applyMoves(root, [
        { from: "apps/core", to: "apps/kernel" },
        { from: "missing", to: "elsewhere" },
      ]),
    ).toThrow(/source missing/);
    expect(read(root, "apps/core/src/b.ts")).toContain("boucle");
  });

  it("does not rewrite the bare word of a single-segment entry, and lists it", () => {
    const root = fixture({
      "boucle/a.ts": "export const a = 1;\n",
      "notes.txt": "see boucle for details\n",
      "run.sh": "cd boucle/x\n",
    });
    const report = applyMoves(root, [{ from: "boucle", to: "loop" }]);
    expect(read(root, "notes.txt")).toBe("see boucle for details\n");
    expect(read(root, "run.sh")).toBe("cd boucle/x\n");
    expect(report.leftovers.map((l) => l.file)).toContain("run.sh");
  });
});

describe("move.mts, stale relative paths", () => {
  it("flags relative strings in any text file that point at an old path, and segment sequences", () => {
    const root = fixture({
      "packages/commun/src/a.ts": "export const a = 1;\n",
      "packages/commun/src/service.timer": "ExecStart=../x\n",
      "deploy/job.timer": "Exec=../packages/commun/src/a.ts\n",
      "deploy/style.css": '@import url("../packages/commun/src/a.css");\n',
      "web/index.html": '<script src="../packages/commun/src/a.ts"></script>\n',
      "web/tpl.ts":
        "const p = `${root}/packages/commun/src`;\nconst q = join(root, 'packages', 'commun', 'src');\n",
      "web/ok.ts": 'import "../deploy/job.timer";\n',
      "packages/commun/src/run.conf": "include ./other.conf\ninclude ../src/a.ts\n",
      "packages/commun/src/other.conf": "x\n",
    });
    const report = applyMoves(root, [{ from: "packages/commun", to: "packages/common" }]);
    const flagged = report.leftovers.map((l) => l.file);
    expect(flagged).toEqual(expect.arrayContaining(["deploy/job.timer", "web/tpl.ts"]));
    expect(flagged).not.toContain("web/ok.ts");
    expect(flagged).not.toContain("packages/common/src/run.conf");
    expect(report.leftovers.some((l) => l.reason.includes("separate segments"))).toBe(true);
    expect(report.leftovers.some((l) => l.file === "web/index.html")).toBe(true);
    expect(report.leftovers.some((l) => l.file === "deploy/style.css")).toBe(true);
  });

  it("flags a relative reference left in a moved file that no longer resolves", () => {
    const root = fixture({
      "a/x.txt": "../shared/data.txt\n",
      "shared/data.txt": "d\n",
    });
    const report = applyMoves(root, [{ from: "a", to: "deep/er/a" }]);
    expect(report.leftovers.map((l) => l.file)).toContain("deep/er/a/x.txt");
  });
});

describe("rename.mts, atomic and cautious", () => {
  it("refuses a dirty working tree", () => {
    const root = fixture(RENAME_FILES);
    writeFileSync(join(root, "src/c.ts"), "export const read = 4;\n");
    expect(() => applyRenames(root, [{ file: "src/a.ts", name: "lire", to: "load" }])).toThrow(/uncommitted/);
  });

  it("changes no file when a .vue file clashes, and prints the manual list", () => {
    const root = fixture({
      ...RENAME_FILES,
      "src/View.vue": `${RENAME_FILES["src/View.vue"]}<script lang="ts">const load = 1;</script>\n`,
    });
    const r = applyRenames(root, [{ file: "src/a.ts", name: "lire", to: "load" }]);
    expect(r.refused[0]!.reason).toMatch(/load already appears/);
    expect(git(root, "status", "--porcelain")).toBe("");
  });

  it("renames inside template literals and leaves a file with prop keys or slot scopes untouched", () => {
    const root = fixture({
      ...RENAME_FILES,
      "src/Tpl.vue":
        '<script setup lang="ts">\nimport { lire } from "./a.ts";\nconst s = `a ${lire(1)} b`;\n</script>\n<template><i /></template>\n',
      "src/Props.vue":
        '<script setup lang="ts">\nimport { lire } from "./a.ts";\ndefineProps<{ a: string; lire: number }>();\nconst z = lire(1);\n</script>\n<template><i /></template>\n',
      "src/Slot.vue":
        '<script setup lang="ts">\nimport { lire } from "./a.ts";\n</script>\n<template><Foo #default="{ lire }">{{ lire(1) }}</Foo></template>\n',
    });
    const r = applyRenames(root, [{ file: "src/a.ts", name: "lire", to: "load" }]);
    expect(read(root, "src/Tpl.vue")).toContain("`a ${load(1)} b`");
    expect(read(root, "src/Props.vue")).toContain("lire: number");
    expect(read(root, "src/Props.vue")).toContain("lire(1)");
    expect(read(root, "src/Slot.vue")).toContain("{ lire }");
    expect(r.manual.some((m) => m.startsWith("src/Props.vue"))).toBe(true);
    expect(r.manual.some((m) => m.startsWith("src/Slot.vue"))).toBe(true);
  });

  it("ignores a .vue file that imports the same name from another module, and reports `.name` members", () => {
    const root = fixture({
      ...RENAME_FILES,
      "src/other.ts": "export function lire(): void {}\n",
      "src/Other.vue":
        '<script setup lang="ts">\nimport { lire } from "./other.ts";\nlire();\n</script>\n<template><i /></template>\n',
      "src/Ns.vue":
        '<script setup lang="ts">\nimport { lire } from "./a.ts";\nimport * as m from "./a.ts";\nm.lire(1);\nlire(2);\n</script>\n<template><i /></template>\n',
    });
    const r = applyRenames(root, [{ file: "src/a.ts", name: "lire", to: "load" }]);
    expect(read(root, "src/Other.vue")).toContain("lire();");
    expect(read(root, "src/Ns.vue")).toContain("m.lire(1);");
    expect(r.manual.some((m) => m.startsWith("src/Ns.vue") && m.includes(".lire"))).toBe(true);
  });

  it("reports quoted string references to the old name", () => {
    const root = fixture({ ...RENAME_FILES, "src/names.ts": 'export const label = "lire";\n' });
    const r = applyRenames(root, [{ file: "src/a.ts", name: "lire", to: "load" }]);
    expect(r.strings.some((s) => s.includes("src/names.ts"))).toBe(true);
  });
});

describe("lot-to-pr.sh, binary files and failures", () => {
  const script = join(import.meta.dirname, "..", "lot-to-pr.sh");

  it("carries a binary file and keeps test-only vitest files out", () => {
    const root = fixture({ "src/a.ts": "one\n", "vitest.config.mts": "x\n" });
    git(root, "switch", "-q", "-c", "wip/bin");
    writeFileSync(join(root, "src/logo.png"), Buffer.from([0, 1, 2, 255, 254, 0, 7]));
    writeFileSync(join(root, "vitest.config.mts"), "y\n");
    writeFileSync(join(root, "vitest.guard.mts"), "g\n");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "lot");
    execFileSync("bash", [script, "wip/bin", "main"], { cwd: root, encoding: "utf8" });
    expect(git(root, "diff", "--cached", "--name-only").trim()).toBe("src/logo.png");
    expect(readFileSync(join(root, "src/logo.png")).equals(Buffer.from([0, 1, 2, 255, 254, 0, 7]))).toBe(
      true,
    );
  });

  it("goes back to the original branch and creates no lot branch when the patch does not apply", () => {
    const root = fixture({ "src/a.ts": "one\n" });
    git(root, "switch", "-q", "-c", "base");
    writeFileSync(join(root, "src/a.ts"), "two\n");
    git(root, "commit", "-qam", "base change");
    git(root, "switch", "-q", "-c", "wip/x");
    writeFileSync(join(root, "src/a.ts"), "three\n");
    git(root, "commit", "-qam", "lot");
    git(root, "switch", "-q", "main");
    writeFileSync(join(root, "src/a.ts"), "diverged\n");
    git(root, "commit", "-qam", "main moved");
    git(root, "switch", "-q", "wip/x");
    expect(() => execFileSync("bash", [script, "wip/x", "base"], { cwd: root, stdio: "pipe" })).toThrow();
    expect(git(root, "branch", "--show-current").trim()).toBe("wip/x");
    expect(git(root, "branch", "--list", "lot/*").trim()).toBe("");
    expect(git(root, "status", "--porcelain")).toBe("");
  });
});
