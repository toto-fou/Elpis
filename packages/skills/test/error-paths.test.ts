// SPDX-License-Identifier: MIT
/** packages/skills/test/error-paths.test.ts — path probes keep their fallbacks, now narrowed to OS and Python-style errors. */
import { describe, expect, it } from "vitest";

import { estDossier, estSous, existe, rglob } from "../src/chemins";

describe("skills path probes", () => {
  it("a missing path is absent, not an error", async () => {
    expect(await existe("/nonexistent-elpis-probe")).toBe(false);
    expect(await estDossier("/nonexistent-elpis-probe")).toBe(false);
  });

  it("an unlistable root yields no entries", async () => {
    expect(await rglob("/nonexistent-elpis-probe", () => true)).toEqual([]);
  });

  it("a path with a NUL byte is never under a base", () => {
    expect(estSous("/tmp/a\0b", "/tmp")).toBe(false);
  });
});
