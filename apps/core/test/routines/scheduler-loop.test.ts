// SPDX-License-Identifier: MIT
/** apps/core/test/routines/scheduler-loop.test.ts — scheduler loop replayed against its recorded trace (simulated clock, Europe/Paris, summer and winter time) and the scheduler pure functions. */
import { readFileSync } from "node:fs";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { readRoutine } from "../../src/routines/rows-schema";
import type {
  listEnabledRoutines as listEnabledRoutinesReal,
  reconcileOrphans as reconcileOrphansReal,
} from "../../src/routines/store";

const state = vi.hoisted(() => ({
  trace: null as unknown[][] | null,
  steps: [] as Record<string, unknown>[],
  index: 0,
}));

const current = (): Record<string, unknown> => state.steps[state.index - 1] ?? {};

vi.mock("../../src/routines/store", async (orig) => {
  const real = await orig<{
    listEnabledRoutines: typeof listEnabledRoutinesReal;
    reconcileOrphans: typeof reconcileOrphansReal;
  }>();
  return {
    ...real,
    reconcileOrphans: async (...a: Parameters<typeof real.reconcileOrphans>) => {
      if (state.trace === null) return real.reconcileOrphans(...a);
      state.trace.push(["reconcilier", a[1]]);
      const v = (state.steps[state.index - 1] ?? {})["reconcilier"] ?? 0;
      if (v === "erreur") throw new Error("base verrouillée");
      return v as number;
    },
    listEnabledRoutines: async (...a: Parameters<typeof real.listEnabledRoutines>) => {
      if (state.trace === null) return real.listEnabledRoutines(...a);
      state.trace.push(["lister"]);
      if ((state.steps[state.index - 1] ?? {})["lister"] === "erreur") throw new Error("lecture impossible");
      return [];
    },
  };
});

const { installerMetriquesBoucle } = await import("../../src/loop/ports");
const { installerCrochetJournal } = await import("../../src/journal");
const P = await import("../../src/routines/scheduler");
const { routinesPolicy } = await import("../../src/routines/policy");
const { ORPHAN_STALE_AFTER_S } = await import("../../src/routines/store");

type Scenario = { nom: string; debut: number; pas: Record<string, unknown>[] };

const V = JSON.parse(
  readFileSync(new URL("../vecteurs/routines-planificateur.json", import.meta.url), "utf-8"),
) as {
  constantes: Record<string, number>;
  fichiers_ecrits: { entree: unknown; sortie: string[] }[];
  notifier: { entree: [Record<string, unknown>, boolean]; sortie: boolean }[];
  cles_run: [unknown, unknown, string][];
  fuseau: string;
  scenarios: Scenario[];
  traces: { nom: string; trace: unknown[][] }[];
};

/** The identity every routine row has; the other columns take their defaults. */
const ROW = { id: 1, owner_user_id: 1 };

const tzBefore = process.env["TZ"];

beforeAll(() => {
  process.env["TZ"] = V.fuseau;
});

afterAll(() => {
  if (tzBefore === undefined) delete process.env["TZ"];
  else process.env["TZ"] = tzBefore;
});

afterEach(() => {
  state.trace = null;
  installerMetriquesBoucle(null);
  installerCrochetJournal(null);
  vi.useRealTimers();
});

describe("fonctions pures du planificateur (enregistrement)", () => {
  it("constantes et réglages par défaut", () => {
    expect([
      P.TICK_SECONDS,
      P.HEARTBEAT_SECONDS,
      P.RECONCILE_EVERY_TICKS,
      ORPHAN_STALE_AFTER_S,
      routinesPolicy().slotsPerAccount,
      P.SETTINGS.runMaxAttempts,
      P.SETTINGS.runRetryBackoffS,
      P.SETTINGS.chainMaxDepth,
    ]).toEqual([
      V.constantes["tick_s"],
      V.constantes["battement_s"],
      V.constantes["reconcilier_tous"],
      V.constantes["orphelin_s"],
      V.constantes["par_compte"],
      V.constantes["essais"],
      V.constantes["attente_reprise_s"],
      V.constantes["profondeur_chaine"],
    ]);
  });

  it("fichiers produits, politique de notification, clé synthétique", () => {
    expect(V.fichiers_ecrits.map((c) => P.filesWritten(c.entree))).toEqual(
      V.fichiers_ecrits.map((c) => c.sortie),
    );
    expect(
      V.notifier.map((c) => P.notifyWanted(readRoutine({ ...ROW, ...c.entree[0] }), c.entree[1])),
    ).toEqual(V.notifier.map((c) => c.sortie));
    expect(V.cles_run.map(([r, n]) => P.runChatKey(r as number, n as number))).toEqual(
      V.cles_run.map((c) => c[2]),
    );
  });

  it("minutes non évaluées : arithmétique murale naïve", () => {
    expect(P.unevaluatedMinutes(new Date(2026, 5, 12, 10, 3, 0, 50), new Date(2026, 5, 12, 9, 59, 20))).toBe(
      3,
    );
    expect(P.unevaluatedMinutes(new Date(2026, 5, 12, 10, 0, 0, 50), new Date(2026, 5, 12, 9, 59, 20))).toBe(
      0,
    );
    expect(P.unevaluatedMinutes(new Date(2026, 5, 12, 9, 58, 0, 50), new Date(2026, 5, 12, 9, 59, 20))).toBe(
      -2,
    );
    expect(P.minuteKey(new Date(2026, 0, 2, 3, 4, 5))).toBe("2026-01-02T03:04");
    expect([P.nextTickDelay(1_781_251_139.99), P.nextTickDelay(1_781_251_110.25)]).toEqual([1.05, 29.8]);
  });
});

describe("boucle du planificateur : trace enregistrée", () => {
  it.each(V.scenarios.map((s, i) => [s.nom, s, V.traces[i]?.trace ?? []] as const))(
    "%s",
    async (_name, scenario, expected) => {
      const trace: unknown[][] = [];
      state.trace = trace;
      state.steps = scenario.pas;
      state.index = 0;
      vi.useFakeTimers({ toFake: ["Date"] });
      let t = scenario.debut;
      vi.setSystemTime(t);
      const controller = new AbortController();
      installerMetriquesBoucle((type, value, tags) => void trace.push(["metrique", type, value, tags]));
      installerCrochetJournal((level, message) => {
        if (message.startsWith("[routines] [ROUTINES]")) trace.push(["journal", level, message.slice(11)]);
      });
      const scheduler = new P.Scheduler({
        base: {} as never,
        leader: {
          held: true,
          tryAcquire: async () => {
            const v = current()["meneur"] ?? true;
            trace.push(["meneur", v]);
            return v as boolean;
          },
          release: async () => undefined,
        },
        clock: {
          sleep: async (ms: number) => {
            if (state.index >= state.steps.length) {
              controller.abort();
              throw new Error("fin du scénario");
            }
            trace.push(["dormir", ms]);
            t += Math.ceil(ms) + Number(state.steps[state.index]?.["travail"] ?? 0);
            vi.setSystemTime(t);
            state.index += 1;
          },
        },
      });
      vi.spyOn(scheduler, "evaluate").mockImplementation(async (_routines, now, key) => {
        trace.push([
          "evaluer",
          key,
          [
            now.getFullYear(),
            now.getMonth() + 1,
            now.getDate(),
            now.getHours(),
            now.getMinutes(),
            now.getSeconds(),
            now.getMilliseconds(),
          ],
        ]);
        if (current()["evaluer"] === "erreur") throw new Error("évaluation cassée");
      });
      await scheduler.loop(controller.signal);
      expect(trace).toEqual(expected);
    },
  );
});
