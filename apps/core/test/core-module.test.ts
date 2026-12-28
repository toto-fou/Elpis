// SPDX-License-Identifier: MIT
/** apps/core/test/core-module.test.ts — module runner: wiring order per stage, extensions and route families collected in module order. */
import { describe, expect, it } from "vitest";

import {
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

const context = {} as unknown as CoreContext;

describe("core module runner", () => {
  it("runs the wiring of a stage in module order", () => {
    const seen: string[] = [];
    const modules: CoreModule[] = [
      { name: "a", wire: { bus: () => void seen.push("a") } },
      { name: "b", wire: { bus: () => void seen.push("b"), jobs: () => void seen.push("b-jobs") } },
    ];
    wireModules(modules, context, "bus");
    expect(seen).toEqual(["a", "b"]);
    wireModules(modules, context, "jobs");
    expect(seen).toEqual(["a", "b", "b-jobs"]);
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
      wireModules(modules, context, "auth");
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
      { name: "two", routes: () => [family("two-a"), family("two-b")] },
    ];
    expect(moduleRoutes(modules, context).map((f) => f.nom)).toEqual(["one", "two-a", "two-b"]);
  });

  it("collects extensions in module order", () => {
    const first = () => undefined;
    const second = () => undefined;
    const modules: CoreModule[] = [
      { name: "x", extensions: () => [first] },
      { name: "y", extensions: () => [second] },
    ];
    expect(moduleExtensions(modules, context)).toEqual([first, second]);
  });

  it("memo keys are distinct even for the same name", () => {
    expect(memoKey("same").id).not.toBe(memoKey("same").id);
  });

  it("validates unique names", () => {
    expect(() => validateModules([{ name: "a" }, { name: "a" }])).toThrow("'a' is listed twice");
    expect(() => validateModules([{ name: "a" }, { name: "b" }])).not.toThrow();
  });

  it("merges bus hooks and refuses the same hook from two modules", () => {
    const canSeeModels = () => true;
    const onStreamOpen = () => undefined;
    const merged = moduleBusHooks(
      [
        { name: "a", busHooks: () => ({ canSeeModels }) },
        { name: "b", busHooks: () => ({ onStreamOpen }) },
      ],
      context,
    );
    expect(merged).toEqual({ canSeeModels, onStreamOpen });
    expect(() =>
      moduleBusHooks(
        [
          { name: "a", busHooks: () => ({ canSeeModels }) },
          { name: "b", busHooks: () => ({ canSeeModels }) },
        ],
        context,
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
    expect(stopAccountEverywhere(modules, context, 7)).toBe(5);
    expect(seen).toEqual([7]);
  });
});
