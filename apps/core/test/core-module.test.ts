// SPDX-License-Identifier: MIT
/** apps/core/test/core-module.test.ts — module runner: mode filter, wiring order per stage, extensions and route families collected in module order. */
import { describe, expect, it } from "vitest";

import { jobsOf, memoKey, moduleExtensions, moduleRoutes, wireModules } from "../src/core-module";
import type { CoreContext, CoreModule } from "../src/core-module";
import type { Famille } from "../src/routes";

const family = (nom: string): Famille => ({ nom, routes: [] });

function contextOf(mode: "main" | "admin", jobs: unknown = null): CoreContext {
  return { mode, jobs } as unknown as CoreContext;
}

describe("core module runner", () => {
  it("runs the wiring of a stage in module order and skips the other modes", async () => {
    const seen: string[] = [];
    const modules: CoreModule[] = [
      { name: "a", wire: { bus: () => void seen.push("a") } },
      { name: "main-only", modes: ["main"], wire: { bus: () => void seen.push("main-only") } },
      { name: "b", wire: { bus: async () => void seen.push("b"), jobs: () => void seen.push("b-jobs") } },
    ];
    await wireModules(modules, contextOf("admin"), "bus");
    expect(seen).toEqual(["a", "b"]);
    await wireModules(modules, contextOf("main"), "bus");
    expect(seen).toEqual(["a", "b", "a", "main-only", "b"]);
    await wireModules(modules, contextOf("main"), "jobs");
    expect(seen.at(-1)).toBe("b-jobs");
  });

  it("a failing wiring step rejects and the later modules do not run", async () => {
    const seen: string[] = [];
    const modules: CoreModule[] = [
      {
        name: "broken",
        wire: {
          auth: () => {
            throw new Error("boom");
          },
        },
      },
      { name: "after", wire: { auth: () => void seen.push("after") } },
    ];
    await expect(wireModules(modules, contextOf("main"), "auth")).rejects.toThrow("boom");
    expect(seen).toEqual([]);
  });

  it("collects route families, single or listed, in module order", () => {
    const modules: CoreModule[] = [
      { name: "one", routes: () => family("one") },
      { name: "none" },
      { name: "admin-only", modes: ["admin"], routes: () => family("admin") },
      { name: "two", routes: () => [family("two-a"), family("two-b")] },
    ];
    expect(moduleRoutes(modules, contextOf("main")).map((f) => f.nom)).toEqual(["one", "two-a", "two-b"]);
    expect(moduleRoutes(modules, contextOf("admin")).map((f) => f.nom)).toEqual([
      "one",
      "admin",
      "two-a",
      "two-b",
    ]);
  });

  it("collects extensions in module order", () => {
    const first = () => undefined;
    const second = () => undefined;
    const modules: CoreModule[] = [
      { name: "x", extensions: () => [first] },
      { name: "y", extensions: () => [second] },
    ];
    expect(moduleExtensions(modules, contextOf("main"))).toEqual([first, second]);
  });

  it("jobsOf refuses a context without a jobs service", () => {
    expect(() => jobsOf(contextOf("admin"))).toThrow("jobs service missing in mode admin");
    const service = {};
    expect(jobsOf(contextOf("main", service))).toBe(service);
  });

  it("memo keys are distinct even for the same name", () => {
    expect(memoKey("same").id).not.toBe(memoKey("same").id);
  });
});
