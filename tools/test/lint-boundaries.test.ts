// SPDX-License-Identifier: MIT
/** tools/test/lint-boundaries.test.ts — lint guards that must never switch off silently: the core import boundary and the ban on new Python-emulation imports. */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");

/** Names of every @elpis workspace (apps, packages), without the scope. */
function workspaceNames(): Set<string> {
  const dirs = ["apps", "packages"].flatMap((d) =>
    readdirSync(path.join(ROOT, d)).map((n) => path.join(ROOT, d, n)),
  );
  return new Set(
    dirs
      .map((d) => path.join(d, "package.json"))
      .filter((f) => existsSync(f))
      .map((f) => String((JSON.parse(readFileSync(f, "utf8")) as { name?: unknown }).name ?? ""))
      .filter((n) => n.startsWith("@elpis/"))
      .map((n) => n.slice("@elpis/".length)),
  );
}

describe("core import boundary", () => {
  it("every package the restricted-imports rule names exists, and the sandbox package is among them", async () => {
    const config = (await new ESLint({ cwd: ROOT }).calculateConfigForFile(
      path.join(ROOT, "apps/core/src/composition.ts"),
    )) as { rules?: Record<string, unknown> };
    const rule = JSON.stringify(config.rules?.["no-restricted-imports"] ?? null);
    const named = new Set([...rule.matchAll(/@elpis\/([a-z][a-z0-9-]*)/g)].map((m) => m[1] ?? ""));
    const existing = workspaceNames();
    expect(named.has("sandbox")).toBe(true);
    expect([...named].filter((n) => !existing.has(n))).toEqual([]);
  });
});

describe("Python-emulation helpers", () => {
  it("an import of a legacy folder is refused outside the frozen zones, allowed inside", async () => {
    const eslint = new ESLint({ cwd: ROOT });
    const source = [
      'import { veritePy } from "@elpis/common/legacy";',
      'import { lire } from "@elpis/common";',
      "export const probe = [veritePy, lire];",
      "",
    ].join("\n");
    const refused = async (file: string): Promise<number> => {
      const [result] = await eslint.lintText(source, { filePath: path.join(ROOT, file) });
      return (result?.messages ?? []).filter((m) => m.ruleId === "elpis/legacy-path").length;
    };
    expect(await refused("apps/core/src/version.ts")).toBe(1);
    expect(await refused("packages/bureau/src/session.ts")).toBe(0);
  });
});
