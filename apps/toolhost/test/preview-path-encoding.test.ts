// SPDX-License-Identifier: MIT
/** apps/toolhost/test/preview-path-encoding.test.ts — the folder of a preview resolver is one path segment: `/` and a space encoded, `!'()*` as they are. */
import { describe, expect, it } from "vitest";

import { resolverBase } from "../src/apercu-reecriture";

describe("preview resolver folder", () => {
  it("a folder holding ! ' ( ) *, a space and a slash forms one encoded segment", () => {
    expect(resolverBase("/api/sandbox/pv/t", "/a!'()* b/c/")).toBe("/api/sandbox/pv/t~r/da!'()*%20b%2Fc/");
  });
});
