// SPDX-License-Identifier: MIT
/** tools/test/lint-boundaries.test.ts — the core's import boundary names packages that exist, so a rename can never switch it off silently. */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");

/** Names of every @elpis workspace (apps, packages, frontend), without the scope. */
function workspaceNames(): Set<string> {
  const dirs = ["apps", "packages"].flatMap((d) =>
    readdirSync(path.join(ROOT, d)).map((n) => path.join(ROOT, d, n)),
  );
  dirs.push(path.join(ROOT, "frontend"));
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
