// SPDX-License-Identifier: MIT
/** apps/core/test/core-module.test.ts — module runner: mode filter, wiring order per stage, extensions and route families collected in module order. */
import { describe, expect, it } from "vitest";

import {
  jobsOf,
  memoKey,
  moduleBusHooks,
  moduleExtensions,
  moduleRoutes,
  stopAccountEverywhere,
  validateModules,
  wireModules,
} from "../src/core-module";
import type { CoreContext, CoreModule } from "../src/core-module";
import type { Famille } from "../src/routes";

const family = (nom: string): Famille => ({ nom, routes: [] });

function contextOf(mode: "main" | "admin", jobs: unknown = null): CoreContext {
  return { mode, jobs } as unknown as CoreContext;
}

describe("core module runner", () => {
  it("runs the wiring of a stage in module order and skips the other modes", () => {
    const seen: string[] = [];
    const modules: CoreModule[] = [
      { name: "a", wire: { bus: () => void seen.push("a") } },
      { name: "main-only", modes: ["main"], wire: { bus: () => void seen.push("main-only") } },
      { name: "b", wire: { bus: () => void seen.push("b"), jobs: () => void seen.push("b-jobs") } },
    ];
    wireModules(modules, contextOf("admin"), "bus");
    expect(seen).toEqual(["a", "b"]);
    wireModules(modules, contextOf("main"), "bus");
    expect(seen).toEqual(["a", "b", "a", "main-only", "b"]);
    wireModules(modules, contextOf("main"), "jobs");
    expect(seen.at(-1)).toBe("b-jobs");
  });

  it("a failing wiring step names its module and stage, keeps the cause and stops the later modules", () => {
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
    let failure: unknown;
    try {
      wireModules(modules, contextOf("main"), "auth");
    } catch (e) {
      failure = e;
    }
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe("broken at auth: boom");
    expect((failure as Error).cause).toBeInstanceOf(Error);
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

  it("validates unique names and non-empty modes", () => {
    expect(() => validateModules([{ name: "a" }, { name: "a" }])).toThrow("'a' is listed twice");
    expect(() => validateModules([{ name: "a", modes: [] }])).toThrow("empty modes list");
    expect(() => validateModules([{ name: "a" }, { name: "b", modes: ["main"] }])).not.toThrow();
  });

  it("merges bus hooks and refuses the same hook from two modules", () => {
    const canSeeModels = () => true;
    const onStreamOpen = () => undefined;
    const merged = moduleBusHooks(
      [
        { name: "a", busHooks: () => ({ canSeeModels }) },
        { name: "b", busHooks: () => ({ onStreamOpen }) },
      ],
      contextOf("main"),
    );
    expect(merged).toEqual({ canSeeModels, onStreamOpen });
    expect(() =>
      moduleBusHooks(
        [
          { name: "a", busHooks: () => ({ canSeeModels }) },
          { name: "b", busHooks: () => ({ canSeeModels }) },
        ],
        contextOf("main"),
      ),
    ).toThrow("bus hook 'canSeeModels' given twice");
  });

  it("sums the executions stopped by each module, in order", () => {
    const seen: number[] = [];
    const modules: CoreModule[] = [
      { name: "a", stopAccount: (_ctx, uid) => (seen.push(uid), 2) },
      { name: "none" },
      { name: "b", stopAccount: () => 3 },
    ];
    expect(stopAccountEverywhere(modules, contextOf("main"), 7)).toBe(5);
    expect(seen).toEqual([7]);
  });
});
