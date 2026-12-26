// SPDX-License-Identifier: MIT
/** packages/security/test/work-guard.test.ts — the guard of invariant 9 (vitest.work-guard.mts) notes an access of production code to the content of a /work, not that of a test, nor of a declared exception. */
import {
  closeSync,
  constants,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { tailleBac } from "@elpis/sandbox";
import { realpathLenient } from "@elpis/common";
import { readJsonFile } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { EXCEPTIONS, takeViolations, workRoot } from "../../../vitest.work-guard.mjs";

let root: string;
let work: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "elpis-work-guard-"));
  work = path.join(root, "sb", "alice", "work");
  mkdirSync(path.join(root, "sb", "alice", "skills"), { recursive: true });
  mkdirSync(work);
  writeFileSync(path.join(work, "f.txt"), "content");
  writeFileSync(path.join(root, "sb", "alice", "skills", "s.md"), "skill");
});

afterEach(() => {
  takeViolations();
  rmSync(root, { recursive: true, force: true });
});

describe("guard of invariant 9", () => {
  it("notes a /work file that production code reads directly", () => {
    expect(readJsonFile(path.join(work, "f.txt"))).toEqual({});
    expect(takeViolations()).toEqual([
      `packages/config/src/raw.ts: readFile(${path.join(work, "f.txt")}) under ${work}`,
    ]);
  });

  it("brings a /proc/self/fd/N path back to the folder of the descriptor", () => {
    const fd = openSync(work, constants.O_RDONLY | constants.O_DIRECTORY);
    try {
      readJsonFile(`/proc/self/fd/${fd}/f.txt`);
    } finally {
      closeSync(fd);
    }
    expect(takeViolations()).toEqual([
      `packages/config/src/raw.ts: readFile(${path.join(work, "f.txt")}) under ${work}`,
    ]);
  });

  it("notes a link of /work that production code resolves (readlink)", () => {
    symlinkSync("f.txt", path.join(work, "link"));
    expect(realpathLenient(path.join(work, "link"))).toBe(path.join(work, "f.txt"));
    expect(takeViolations().map((v) => v.split(": ")[1]?.split("(")[0])).toEqual(["readlink"]);
  });

  it("does not take a work folder above the repository (CI runner) for a sandbox; one below is", () => {
    const repository = "/home/runner/work/Elpis/Elpis";
    expect(workRoot(`${repository}/apps/core/src/x.ts`, [repository])).toBeNull();
    expect(workRoot(`${repository}/sb/alice/work/f`, [repository])).toBe(`${repository}/sb/alice/work`);
  });

  it("notes neither the test itself, nor production code outside /work, nor a declared exception", async () => {
    expect(readFileSync(path.join(work, "f.txt"), "utf8")).toBe("content");
    expect(readJsonFile(path.join(root, "sb", "alice", "skills", "s.md"))).toEqual({});
    expect(await tailleBac(work)).toBeGreaterThan(0);
    expect(takeViolations()).toEqual([]);
  });

  it("every exception has a reason and a list of named operations", () => {
    for (const [source, { ops, reason }] of Object.entries(EXCEPTIONS)) {
      expect(source).toMatch(/^(apps|packages)\/[^/]+\/src\/.+\.ts$/);
      expect(ops.length).toBeGreaterThan(0);
      expect(reason.length).toBeGreaterThan(20);
    }
  });
});
