// SPDX-License-Identifier: MIT
/** apps/core/test/routines/silent-failures.test.ts — an unreadable tool policy refuses the run instead of widening its tools. */
import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/tools/categories", async (original) => ({
  ...(await original<object>()),
  toolsDeniedFor: () => {
    throw new Error("policy unreadable");
  },
}));

import { deniedForRoutine } from "../../src/routines/scheduler";

describe("deniedForRoutine", () => {
  it("an unreadable policy throws with its cause", () => {
    let error: unknown;
    try {
      deniedForRoutine();
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(Error);
    expect(((error as Error).cause as Error).message).toBe("policy unreadable");
  });
});
