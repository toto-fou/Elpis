// SPDX-License-Identifier: MIT
/** apps/core/test/charts/moteur-primitives.test.ts — lecture tolérante, spécification et arithmétique du moteur de graphiques rejouées contre le Python (vecteurs). */
import { FlottantPy, versFlottantPy } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { getCloseMatches } from "@elpis/common";
import { floorDivide } from "../../src/charts/moteur/compile/statistiques";
import {
  ALIAS_OPTIONS,
  AMBIGUOUS,
  KINDS,
  monthKey,
  Notes,
  resolveKind,
  toDate,
  toNumber,
  toRecords,
} from "../../src/charts/moteur/normalise";
import { fold } from "../../src/charts/moteur/readers";
import {
  PARAM_DEFAULTS,
  PARAM_SCHEMAS,
  PER_TYPE,
  ROW_SCHEMA,
  toolDescription,
} from "../../src/charts/moteur/parametres";
import {
  arithmeticMean,
  enFlottant,
  entier,
  exactSum,
  flottant,
  median,
  plancherLog10,
  puissance10,
  quartilesExclusifs,
  quartilesInclusifs,
  sommeTermes,
} from "../../src/charts/moteur/numerics";
import type { Terme } from "../../src/charts/moteur/numerics";
import {
  ARG_ALIASES,
  buildSpec,
  MAX_ROWS,
  MAX_SERIES,
  ROLE_NAMES,
  SpecError,
} from "../../src/charts/moteur/spec";
import { dureeFois, dureeJours } from "../../src/charts/moteur/temps";
import { RetiredRows, rewordedMessage, ruleOfCall, ruleOfFalsyValue } from "./retired-rows";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ecrit, nombre, sansEcartsVoulus, V } from "./vecteurs-moteur";

/** Rows of the recorded vectors retired per rule (see retired-rows.ts). */
const RETIRED_FOLD = { truthiness: 2 };
const RETIRED_NUMBERS = { "bool-as-count": 2, "non-ascii-digits": 27 };
const RETIRED_DATES = { "non-ascii-digits": 3 };
const RETIRED_SPECS = { "bool-as-count": 2, "python-spelling": 1, "int-digit-limit": 1 };

/** Changed (F4.3): parts of recorded outcomes in the written order of integer-like keys, and the same parts in the order the engine reads them (RULES["integer-keys-first"]). */
const INTEGER_KEYS_FIRST: readonly (readonly [string, string])[] = [
  ['[["2", "x"], ["1", "y"], ["b", 1]]', '[["1", "y"], ["2", "x"], ["b", 1]]'],
  [
    '["2", "text", null, 0, false, false, null], ["1", "number", null, 0, false, false, null]',
    '["1", "number", null, 0, false, false, null], ["2", "text", null, 0, false, false, null]',
  ],
];

/** `recorded` with the parts above in the engine's order; `moved.rows` counts the outcomes that held one. */
function integerKeysFirst(recorded: string, moved: { rows: number }): string {
  let text = recorded;
  for (const [was, now] of INTEGER_KEYS_FIRST) text = text.replaceAll(was, now);
  if (text !== recorded) moved.rows += 1;
  return text;
}

/** The message of the error `f` raises, "aucune" when it raises none. */
function exceptionMessage(f: () => unknown): string {
  try {
    f();
  } catch (e) {
    if (e instanceof Error) return e.message;
    return String(e);
  }
  return "aucune";
}

function egalNombre(obtenu: number, attendu: number): boolean {
  return Object.is(obtenu, attendu);
}

describe("tables du moteur", () => {
  it("types, alias d'options, rôles et arguments identiques au Python", () => {
    const T = V.tables;
    expect(ecrit(KINDS)).toBe(ecrit(T.KINDS));
    expect(ecrit(Object.fromEntries(ALIAS_OPTIONS))).toBe(ecrit(T.ALIAS_OPTIONS));
    expect(ecrit(Object.fromEntries(AMBIGUOUS))).toBe(ecrit(T.AMBIGUOUS));
    expect(ecrit(ARG_ALIASES)).toBe(ecrit(T.ARG_ALIASES));
    expect(ecrit(ROLE_NAMES)).toBe(ecrit(T.ROLE_NAMES));
    expect(MAX_ROWS).toBe(T.MAX_ROWS);
    expect(MAX_SERIES).toBe(T.MAX_SERIES);
  });

  it("paramètres annoncés aux 30 outils identiques au Python", () => {
    const T = V.tables;
    expect(ecrit(Object.fromEntries(PER_TYPE))).toBe(ecrit(T.PER_TYPE));
    expect(ecrit(PARAM_SCHEMAS)).toBe(ecrit(T.PARAM_SCHEMAS));
    expect(ecrit(PARAM_DEFAULTS)).toBe(ecrit(T.PARAM_DEFAULTS));
    expect(ecrit(ROW_SCHEMA)).toBe(ecrit(T.ROW_SCHEMA));
    expect([...PER_TYPE.keys()]).toHaveLength(30);
    for (const kind of PER_TYPE.keys()) expect(toolDescription(kind)).toBe(T.descriptions[kind]);
  });
});

