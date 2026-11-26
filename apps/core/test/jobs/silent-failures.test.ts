// SPDX-License-Identifier: MIT
/** apps/core/test/jobs/silent-failures.test.ts — a corrupt stored event payload is traced, not silently dropped. */
import { brancherJournal } from "@elpis/common";
import { afterEach, describe, expect, it } from "vitest";

import { lireCharge } from "../../src/jobs/rendu";

afterEach(() => brancherJournal(null));

describe("lireCharge", () => {
  it("returns null for a corrupt payload and warns", () => {
    const warns: string[] = [];
    brancherJournal(() => ({
      debug: () => undefined,
      info: () => undefined,
      warn: (...a) => warns.push(a.join(" ")),
      error: () => undefined,
    }));
    expect(lireCharge("{corrupt")).toBeNull();
    expect(warns.join("\n")).toContain("[jobs] read stored event payload");
  });
});
