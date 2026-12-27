// SPDX-License-Identifier: MIT
/** tools/test/scope.test.ts — path to component mapping and verdict of tools/scope.mts. */
import { describe, expect, it } from "vitest";
import { componentOf, evaluate, jsonAt } from "../scope.mts";

describe("componentOf", () => {
  it.each([
    ["packages/db/src/x.ts", "db"],
    ["packages/contracts/src/rest/chats.ts", "contracts:chats"],
    ["apps/core/src/chat/routes-chats.ts", "core:chat"],
    ["apps/core/src/auth/a.ts", "core:auth"],
    ["apps/core/test/auth/a.test.ts", "core:auth"],
    ["apps/core/test/chats.test.ts", "core"],
    ["apps/core/test/vecteurs/a.json", "core"],
    ["apps/core/test/parite/a.ts", "core"],
    ["apps/toolhost/test/mcp/a.test.ts", "toolhost:mcp"],
    ["apps/core/src/main.ts", "core:infra"],
    ["apps/core/scripts/construire.ts", "core:infra"],
    ["apps/frontend/src/features/chat/a.ts", "web:chat"],
    ["apps/frontend/src/components/admin/A.vue", "web:admin"],
    ["apps/frontend/test/auth/a.test.ts", "web:auth"],
    ["apps/frontend/vite.config.mts", "web:infra"],
    ["install.sh", "installer"],
    ["deploy/x/y.py", "installer"],
    ["services/browser/src/a.ts", "services"],
    ["services/sandbox-agent/server.py", "services"],
    ["rag_app/a.py", "rag_app"],
  ])("%s -> %s", (path, expected) => expect(componentOf(path)).toBe(expected));

  it.each([
    "changes/fixed/a.md",
    "package-lock.json",
    "tools/demo/package-lock.json",
    "eslint-suppressions.json",
    ".git-blame-ignore-revs",
    "docs/a.md",
    "README.md",
    "package.json",
    "vitest.config.mts",
    "tests/a/b.test.ts",
    "tools/scope.mts",
    ".github/workflows/scope.yml",
    "THIRD_PARTY_LICENSES",
  ])("%s is free", (path) => expect(componentOf(path)).toBeNull());
});