describe("pliage, nombres, dates et types", () => {
  it("fold", () => {
    const retired = new RetiredRows();
    for (const { entree, plie } of V.plis as any[])
      retired.run(ruleOfFalsyValue(entree), () => expect(fold(entree), String(entree)).toBe(plie));
    expect(retired.counts).toEqual(RETIRED_FOLD);
  });

  it("toNumber", () => {
    const retired = new RetiredRows();
    for (const { entree, num } of V.nombres as any[]) {
      const obtenu = ((): unknown => {
        try {
          const r = toNumber(entree);
          return {
            value: r.value === null ? null : versFlottantPy(r.value),
            unit: r.unit,
            coerced: r.coerced,
          };
        } catch (e) {
          return { exception: { message: e instanceof Error ? e.message : String(e) } };
        }
      })();
      const attendu = num.exception
        ? { exception: { message: num.exception.message } }
        : {
            value: num.value === null ? null : versFlottantPy(nombre(num.value)),
            unit: num.unit,
            coerced: num.coerced,
          };
      retired.run(ruleOfCall({ data: [entree] }), () =>
        expect(ecrit(obtenu), ecrit(entree)).toBe(ecrit(attendu)),
      );
    }
    expect(retired.counts).toEqual(RETIRED_NUMBERS);
  });

  it("toDate et monthKey", () => {
    const retired = new RetiredRows();
    for (const { entree, date, mois } of V.dates as any[]) {
      retired.run(ruleOfCall({ data: [entree] }), () => {
        expect(toDate(entree), `date ${ecrit(entree)}`).toBe(date);
        expect(monthKey(entree), `mois ${ecrit(entree)}`).toBe(mois);
      });
    }
    expect(retired.counts).toEqual(RETIRED_DATES);
  });

  it("resolveKind", () => {
    for (const e of V.types as any[]) {
      if (e.exception) {
        expect(exceptionMessage(() => resolveKind(e.entree))).toBe(e.exception.message);
        continue;
      }
      const [type, options, note] = resolveKind(e.entree);
      expect(ecrit([type, options, note]), ecrit(e.entree)).toBe(ecrit([e.type, e.options, e.note]));
    }
  });

  it("getCloseMatches (autojunk compris)", () => {
    for (const e of V.proches as any[])
      expect(getCloseMatches(e.mot, e.possibilites, e.n, nombre(e.cutoff)), e.mot.slice(0, 30)).toEqual(
        e.resultat,
      );
  });
});

describe("robustesse des expressions régulières", () => {
  it("un nombre suivi de dizaines de milliers de blancs ne bloque pas la boucle d'événements", () => {
    const t = performance.now();
    expect(toNumber("1" + " ".repeat(64_000) + "!").value).toBeNull();
    expect(toNumber("2" + " ".repeat(64_000) + "k").value).toBe(2000);
    expect(toRecords("| a |\n|" + " ".repeat(64_000) + "x|\n| 1 |", new Notes())).toHaveLength(2);
    expect(performance.now() - t).toBeLessThan(1000);
  });
});

describe("number text past the doubles", () => {
  it("is a coerced cell without a value", () => {
    const n = toNumber("9".repeat(400));
    expect([n.value, n.unit, n.coerced]).toEqual([null, null, true]);
    expect(toNumber("x".repeat(3)).coerced).toBe(false);
  });
});

describe("lecture des lignes", () => {
  it("toRecords : toutes les formes de données", () => {
    const moved = { rows: 0 };
    for (const e of V.enregistrements as any[]) {
      const notes = new Notes();
      let obtenu: unknown;
      try {
        const lignes = toRecords(e.data, notes, e.labels);
        obtenu = {
          lignes: lignes.map((l) => [...l.entries()].map(([k, v]) => [k, v])),
          fixes: notes.fixes,
          warnings: notes.warnings,
        };
      } catch (err) {
        obtenu = {
          exception: { message: err instanceof Error ? err.message : String(err) },
        };
      }
      const attendu = e.exception
        ? { exception: { message: rewordedMessage(e.exception.message, { data: e.data }) } }
        : { lignes: e.lignes, fixes: e.fixes, warnings: e.warnings };
      expect(ecrit(obtenu), ecrit(e.data).slice(0, 80)).toBe(integerKeysFirst(ecrit(attendu), moved));
    }
    expect(moved.rows).toBe(4);
  });
});

