// SPDX-License-Identifier: MIT
/** apps/core/test/charts/replay.ts — the recorded outputs of the chart engine (`../vecteurs/graphiques-moteur.json`): reader, writer and the calls each recorded row replays. */
import { readFileSync } from "node:fs";

import { getCloseMatches } from "@elpis/common";
import type { Dict } from "@elpis/common";

import { dump, readRecording } from "../recorded-json";
import { floorDivide } from "../../src/charts/moteur/compile/statistiques";
import { runChart } from "../../src/charts/moteur/index";
import type { Opt } from "../../src/charts/moteur/index";
import { monthKey, Notes, toDate, toNumber, toRecords } from "../../src/charts/moteur/normalise";
import { fold } from "../../src/charts/moteur/readers";
import {
  PARAM_DEFAULTS,
  PARAM_SCHEMAS,
  PER_TYPE,
  ROW_SCHEMA,
  toolDescription,
} from "../../src/charts/moteur/parametres";
import {
  compensatedSum,
  enFlottant,
  median,
  palierRond,
  plancherLog10,
  quartiles,
  sommeTermes,
} from "../../src/charts/moteur/numerics";
import type { Terme } from "../../src/charts/moteur/numerics";
import { buildSpec, MAX_ROWS, MAX_SERIES, ROLE_NAMES, SpecError } from "../../src/charts/moteur/spec";
import { dureeJours } from "../../src/charts/moteur/temps";

/** One recorded row of a section: what the call was given and what it returned. */
export interface Row {
  name?: string;
  input: unknown;
  output: unknown;
  id?: string;
}

interface Recording {
  maintenant: number[];
  tables: Record<string, unknown>;
  eviction: { premier: number | null; apres: number | null; dernier: number | null; taille: number };
  [section: string]: unknown;
}

let loaded: Recording | undefined;

/** The recording, read once. */
export function recording(): Recording {
  loaded ??= readRecording(
    readFileSync(new URL("../vecteurs/graphiques-moteur.json", import.meta.url), "utf-8"),
  ) as Recording;
  return loaded;
}

/** First difference between two texts, with the context. */
export function difference(obtained: string, recorded: string): string {
  let i = 0;
  while (i < obtained.length && i < recorded.length && obtained[i] === recorded[i]) i++;
  return `at ${i}\n  now: …${obtained.slice(Math.max(0, i - 80), i + 100)}\n  rec: …${recorded.slice(Math.max(0, i - 80), i + 100)}`;
}

