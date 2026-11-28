// SPDX-License-Identifier: MIT
/** apps/core/test/charts/moteur-erreurs.test.ts — texts of the errors the engine raises on extreme values (durations, floor, log10), identical to what the recorded engine said. */
import { describe, expect, it } from "vitest";

import { ChartDataError } from "../../src/charts/moteur/errors";
import { plancherLog10 } from "../../src/charts/moteur/numerics";
import { dureeJours } from "../../src/charts/moteur/temps";

/** The message of the data error `f` raises, "" when it raises none. */
function erreur(f: () => unknown): string {
  try {
    f();
  } catch (e) {
    if (e instanceof ChartDataError) return e.message;
    throw e;
  }
  return "";
}

describe("exceptions du moteur aux valeurs extrêmes", () => {
  it("timedelta(days=…) : au-delà de 999999999 jours, puis au-delà d'un int C (mesuré sous Python 3.13)", () => {
    expect(erreur(() => dureeJours(999_999_999))).toBe("");
    expect(erreur(() => dureeJours(1_000_000_000))).toBe("days=1000000000; must have magnitude <= 999999999");
    expect(erreur(() => dureeJours(2_147_483_647))).toBe("days=2147483647; must have magnitude <= 999999999");
    expect(erreur(() => dureeJours(-2_147_483_648))).toBe(
      "days=-2147483648; must have magnitude <= 999999999",
    );
    for (const jours of [2_147_483_648, -2_147_483_649, 1e12, -1e12])
      expect(erreur(() => dureeJours(jours))).toBe("Python int too large to convert to C int");
  });

  it("timedelta(days=NaN|±inf) et math.floor(math.log10(inf)) disent NaN ou infinity", () => {
    expect(erreur(() => dureeJours(Number.NaN))).toBe("cannot convert float NaN to integer");
    expect(erreur(() => dureeJours(Number.POSITIVE_INFINITY))).toBe(
      "cannot convert float infinity to integer",
    );
    expect(erreur(() => plancherLog10(Number.POSITIVE_INFINITY))).toBe(
      "cannot convert float infinity to integer",
    );
    expect(plancherLog10(1234)).toBe(3);
  });
});
