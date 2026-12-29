// SPDX-License-Identifier: MIT
/** apps/core/test/observability/series.test.ts — fuseaux (zoneinfo, heure locale de la libc) et calendrier des séries rejoués sur des vecteurs figés (vecteurs). */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { TextKey } from "@elpis/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";

import { namedZone, serverZone } from "../../src/observability/fuseau";
import {
  aggregateSeries,
  granularityFor,
  planBuckets,
  resolveTz,
  toChart,
} from "../../src/observability/series";
import type { Agregat, Fuseau, PlanSeaux } from "../../src/observability/series";

type FuseauVecteur = string | [number, string];

/** TZif files of the tzdata the vectors were recorded with: the machine's own may already follow newer rules. */
const ZONES = [fileURLToPath(new URL("../vecteurs/zoneinfo-2026a", import.meta.url))];

const { entrees, sorties } = JSON.parse(
  readFileSync(new URL("../vecteurs/observabilite-series.json", import.meta.url), "utf8"),
) as {
  entrees: {
    zones: string[];
    tz_libc: string[];
    ts_libc: number[];
    plans: [FuseauVecteur, number, number, "hour" | "day"][];
    graphiques: [number, [string | number, [string | number, number][]][], Record<string, unknown>][];
    granularites: (number | string)[];
  };
  sorties: {
    instants: Record<string, [number, number, string, 0 | 1][]>;
    murales: Record<string, [number, number, number][]>;
    libc: [number, string][][];
    plans: PlanRendu[];
    graphiques: unknown[];
    granularites: string[];
  };
};

/** The fields of a bucket plan the recording holds. */
type PlanRendu = Pick<
  PlanSeaux,
  "granularity" | "edges" | "keys" | "labels" | "tzName" | "isServerTz" | "origin"
>;

function rendu(p: PlanSeaux): PlanRendu {
  const { granularity, edges, keys, labels, tzName, isServerTz, origin } = p;
  return { granularity, edges, keys, labels, tzName, isServerTz, origin };
}

function fuseau(f: FuseauVecteur): Fuseau {
  if (typeof f === "string") return { zone: namedZone(f, ZONES), decalageFixe: 0, nom: f, serveur: false };
  return { zone: null, decalageFixe: f[0], nom: f[1], serveur: true };
}

function plan(i: number): PlanSeaux {
  const [f, since, until, gran] = entrees.plans[i] as [FuseauVecteur, number, number, "hour" | "day"];
  return planBuckets(since, until, gran, fuseau(f));
}
describe.each(entrees.zones)("zone %s", (nom) => {
  const zone = namedZone(nom, ZONES);

  it("offset, abbreviation and repeated hour of each instant", () => {
    const recorded = sorties.instants[nom] ?? [];
    const now = recorded.map(([ts]) => {
      const { offset, name } = zone.at(ts);
      return [ts, offset, name, zone.fold(ts)];
    });
    expect(now).toEqual(recorded);
  });

  it("offset of a wall-clock time (skipped and repeated hours, fold 0 and 1)", () => {
    const recorded = sorties.murales[nom] ?? [];
    expect(recorded.map(([w]) => [w, zone.wallOffset(w, 0), zone.wallOffset(w, 1)])).toEqual(recorded);
  });
});

describe("zone of the server", () => {
  it.each(entrees.tz_libc.map((tz, i) => [tz, i] as const))("TZ=%j", (tz, i) => {
    const now = entrees.ts_libc.map((ts) => {
      const { offset, name } = serverZone(ts, tz);
      return [offset, name];
    });
    expect(now).toEqual(sorties.libc[i]);
  });

  it("a name that says nothing is UTC; a summer time without its dates follows the usual ones, as in the libc", () => {
    const july = Date.UTC(2026, 6, 10) / 1000;
    expect(serverZone(july, "Mars/Olympus").offset).toBe(0);
    expect(serverZone(july, "CET-1CEST")).toEqual({ offset: 7200, name: "CEST" });
  });

  it("clé de zone invalide ou inconnue : refusée", () => {
    for (const cle of ["Mars/Olympus", "../etc/passwd", "/etc/localtime", "", "Europe/../Europe/Paris"])
      expect(() => namedZone(cle)).toThrow();
  });

  it("resolve_tz : zone nommée (blancs retirés), sinon le fuseau du serveur", () => {
    expect(resolveTz(" Europe/Paris ")).toMatchObject({ nom: "Europe/Paris", serveur: false });
    const repli = resolveTz("Mars/Olympus");
    expect(repli.serveur).toBe(true);
    expect(repli.zone).toBeNull();
    expect(resolveTz("").serveur).toBe(true);
  });
});

describe("plan_buckets", () => {
  it.each(entrees.plans.map((p, i) => [JSON.stringify(p), i] as const))("%s", (_nom, i) => {
    expect(rendu(plan(i))).toEqual(sorties.plans[i]);
  });
});

describe("agrégat journalier et changement d'heure", () => {
  afterEach(() => vi.useRealTimers());

  it("l'événement de 23:30 locale du dernier jour d'heure d'été reste dans son jour (décalage de chaque jour)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-24T12:00:00Z"));
    const t = ouvrirBaseDeTest("sqlite");
    try {
      await t.base.exec("CREATE TABLE ev (ts REAL, v REAL)");
      // 25/10 23:30 CET (22:30Z) et 24/10 23:30 CEST (21:30Z)
      await t.base.run("INSERT INTO ev VALUES (?, 1), (?, 1)", [
        Date.parse("2026-10-25T22:30:00Z") / 1000,
        Date.parse("2026-10-24T21:30:00Z") / 1000,
      ]);
      const p = planBuckets(
        Date.parse("2026-10-20T00:00:00Z") / 1000,
        Date.parse("2026-10-27T00:00:00Z") / 1000,
        "day",
        resolveTz("Europe/Paris"),
      );
      const ag = await aggregateSeries(t.base, { table: "ev", tsCol: "ts", valueExpr: "SUM(v)", plan: p });
      expect([...(ag.get("") ?? new Map()).keys()].sort()).toEqual(["2026-10-24", "2026-10-25"]);
    } finally {
      await t.fermer();
    }
  });
});

describe("calculs", () => {
  it("granularity_for", () => {
    expect(entrees.granularites.map((h) => granularityFor(h as number))).toEqual(sorties.granularites);
  });

  it.each(entrees.graphiques.map((g, i) => [i, g] as const))("to_chart n°%i", (i, [indice, series, opts]) => {
    const data: Agregat = new Map(series.map(([cle, points]) => [cle, new Map(points)]));
    const rendu = toChart(plan(indice), data, {
      kind: opts["kind"] as "line" | "bar" | undefined,
      labelsMap: opts["labels_map"] as Record<string, TextKey> | undefined,
      stacked: opts["stacked"] as boolean | undefined,
      roundTo: opts["round_to"] as number | undefined,
    });
    expect(rendu).toEqual(sorties.graphiques[i]);
  });
});
