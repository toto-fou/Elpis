// SPDX-License-Identifier: MIT
/** apps/core/test/charts/moteur-readers-forms.test.ts — characterization of the chart engine: for each form a model may write (number, date, flag, name, option, cell), the value or chart the engine gives back. */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { runChart } from "../../src/charts/moteur/index";
import { monthKey, Notes, resolveKind, toDate, toNumber, toRecords } from "../../src/charts/moteur/normalise";
import { fold } from "../../src/charts/moteur/readers";
import { RULES } from "./retired-rows";
import { decodeJson, ecrit } from "./vecteurs-moteur";
import type { Rule } from "./retired-rows";

/** Section name -> [input as JSON text, rule, outcome] rows whose recorded outcome pinned a side effect of Python's coercion: the rule names it, the outcome is the one the readers give. */
const CHANGES = JSON.parse(
  readFileSync(new URL("./readers-forms-changes.json", import.meta.url), "utf-8"),
) as Record<string, [string, Rule, string][]>;

/** Section name -> [input as JSON text, outcome] rows: the recorded outcome of each form (the rows listed in CHANGES have another outcome). */
const FORMS = JSON.parse(readFileSync(new URL("./readers-forms.json", import.meta.url), "utf-8")) as Record<
  string,
  [string, string][]
>;

/** Option digest recorded while the engine wrote a whole float as `120.0` -> digest of the same option written with plain numbers (same values, checked once against the engine of the recording). */
const DIGESTS = JSON.parse(
  readFileSync(new URL("./readers-forms-digests.json", import.meta.url), "utf-8"),
) as Record<string, string>;

const OPTION_DIGEST = /"([0-9a-f]{8})"\]$/u;

/** A recorded chart outcome with its option digest moved to the plain-number spelling. */
function plainNumbers(recorded: string): string {
  return recorded.replace(OPTION_DIGEST, (whole, d: string) => {
    const now = DIGESTS[d];
    return now === undefined ? whole : `"${now}"]`;
  });
}

const dump = ecrit;
const load = decodeJson;
const digest = (text: string): string => createHash("sha1").update(text).digest("hex").slice(0, 8);

function outcome(f: () => unknown): string {
  try {
    return dump(f());
  } catch (e) {
    return `throws ${e instanceof Error ? e.name : "?"}: ${e instanceof Error ? e.message : String(e)}`;
  }
}

/** A chart call as JSON text: the result and a digest of the option, or the failure. */
const chart = (call: string): string =>
  outcome(() => {
    const [result, option] = runChart(load(call) as Record<string, unknown>);
    return [result, option === null ? null : digest(dump(option))];
  });

const records = (text: string, labels: unknown = null): unknown => {
  const notes = new Notes();
  const rows = toRecords(load(text), notes, labels);
  return [rows.map((m) => [...m.entries()]), notes.fixes, notes.warnings];
};

const BASE = '[{"c": "a", "v": 1}, {"c": "b", "v": 2}, {"c": "c", "v": 3}]';
const ROWS2 = (cell: string): string => `{"c": ${cell}, "v": 1}, {"c": "z", "v": 2}`;

