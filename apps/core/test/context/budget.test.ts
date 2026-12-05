// SPDX-License-Identifier: MIT
/** apps/core/test/context/budget.test.ts — budget de la fenêtre et porte de compaction, rejoués sur les vecteurs enregistrés. */
import { readFileSync } from "node:fs";

import { parseStoredSettings } from "@elpis/auth";
import { parseContextConfig, surchargerConfig, windowBudget } from "@elpis/config";
import type { ValeursBudget } from "@elpis/config";
import { afterEach, describe, expect, it } from "vitest";

import { BUDGET, ContextBudget } from "../../src/context/budget";
import {
  AUTO,
  CompactionThreshold,
  bufferTokens,
  clampMaxRounds,
  clampThresholdPct,
  clampThresholdTokens,
  compactionActive,
  compactionGate,
  gateTokens,
  resolveMaxRounds,
  resolveThreshold,
  runCompactionBudget,
  thresholdFrom,
  usableWindow,
} from "../../src/context/porte-compaction";

const settingsOf = (raw: Record<string, unknown>) => parseStoredSettings(raw).settings;
type Instance = Record<string, number>;

interface Vecteurs {
  budgets: {
    brut: Record<string, unknown>;
    valeurs: Record<keyof ValeursBudget, number>;
    calculs: unknown[][];
  }[];
  clamps: { valeur: number; pct: number; tokens: number; maxRounds: number }[];
  runs: [number | null, number | null, number][];
  seuils: { pct: number; tokens: number; mode: string; isSet: boolean; cibles: [number, number][] }[];
  resolution: {
    instance: Instance;
    reglages: Record<string, unknown> | null;
    pct: number;
    tokens: number;
    maxRounds: number | null;
  }[];
  portes: {
    instance: Instance;
    ctx: number | null;
    thinking: boolean;
    pct: number;
    tokens: number;
    buffer: number | null;
    usable: number;
    porte: Record<string, unknown>;
  }[];
  caps: [boolean, number | null, number][];
}

const V = JSON.parse(
  readFileSync(new URL("../vecteurs/contexte-budget.json", import.meta.url), "utf-8"),
) as Vecteurs;
const restaurations: (() => void)[] = [];
afterEach(() => {
  while (restaurations.length) restaurations.pop()?.();
});

function instance(valeurs: Instance): void {
  restaurations.push(surchargerConfig(valeurs as Parameters<typeof surchargerConfig>[0]));
}

describe("budget de la fenêtre", () => {
  it("a window size that is not a finite number fails loudly instead of leaving the window unbounded", () => {
    const budget = new ContextBudget();
    for (const n of [Number.POSITIVE_INFINITY, Number.NaN])
      expect(() => budget.reserveTokens(n, 4096)).toThrow(RangeError);
    expect(() => budget.promptBudget(32_768, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => budget.promptBudget(32_768, 4096, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    // A NaN generation cap or overhead reads as none, as in the base (`n || 0`).
    expect(budget.promptBudget(32_768, Number.NaN, Number.NaN)).toBe(budget.promptBudget(32_768, 0, 0));
  });

  it.each(V.budgets.map((b, i) => [i, b] as const))("surcharges budgets n° %i", (_i, b) => {
    const budget = new ContextBudget(windowBudget(parseContextConfig({ budgets: b.brut }).file));
    for (const [cle, valeur] of Object.entries(b.valeurs))
      expect(budget[cle as keyof ValeursBudget]).toBe(valeur);
    for (const [ctx, cap, surcout, reserve, dispo] of b.calculs) {
      expect(budget.reserveTokens(ctx as number, cap as number | null)).toBe(reserve);
      expect(budget.promptBudget(ctx as number, cap as number | null, (surcout ?? 0) as number)).toBe(dispo);
    }
  });

  it("objet gelé, défauts", () => {
    expect(Object.isFrozen(BUDGET)).toBe(true);
    expect(new ContextBudget().keepRecentMsgs).toBe(16);
  });

  it("cap de génération délégué à la source unique", () => {
    for (const [thinking, ctx, cap] of V.caps) expect(BUDGET.generationCap(thinking, ctx)).toBe(cap);
  });
});

describe("porte de compaction", () => {
  it("coercitions des réglages numériques", () => {
    for (const c of V.clamps) {
      expect([c.valeur, clampThresholdPct(c.valeur)]).toEqual([c.valeur, c.pct]);
      expect([c.valeur, clampThresholdTokens(c.valeur)]).toEqual([c.valeur, c.tokens]);
      expect([c.valeur, clampMaxRounds(c.valeur)]).toEqual([c.valeur, c.maxRounds]);
    }
  });

  it("budget de compactions d'un run", () => {
    for (const [auto, mr, attendu] of V.runs) expect(runCompactionBudget(auto, mr)).toBe(attendu);
  });

  it("seuil réglé : mode et cible", () => {
    for (const s of V.seuils) {
      const t = new CompactionThreshold(s.pct, s.tokens);
      expect([t.mode, t.isSet]).toEqual([s.mode, s.isSet]);
      for (const [ctx, cible] of s.cibles) expect(t.targetTokens(ctx)).toBe(cible);
    }
  });

  it("résolution compte > instance > auto", () => {
    for (const r of V.resolution) {
      const restaurer = surchargerConfig(r.instance as Parameters<typeof surchargerConfig>[0]);
      try {
        const settings = r.reglages === null ? null : settingsOf(r.reglages);
        const t = resolveThreshold(settings);
        expect([r.reglages, r.instance, t.pct, t.tokens, resolveMaxRounds(settings)]).toEqual([
          r.reglages,
          r.instance,
          r.pct,
          r.tokens,
          r.maxRounds,
        ]);
      } finally {
        restaurer();
      }
    }
  });

  it("plafond technique et seuil effectif", () => {
    for (const p of V.portes) {
      instance(p.instance);
      const g = compactionGate(p.ctx, {
        thinkingMode: p.thinking,
        threshold: thresholdFrom(p.pct, p.tokens),
      });
      const vu = {
        ctxSize: g.ctxSize,
        usableTokens: g.usableTokens,
        triggerTokens: g.triggerTokens,
        isUserThreshold: g.isUserThreshold,
        describe: g.describe(),
        gateTokens: gateTokens(g),
      };
      expect([p, vu]).toEqual([p, p.porte]);
      expect(usableWindow(p.ctx, p.thinking)).toBe(p.usable);
      if (p.buffer !== null) expect(bufferTokens(p.ctx as number)).toBe(p.buffer);
      restaurations.pop()?.();
    }
  });

  it("AUTO : aucun seuil, plafond technique", () => {
    expect([AUTO.mode, AUTO.isSet, compactionGate(0).describe()]).toEqual(["auto", false, "auto"]);
  });
});

describe("compaction active pour un compte", () => {
  afterEach(() => surchargerConfig({}));

  it("interrupteur d'instance ET réglage du compte (éteint par défaut)", () => {
    surchargerConfig({ COMPRESSION_ENABLED: true });
    expect(compactionActive(settingsOf({ compression_enabled: true }))).toBe(true);
    expect(compactionActive(settingsOf({ compression_enabled: false }))).toBe(false);
    expect(compactionActive(settingsOf({}))).toBe(false);
    expect(compactionActive(null)).toBe(false);
    surchargerConfig({ COMPRESSION_ENABLED: false });
    expect(compactionActive(settingsOf({ compression_enabled: true }))).toBe(false);
  });
});
