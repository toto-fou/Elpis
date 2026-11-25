// SPDX-License-Identifier: MIT
/** tools/test/scope.test.ts — path to component mapping and verdict of tools/scope.mts. */
import { describe, expect, it } from "vitest";
import { componentOf, evaluate } from "../scope.mts";

describe("componentOf", () => {
  it.each([
    ["packages/db/src/x.ts", "db"],
    ["packages/contracts/src/rest/chats.ts", "contracts:chats"],
    ["apps/core/src/familles/chats.ts", "core:routes"],
    ["apps/core/src/auth/a.ts", "core:auth"],
    ["apps/toolhost/test/mcp/a.test.ts", "toolhost:mcp"],
    ["apps/core/src/main.ts", "core:infra"],
    ["frontend/src/features/chat/a.ts", "web:chat"],
    ["frontend/src/components/admin/A.vue", "web:admin"],
    ["frontend/test/auth/a.test.ts", "web:auth"],
    ["frontend/vite.config.mts", "web:infra"],
    ["install.sh", "installer"],
    ["deploy/x/y.py", "installer"],
    ["docs/a.md", "docs"],
    ["README.md", "docs"],
    ["browser-service/src/a.ts", "browser-service"],
  ])("%s -> %s", (path, expected) => expect(componentOf(path)).toBe(expected));

  it.each([
    "changes/fixed/a.md",
    "package-lock.json",
    "tools/demo/package-lock.json",
    "eslint-suppressions.json",
    ".git-blame-ignore-revs",
  ])("%s is free", (path) => expect(componentOf(path)).toBeNull());
});

describe("evaluate", () => {
  const two = ["packages/db/src/a.ts", "docs/a.md", "changes/fixed/x.md"];

  it("one component passes, free files do not count", () => {
    expect(evaluate(["packages/db/src/a.ts", "package-lock.json"], []).ok).toBe(true);
  });
  it("two components fail with no public entry and no label", () => {
    const r = evaluate(two, []);
    expect(r.components).toEqual(["db", "docs"]);
    expect(r.ok).toBe(false);
  });
  it("a label or a public entry makes the verdict pass", () => {
    expect(evaluate(two, ["mechanical"]).ok).toBe(true);
    expect(evaluate(two, ["cross-component"]).ok).toBe(true);
    expect(evaluate([...two, "packages/db/src/index.ts"], []).ok).toBe(true);
    expect(evaluate(two, ["other"]).ok).toBe(false);
  });
});
