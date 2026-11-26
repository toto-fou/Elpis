// SPDX-License-Identifier: MIT
/** apps/core/test/routines/silent-failures.test.ts — an unreadable tool policy refuses the run instead of widening its tools. */
import type * as CategoriesModule from "../../src/tools/categories";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/tools/categories", async (original) => ({
  ...(await original<typeof CategoriesModule>()),
  toolsDeniedFor: () => {
    throw new Error("policy unreadable");
  },
}));

import { deniedForRoutine } from "../../src/routines/planificateur";

describe("deniedForRoutine", () => {
  it("an unreadable policy throws with its cause", () => {
    let erreur: unknown;
    try {
      deniedForRoutine();
    } catch (e) {
      erreur = e;
    }
    expect(erreur).toBeInstanceOf(Error);
    expect(((erreur as Error).cause as Error).message).toBe("policy unreadable");
  });
});
