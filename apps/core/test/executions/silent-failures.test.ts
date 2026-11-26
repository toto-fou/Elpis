// SPDX-License-Identifier: MIT
/** apps/core/test/executions/silent-failures.test.ts — stored tool arguments: malformed text falls back to itself, valid ones are summarized. */
import { describe, expect, it } from "vitest";

import { argumentPrincipal } from "../../src/executions/chronologie";

describe("argumentPrincipal", () => {
  it("unparseable arguments are shown as text", () => {
    expect(argumentPrincipal("{broken")).toBe("{broken");
  });

  it("valid JSON arguments are summarized by their main key", () => {
    expect(argumentPrincipal('{"command":"ls -la"}')).toBe("command: ls -la");
  });

  it("an already-decoded object is summarized the same way", () => {
    expect(argumentPrincipal({ path: "/tmp/x" })).toBe("path: /tmp/x");
  });
});