describe("spécification canonique", () => {
  it("buildSpec : colonnes, rôles, options et notes", () => {
    const retired = new RetiredRows();
    const moved = { rows: 0 };
    for (const e of V.specs as any[]) {
      let obtenu: unknown;
      try {
        const s = buildSpec(e.args);
        obtenu = {
          kind: s.kind,
          lignes: s.rows.length,
          tree: s.tree !== null,
          auto: s.autoFrom,
          colonnes: s.cols.map((c) => [
            c.name,
            c.kind,
            c.unit,
            c.nCoerced,
            c.dates,
            c.months,
            c.example === null ? null : [c.example[0], versFlottantPy(c.example[1])],
          ]),
          x: s.x?.name ?? null,
          ys: s.ys.map((c) => c.name),
          group: s.group?.name ?? null,
          size: s.size?.name ?? null,
          levels: s.levels.map((c) => c.name),
          opts: {
            title: s.opts.title,
            subtitle: s.opts.subtitle,
            unit: s.opts.unit,
            stack: s.opts.stack,
            horizontal: s.opts.horizontal,
            sort: s.opts.sort,
            top: s.opts.top,
            show_values: s.opts.showValues,
            highlight: s.opts.highlight,
            lines: s.opts.lines.map((l) => ({ value: versFlottantPy(l.value), label: l.label })),
            trend: s.opts.trend,
            smooth: s.opts.smooth,
            step: s.opts.step,
          },
          fixes: s.notes.fixes,
          warnings: s.notes.warnings,
        };
      } catch (err) {
        obtenu =
          err instanceof SpecError
            ? { specError: { message: err.message, fix: err.fix, example: err.example } }
            : { exception: { message: err instanceof Error ? err.message : String(err) } };
      }
      const { nom: _nom, args: _args, ...attendu } = e;
      const a = integerKeysFirst(
        ecrit(
          attendu.exception
            ? { exception: { message: rewordedMessage(attendu.exception.message, e.args) } }
            : attendu,
        ),
        moved,
      );
      retired.run(ruleOfCall(e.args), () => expect(ecrit(sansEcartsVoulus(obtenu, true)), e.nom).toBe(a));
    }
    expect(retired.counts).toEqual(RETIRED_SPECS);
    expect(moved.rows).toBe(1);
  });
});

function termes(valeurs: unknown[]): Terme[] {
  return valeurs.map((v) => {
    if (v instanceof FlottantPy) return flottant(v.valeur);
    if (typeof v === "bigint") return entier(Number(v));
    return Number.isInteger(v) ? entier(v as number) : flottant(v as number);
  });
}

describe("arithmétique à la Python", () => {
  it("sum() compensé de Python 3.13 (entiers puis flottants)", () => {
    for (const e of V.maths.somme as any[]) {
      const r = sommeTermes(termes(e.termes));
      expect(egalNombre(r.v, nombre(e.somme)), ecrit(e.termes)).toBe(true);
      expect(r.f).toBe(!e.entier);
    }
  });

  it("math.fsum", () => {
    for (const e of V.maths.fsomme as any[])
      expect(egalNombre(exactSum(e.termes.map(nombre)), nombre(e.fsum)), ecrit(e.termes)).toBe(true);
  });

  it("statistics : quartiles, médiane, moyenne", () => {
    for (const e of V.maths.statistiques as any[]) {
      const valeurs = e.valeurs.map(nombre) as number[];
      const egal = (a: number[], b: unknown[]): boolean => a.every((x, i) => egalNombre(x, nombre(b[i])));
      expect(egal([...quartilesInclusifs(valeurs)], e.inclusif)).toBe(true);
      expect(egal([...quartilesExclusifs(valeurs)], e.exclusif)).toBe(true);
      expect(egalNombre(median(valeurs), nombre(e.mediane))).toBe(true);
      expect(egalNombre(arithmeticMean(valeurs), nombre(e.moyenne))).toBe(true);
    }
  });

  it("racine cubique, log2 et plancher de log10 identiques à la libm", () => {
    for (const e of V.maths.puissances as any[]) {
      expect(egalNombre(e.n ** (1 / 3), nombre(e.racine_cubique)), `cbrt ${e.n}`).toBe(true);
      expect(Math.ceil(Math.log2(e.n) + 1), `log2 ${e.n}`).toBe(e.ceil_log2);
    }
    for (const e of V.maths.plancher_log10 as any[]) {
      expect(plancherLog10(nombre(e.x)), String(e.x)).toBe(e.plancher);
      if (e.p10 !== null) expect(egalNombre(enFlottant(puissance10(e.plancher)), nombre(e.p10))).toBe(true);
    }
    for (const e of V.maths.p10_negatives as any[])
      expect(egalNombre(puissance10(e.e) as number, nombre(e.valeur))).toBe(true);
  });

  it("a // b sur des flottants", () => {
    for (const e of V.maths.divisions as any[])
      expect(egalNombre(floorDivide(nombre(e.a), nombre(e.b)), nombre(e.div)), `${e.a} // ${e.b}`).toBe(true);
  });

  it("timedelta(days=…) et timedelta * 0,02", () => {
    for (const e of V.maths.durees as any[]) {
      if (e.exception) {
        expect(exceptionMessage(() => dureeJours(nombre(e.jours)))).toBe(e.exception.message);
        continue;
      }
      expect(dureeJours(nombre(e.jours)), String(e.jours)).toBe(BigInt(e.us));
    }
    for (const e of V.maths.produits as any[]) expect(dureeFois(BigInt(e.us), 0.02)).toBe(BigInt(e.fois));
  });
});