/** Fixed time of the Gantt "today" line, in the local wall time of the process. */
export function maintenant(): Date {
  const [a, m, j, h, mi, s, us] = recording().maintenant;
  return new Date(a ?? 0, (m ?? 1) - 1, j, h, mi, s, (us ?? 0) / 1000);
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** The engine's constants, as the tables section records them. */
export function tablesNow(): Record<string, unknown> {
  return {
    ROLE_NAMES,
    PER_TYPE: Object.fromEntries(PER_TYPE),
    PARAM_SCHEMAS,
    PARAM_DEFAULTS,
    ROW_SCHEMA,
    descriptions: Object.fromEntries([...PER_TYPE.keys()].map((k) => [k, toolDescription(k)])),
    MAX_ROWS,
    MAX_SERIES,
  };
}

/** A call over a recorded input of the type `T`. */
function on<T>(f: (input: T) => unknown): (input: unknown) => unknown {
  return (input) => f(input as T);
}

/** What each section's call returns for a recorded input. */
export const PLAYS: Record<string, (input: unknown) => unknown> = {
  plis: (entree) => fold(entree),
  nombres: (entree) => {
    try {
      const r = toNumber(entree);
      return { value: r.value, unit: r.unit };
    } catch (e) {
      return { exception: message(e) };
    }
  },
  dates: (entree) => ({ date: toDate(entree), mois: monthKey(entree) }),
  proches: on((i: { mot: string; possibilites: string[]; n: number; cutoff: number }) =>
    getCloseMatches(i.mot, i.possibilites, i.n, i.cutoff),
  ),
  enregistrements: on((i: { data: unknown }) => {
    const notes = new Notes();
    try {
      const lignes = toRecords(i.data, notes);
      return { lignes: lignes.map((l) => [...l.entries()]), fixes: notes.fixes, warnings: notes.warnings };
    } catch (e) {
      return { exception: message(e) };
    }
  }),
  specs: on((args: Dict) => {
    try {
      const s = buildSpec(args);
      return {
        kind: s.kind,
        lignes: s.rows.length,
        tree: s.tree !== null,
        colonnes: s.cols.map((c) => [c.name, c.kind, c.unit, c.nCoerced, c.dates, c.months, c.example]),
        x: s.x?.name ?? null,
        ys: s.ys.map((c) => c.name),
        group: s.group?.name ?? null,
        size: s.size?.name ?? null,
        levels: s.levels.map((c) => c.name),
        opts: {
          title: s.opts.title,
          unit: s.opts.unit,
          stack: s.opts.stack,
          horizontal: s.opts.horizontal,
          sort: s.opts.sort,
          top: s.opts.top,
          show_values: s.opts.showValues,
          highlight: s.opts.highlight,
          lines: s.opts.lines.map((l) => ({ value: l.value, label: l.label })),
          trend: s.opts.trend,
        },
        fixes: s.notes.fixes,
        warnings: s.notes.warnings,
      };
    } catch (e) {
      return e instanceof SpecError
        ? { specError: { message: e.message, fix: e.fix, example: e.example } }
        : { exception: message(e) };
    }
  }),
  somme: on((termes: Terme[]) => sommeTermes(termes)),
  statistiques: on((valeurs: number[]) => ({
    inclusif: quartiles(valeurs),
    exclusif: quartiles(valeurs, true),
    mediane: median(valeurs),
    moyenne: compensatedSum(valeurs) / valeurs.length,
  })),
  puissances: on((n: number) => ({ racine_cubique: n ** (1 / 3), ceil_log2: Math.ceil(Math.log2(n) + 1) })),
  plancher_log10: on((x: number) => ({ plancher: plancherLog10(x), p10: enFlottant(palierRond(x, [1])) })),
  divisions: on((i: { a: number; b: number }) => floorDivide(i.a, i.b)),
  durees: on((jours: number) => {
    try {
      return { us: Number(dureeJours(jours)) };
    } catch (e) {
      return { exception: message(e) };
    }
  }),
};

/** A chart call of the recording: the engine's answer, the type, the option, or the error. */
export interface ChartCall {
  args: Dict;
  session: string | null;
  tz?: string;
}

export function playChart(i: ChartCall, now: Date = maintenant()): unknown {
  if (i.tz !== undefined) process.env["TZ"] = i.tz;
  try {
    const [resultat, option, type] = runChart(i.args, i.session, now);
    return { resultat, type, option: option as Opt | null };
  } catch (e) {
    return { exception: message(e) };
  }
}

/** Fails with the first difference when `obtained` is not the recorded value (both written as a recording writes them). */
export function expectRecorded(label: string, obtained: unknown, recorded: unknown): void {
  const a = dump(obtained);
  const b = dump(recorded);
  if (a !== b) throw new Error(`${label}: ${difference(a, b)}`);
}

/** Every recorded row of `section` replayed (`maths.somme` for a nested one): what the call returns is what was recorded; the number of rows. */
export function replaySection(section: string): number {
  const play = PLAYS[section.split(".").pop() ?? section];
  if (play === undefined) throw new Error(`no call for ${section}`);
  const rows = section
    .split(".")
    .reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], recording()) as Row[];
  for (const row of rows)
    expectRecorded(row.name ?? dump(row.input).slice(0, 100), play(row.input), row.output);
  return rows.length;
}
