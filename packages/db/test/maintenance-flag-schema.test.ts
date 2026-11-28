// SPDX-License-Identifier: MIT
/** packages/db/test/maintenance-flag-schema.test.ts — the switchover flag: generation as a safe non-negative integer, published only as the boolean true; any other form reads as 0 and as not published. */
import { describe, expect, it } from "vitest";

import { parseMaintenanceFlag } from "../src/maintenance-flag-schema";

describe("parseMaintenanceFlag", () => {
  const FORMS: [string, unknown, { generation: number; published: boolean }][] = [
    ["as written by the switchover", { generation: 4, since: 1.5 }, { generation: 4, published: false }],
    ["published", { generation: 5, published: true }, { generation: 5, published: true }],
    ["no published key", { generation: 5 }, { generation: 5, published: false }],
    ["published as text", { generation: 5, published: "true" }, { generation: 5, published: false }],
    [
      "published as the text false",
      { generation: 5, published: "false" },
      { generation: 5, published: false },
    ],
    ["published as one", { generation: 5, published: 1 }, { generation: 5, published: false }],
    ["published as a list", { generation: 5, published: [1] }, { generation: 5, published: false }],
    ["generation as text", { generation: "3", published: true }, { generation: 0, published: true }],
    ["generation as a fraction", { generation: 3.5, published: true }, { generation: 0, published: true }],
    ["generation negative", { generation: -2 }, { generation: 0, published: false }],
    ["generation beyond the safe integers", { generation: 2 ** 60 }, { generation: 0, published: false }],
    ["generation as true", { generation: true }, { generation: 0, published: false }],
    ["empty object", {}, { generation: 0, published: false }],
    ["not an object", [1], { generation: 0, published: false }],
    ["null", null, { generation: 0, published: false }],
    ["text", "x", { generation: 0, published: false }],
  ];
  it.each(FORMS)("%s", (_label, raw, expected) => {
    expect(parseMaintenanceFlag(raw)).toEqual(expected);
  });

  it("reads own keys only", () => {
    expect(parseMaintenanceFlag(Object.create({ generation: 9, published: true }))).toEqual({
      generation: 0,
      published: false,
    });
  });
});