/** How each section turns its input text into an outcome. */
const RUNNERS: Record<string, (input: string) => string> = {
  toNumber: (t) =>
    outcome(() => {
      const n = toNumber(load(t));
      return [n.value, n.unit, n.coerced];
    }),
  toDate: (t) => outcome(() => toDate(load(t))),
  monthKey: (t) => outcome(() => monthKey(load(t))),
  fold: (t) => outcome(() => fold(load(t))),
  resolveKind: (t) => outcome(() => resolveKind(load(t))),
  toRecords: (t) => outcome(() => records(t)),
  "y forms": (t) => chart(`{"type": "bar", "data": ${BASE}, "y": ${t}}`),
  "x forms": (t) => chart(`{"type": "bar", "data": ${BASE}, "x": ${t}}`),
  "group forms": (t) =>
    chart(
      `{"type": "bar", "data": [{"c": "a", "g": "u", "v": 1}, {"c": "b", "g": "w", "v": 2}], "group": ${t}}`,
    ),
  "category cell (bar)": (t) => chart(`{"type": "bar", "data": [${ROWS2(t)}]}`),
  "category cell (pie)": (t) => chart(`{"type": "pie", "data": [${ROWS2(t)}]}`),
  "sankey node": (t) =>
    chart(
      `{"type": "sankey", "data": [{"source": ${t}, "target": "t", "value": 3}, {"source": "t", "target": "u", "value": 2}]}`,
    ),
  "tree node": (t) =>
    chart(`{"type": "tree", "data": [{"name": "root", "parent": ""}, {"name": ${t}, "parent": "root"}]}`),
  "tree parent": (t) =>
    chart(`{"type": "tree", "data": [{"name": "root", "parent": ""}, {"name": "kid", "parent": ${t}}]}`),
  "treemap level": (t) =>
    chart(`{"type": "treemap", "data": [{"a": ${t}, "b": "x", "v": 3}, {"a": "z", "b": "y", "v": 2}]}`),
  "gantt name": (t) =>
    chart(
      `{"type": "gantt", "data": [{"t": ${t}, "start": "2024-01-02", "end": "2024-01-09"}, {"t": "b", "start": "2024-01-03", "end": "2024-01-04"}]}`,
    ),
  "gantt group": (t) =>
    chart(
      `{"type": "gantt", "group": "g", "data": [{"t": "a", "g": ${t}, "start": "2024-01-02", "end": "2024-01-09"}, {"t": "b", "g": "q", "start": "2024-01-03", "end": "2024-01-04"}]}`,
    ),
  "scatter name": (t) =>
    chart(
      `{"type": "scatter", "x": "x", "y": "y", "data": [{"nom": ${t}, "x": 1, "y": 2}, {"nom": "z", "x": 2, "y": 4}, {"nom": "q", "x": 3, "y": 5}]}`,
    ),
  "calendar unreadable": (t) =>
    chart(`{"type": "calendar", "data": [{"d": ${t}, "v": 1}, {"d": "2024-01-02", "v": 2}]}`),
  "heatmap split": (t) =>
    chart(
      `{"type": "heatmap", "x": "p", "data": [{"p": ${t}, "v": 1}, {"p": "Lundi matin", "v": 2}, {"p": "Lundi soir", "v": 3}]}`,
    ),
  "value cell": (t) =>
    chart(`{"type": "bar", "data": [{"c": "a", "v": ${t}}, {"c": "b", "v": 2}, {"c": "c", "v": 3}]}`),
  "waterfall step": (t) =>
    chart(`{"type": "waterfall", "data": [{"etape": ${t}, "m": 10}, {"etape": "B", "m": 5}]}`),
  "funnel stage": (t) => chart(`{"type": "funnel", "data": [{"e": ${t}, "n": 10}, {"e": "B", "n": 5}]}`),
  "radar axis": (t) =>
    chart(`{"type": "radar", "data": [{"s": ${t}, "a": 1, "b": 2}, {"s": "z", "a": 2, "b": 3}]}`),
  "boxplot group": (t) =>
    chart(
      `{"type": "boxplot", "group": "g", "data": [{"g": ${t}, "v": 1}, {"g": ${t}, "v": 2}, {"g": ${t}, "v": 3}, {"g": "z", "v": 4}, {"g": "z", "v": 5}]}`,
    ),
  "data forms": (t) => chart(`{"type": "bar", "data": ${t}}`),
  "data forms auto": (t) => chart(`{"type": "auto", "data": ${t}}`),
  "type forms": (t) => chart(`{"type": ${t}, "data": ${BASE}}`),
  "lines label": (t) => chart(`{"type": "bar", "data": ${BASE}, "lines": [{"value": 5, "label": ${t}}]}`),
  "labels forms": (t) => chart(`{"type": "bar", "data": [1, 2, 3], "labels": ${t}}`),
};

/** An option given to a bar chart over three rows. */
function optionRunner(key: string): (input: string) => string {
  return (t) => chart(`{"type": "bar", "data": ${BASE}, "${key}": ${t}}`);
}
for (const key of Object.keys(FORMS))
  if (key.startsWith("option ")) RUNNERS[key] = optionRunner(key.slice("option ".length));

describe("forms the chart engine reads", () => {
  for (const [section, rows] of Object.entries(FORMS))
    it(`${section}: ${rows.length} forms`, () => {
      const run = RUNNERS[section];
      if (run === undefined) throw new Error(`no runner for ${section}`);
      const changed = new Map((CHANGES[section] ?? []).map(([input, , outcome]) => [input, outcome]));
      for (const [input, recorded] of rows)
        expect(run(input), `${section} ${input}`).toBe(plainNumbers(changed.get(input) ?? recorded));
    });

  it("every moved digest belongs to a recorded outcome", () => {
    const outcomes = [
      ...Object.values(FORMS).flatMap((rows) => rows.map(([, recorded]) => recorded)),
      ...Object.values(CHANGES).flatMap((rows) => rows.map(([, , changed]) => changed)),
    ];
    const recorded = new Set(outcomes.map((o) => OPTION_DIGEST.exec(o)?.[1]));
    expect(Object.keys(DIGESTS).filter((d) => !recorded.has(d))).toEqual([]);
    expect(Object.keys(DIGESTS)).toHaveLength(275);
  });

  it("every changed outcome belongs to a rule, and the rows are counted per rule", () => {
    const counts: Record<string, number> = {};
    for (const [section, rows] of Object.entries(CHANGES))
      for (const [input, rule] of rows) {
        expect(Object.keys(RULES), `${section} ${input}`).toContain(rule);
        expect(
          FORMS[section]?.some(([recorded]) => recorded === input),
          `${section} ${input}`,
        ).toBe(true);
        counts[rule] = (counts[rule] ?? 0) + 1;
      }
    expect(counts).toEqual({
      "bool-as-count": 10,
      "non-ascii-digits": 7,
      "c0-separators": 1,
      truthiness: 12,
      "python-spelling": 85,
      "flag-words": 34,
      "unhashable-lists": 4,
      "legend-names": 1,
      "integer-keys-first": 6,
    });
  });
});