describe("evaluate", () => {
  const two = ["packages/db/src/a.ts", "packages/http/src/a.ts"];
  const dependencies = { core: ["db", "contracts"], web: ["contracts"], toolhost: ["db"] };

  it("one component passes, free files do not count", () => {
    expect(evaluate(["packages/db/src/a.ts", "package-lock.json", "docs/a.md"], []).ok).toBe(true);
  });
  const three = [...two, "packages/rag/src/a.ts"];
  it("two components pass, three fail with no public entry and no label", () => {
    const r = evaluate(two, []);
    expect(r.components).toEqual(["db", "http"]);
    expect(r.unexplained).toEqual(["db", "http"]);
    expect(r.ok).toBe(true);
    expect(evaluate(three, []).ok).toBe(false);
  });
  it("the features of one app count as one component", () => {
    const features = ["auth", "chat", "files", "memory"].map((f) => `apps/core/src/${f}/a.ts`);
    expect(evaluate(features, []).ok).toBe(true);
    expect(
      evaluate([...features, "apps/toolhost/src/sandbox/a.ts", "apps/frontend/src/features/chat/a.ts"], [])
        .ok,
    ).toBe(false);
  });
  it("one feature across the apps and the packages counts as one component", () => {
    const routines = [
      "apps/core/src/routines/a.ts",
      "apps/toolhost/src/routines/a.ts",
      "apps/frontend/src/components/routines/A.vue",
      "packages/routines/src/a.ts",
    ];
    const one = evaluate(routines, []);
    expect(one.unexplained).toHaveLength(4);
    expect(one.groups).toEqual(["routines"]);
    expect(one.ok).toBe(true);
    const three = evaluate(
      [...routines, "apps/core/src/memory/a.ts", "apps/frontend/src/features/skills/a.ts"],
      [],
    );
    expect(three.groups).toEqual(["memory", "routines", "skills"]);
    expect(three.ok).toBe(false);
  });
  it("`common` names no feature: the package and the interface folder stay apart", () => {
    const paths = [
      "packages/common/src/a.ts",
      "apps/frontend/src/components/common/A.vue",
      "apps/core/src/routines/a.ts",
    ];
    expect(evaluate(paths, []).ok).toBe(false);
  });
  it("the files outside the folders of an app are never merged across the apps", () => {
    const roots = ["apps/core/src/main.ts", "apps/frontend/vite.config.mts", "apps/toolhost/src/app.ts"];
    expect(evaluate(roots, []).ok).toBe(false);
  });
  it("a label makes the verdict pass", () => {
    expect(evaluate(three, ["mechanical"]).ok).toBe(true);
    expect(evaluate(three, ["cross-component"]).ok).toBe(true);
    expect(evaluate(three, ["other"]).ok).toBe(false);
  });
  it("a public entry explains itself, so one other component may remain", () => {
    expect(evaluate([...three, "packages/db/src/index.ts"], [], { dependencies }).ok).toBe(true);
    expect(
      evaluate([...three, "packages/db/src/index.ts", "packages/x/src/a.ts"], [], { dependencies }).ok,
    ).toBe(false);
  });
  it("a changed public entry explains its dependents", () => {
    const paths = [
      "packages/db/src/index.ts",
      "apps/core/src/auth/a.ts",
      "apps/core/src/chat/a.ts",
      "apps/toolhost/src/sandbox/a.ts",
    ];
    expect(evaluate(paths, [], { dependencies }).unexplained).toEqual([]);
    expect(
      evaluate([...paths, "packages/http/src/a.ts", "packages/rag/src/a.ts"], [], { dependencies })
        .unexplained,
    ).toEqual(["http", "rag"]);
    expect(
      evaluate([...paths, "packages/http/src/a.ts", "packages/rag/src/a.ts", "packages/x/src/a.ts"], [], {
        dependencies,
      }).ok,
    ).toBe(false);
  });
  it("contracts explain core routes and the web features only", () => {
    const paths = [
      "packages/contracts/src/rest/chats.ts",
      "apps/core/src/chat/routes-chats.ts",
      "apps/frontend/src/features/chat/a.ts",
      "apps/core/src/auth/a.ts",
    ];
    expect(evaluate(paths, [], { dependencies }).unexplained).toEqual(["core:auth"]);
  });
  it("an app folder public entry explains its app", () => {
    const paths = [
      "apps/core/src/auth/index.ts",
      "apps/core/src/chat/a.ts",
      "apps/toolhost/src/sandbox/a.ts",
    ];
    expect(evaluate(paths, []).unexplained).toEqual(["toolhost:sandbox"]);
  });
  it("a package.json counts only when its name or exports changed", () => {
    const paths = ["packages/db/package.json", "packages/http/src/a.ts", "packages/rag/src/a.ts"];
    expect(evaluate(paths, [], { exportsChanged: () => false }).ok).toBe(false);
    expect(evaluate(paths, [], { exportsChanged: () => true }).ok).toBe(true);
  });
  it("top-level app tests are absorbed by the app folders", () => {
    expect(evaluate(["apps/core/test/chats.test.ts", "apps/core/src/auth/a.ts"], []).components).toEqual([
      "core:auth",
    ]);
    expect(evaluate(["apps/core/test/chats.test.ts"], []).components).toEqual(["core"]);
  });
});

describe("jsonAt", () => {
  const failing = (stderr: string) => () => {
    throw Object.assign(new Error("git failed"), { stderr });
  };

  it("parses the file", () => {
    expect(jsonAt("HEAD", "a.json", () => '{"name":"x"}')).toEqual({ name: "x" });
  });
  it("returns null when the file is missing at that revision", () => {
    expect(jsonAt("HEAD", "a.json", failing("fatal: path 'a.json' does not exist in 'HEAD'"))).toBeNull();
    expect(
      jsonAt("HEAD", "a.json", failing("fatal: path 'a.json' exists on disk, but not in 'HEAD'")),
    ).toBeNull();
  });
  it("rethrows any other git error", () => {
    expect(() => jsonAt("nope", "a.json", failing("fatal: invalid object name 'nope'."))).toThrow(
      "git failed",
    );
  });
  it("rethrows invalid JSON", () => {
    expect(() => jsonAt("HEAD", "a.json", () => "{")).toThrow();
  });
});
