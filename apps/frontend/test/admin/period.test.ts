// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/period.test.ts — la période commune vit en mémoire : un stockage en échec ou modifié ailleurs ne la change pas. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { writePeriod, readPeriod } from "../../src/features/admin/period";

afterEach(() => vi.unstubAllGlobals());

describe("période commune", () => {
  it("garde le choix quand l'écriture du stockage échoue, puis ignore un changement fait ailleurs", () => {
    const storage = {
      getItem: () => "720",
      setItem: () => {
        throw new Error("quota plein");
      },
    };
    vi.stubGlobal("localStorage", storage);
    expect(readPeriod()).toBe(720);
    writePeriod(168);
    expect(readPeriod()).toBe(168);
    storage.getItem = () => "24";
    expect(readPeriod()).toBe(168);
  });
});
