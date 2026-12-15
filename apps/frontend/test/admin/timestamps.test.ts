// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/timestamps.test.ts — les formateurs paresseux donnent la même sortie que `toLocaleString` (à lancer sous TZ=Europe/Paris et TZ=UTC ; séries autour des changements d'heure). */
import { describe, expect, it } from "vitest";

import { formatBytes } from "../../src/features/admin/formats";
import { formatNumber } from "../../src/platform/format";
import { shortLocal, dateFormatter, localDateTime, shortDateTime } from "../../src/features/admin/timestamps";

const SERIES = [
  0.5, 1, 1762513800, 1711846799, 1711846800, 1730008799, 1730008800, 1735689599, 1735689600, 1709251200,
  1782864000, 1767225600, 1774915200, 1700000000,
];

describe("formateurs de date", () => {
  it("localDateTime et shortDateTime égalent l'ancien toLocaleString", () => {
    for (const ts of SERIES) {
      const d = new Date(ts * 1000);
      expect(localDateTime(ts)).toBe(d.toLocaleString("fr-FR", { hour12: false }));
      expect(shortDateTime(ts)).toBe(d.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }));
      expect(shortLocal(ts * 1000)).toBe(shortDateTime(ts));
    }
  });

  it("les autres formats de la console égalent l'ancien code", () => {
    const hour = dateFormatter({ hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const jourHeure = dateFormatter({ day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    const court = dateFormatter({ timeStyle: "short" });
    for (const ts of SERIES) {
      const d = new Date(ts * 1000);
      expect(hour(d)).toBe(
        d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      );
      expect(jourHeure(d)).toBe(
        d.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }),
      );
      expect(court(d)).toBe(d.toLocaleTimeString("fr-FR", { timeStyle: "short" }));
      expect(dateFormatter({ year: "numeric", month: "numeric", day: "numeric" })(d)).toBe(
        d.toLocaleDateString("fr-FR"),
      );
    }
  });

  it("formatNumber et formatBytes égalent l'ancien toLocaleString", () => {
    for (const n of [0, 1, 999, 1284, 1234567, 1536, 5 * 1024 ** 3 + 123456]) {
      expect(formatNumber(n)).toBe(n.toLocaleString("fr-FR"));
    }
    expect(formatBytes(1536)).toBe("1,5 Kio");
    expect(formatBytes(10)).toBe("10 o");
  });

  it("valeurs vides ou illisibles", () => {
    expect(localDateTime(0)).toBe("");
    expect(shortDateTime("x")).toBe("—");
  });
});
