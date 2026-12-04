// SPDX-License-Identifier: MIT
/** apps/core/test/loop/write-event-path.test.ts — the file path a `git_write` event shows: repository and path joined, `.` and doubled slashes folded, a path that climbs out of the work folder or names nothing left out. */
import "../moteur-environnement";

import { describe, expect, it } from "vitest";

import { writeEventExtra } from "../../src/loop/dispatch-outils";

describe("git_write event: repository and path → the path shown", () => {
  const rows: [string, string, string | undefined][] = [
    ["r", "a.py", "r/a.py"],
    ["r/", "a/./b", "r/a/b"],
    ["r", "//a//b", "r/a/b"],
    ["a/../b", "c", "b/c"],
    ["/work/", "x", "x"],
    ["r", "a/..", "r"],
    ["r", "d/", "r/d/"],
    ["", "a/", "a/"],
    ["", "./", undefined],
    ["r", "..", undefined],
    ["r", "a/../../x", "x"],
    ["r", "a/../../../x", undefined],
    ["", "..\\x", undefined],
  ];
  it.each(rows)("%j, %j → %j", (repo, path, expected) => {
    expect(writeEventExtra("git_write", { repo, path }, "{}")["path"]).toBe(expected);
  });
});
