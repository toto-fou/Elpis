// SPDX-License-Identifier: MIT
/** packages/config/test/sandbox-max-snapshots.test.ts — `app.sandbox_max_snapshots`: unset gives 10, a fraction its integer part, and a value that does not read the largest count (50), so retention never prunes more because of it. */
import { describe, expect, it } from "vitest";

import { parseConfigFile } from "../src/config-file-schema";

const read = (value: unknown): number =>
  parseConfigFile(value === undefined ? {} : { app: { sandbox_max_snapshots: value } }).file.app
    .sandbox_max_snapshots;

describe("app.sandbox_max_snapshots", () => {
  it.each([
    [undefined, 10],
    [null, 10],
    ["", 10],
    ["  ", 10],
    [3, 3],
    ["3", 3],
    [" 3 ", 3],
    [3.7, 3],
    [0, 0],
    [-1, -1],
    [99, 99],
  ])("%j reads as %j", (value, expected) => {
    expect(read(value)).toBe(expected);
  });

  it.each([1e20, 2 ** 53, "99999999999999999999", Infinity, "x", "3.5", "1_0", true, false, [], {}, ["3"]])(
    "%j does not read: the largest count",
    (value) => {
      expect(read(value)).toBe(50);
    },
  );
});
