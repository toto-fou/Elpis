// SPDX-License-Identifier: MIT
/** packages/common/test/dict.test.ts — a plain object: a literal, parsed JSON or one without prototype, never an array, a Map or a class instance. */
import { describe, expect, it } from "vitest";

import { estDict } from "../src/dict";
import { DecimalJson } from "../src/json";

describe("estDict", () => {
  it("a plain object only: not a Map, an array or an instance (DecimalJson)", () => {
    expect([
      estDict({}),
      estDict(Object.create(null)),
      estDict(new Map()),
      estDict([]),
      estDict(new DecimalJson(1)),
    ]).toEqual([true, true, false, false, false]);
  });
});
