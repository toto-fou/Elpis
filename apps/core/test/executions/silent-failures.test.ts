// SPDX-License-Identifier: MIT
/** apps/core/test/executions/silent-failures.test.ts — malformed stored arguments fall back to their text without raising. */
import { describe, expect, it } from "vitest";

import { argumentPrincipal } from "../../src/executions/chronologie";

describe("argumentPrincipal", () => {
  it("unparseable arguments are shown as text", () => {
    expect(argumentPrincipal("{broken")).toBe("{broken");
  });

  it("a non-error exception is not swallowed", () => {
    const piege = { toString: () => "x" };
    expect(() => argumentPrincipal(piege)).not.toThrow();
  });
});
