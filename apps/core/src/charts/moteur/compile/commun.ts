// SPDX-License-Identifier: MIT
/** apps/core/src/charts/moteur/compile/commun.ts — shared parts of the ECharts compilers: numbers and dates in the reader's language, categories × series, base options. */
import { fixedText, trimEndChars } from "@elpis/common";
import { formatsFor } from "@elpis/i18n";

import { currentLanguage, t } from "../../../language";
import { ChartDataError } from "../errors";
import {
  compensatedSum,
  enFlottant,
  entier,
  flottant,
  item,
  plancherLog10,
  puissance10,
  sommeTermes,
} from "../numerics";
import type { Terme } from "../numerics";

import type { Column } from "../normalise";
import { monthKey, num, toDate } from "../normalise";
import { cellText, lg } from "../readers";
import { dims, MAX_SERIES, measures, SpecError } from "../spec";
import type { Spec } from "../spec";

/** ECharts option: plain JSON built piecewise (keys in insertion order). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Opt = Record<string, any>;

/** Name of the category that gathers the smallest ones. */
export const otherName = (): string => t("server:chart.other");

/** Day and month of a label, with the year when given. */
export function shortDate(month: number, day: number, year?: number): string {
  return formatsFor(currentLanguage()).date(Date.UTC(year ?? 2000, month - 1, day), {
    day: "numeric",
    month: "short",
    ...(year === undefined ? {} : { year: "numeric" }),
    timeZone: "UTC",
  });
}

/** The twelve short months, or the seven one-letter days from Sunday. */
export function calendarNames(part: "month" | "weekday"): string[] {
  const options = { [part]: part === "month" ? "short" : "narrow", timeZone: "UTC" };
  const formats = formatsFor(currentLanguage());
  // 2 January 2000 is a Sunday.
  return Array.from({ length: part === "month" ? 12 : 7 }, (_, i) =>
    formats.date(part === "month" ? Date.UTC(2000, i, 2) : Date.UTC(2000, 0, 2 + i), options),
  );
}

export const ORDINAL_RAMP = ["#256abf", "#2a78d6", "#3987e5", "#5598e7", "#6da7ec", "#86b6ef"];

/** `x or 0`: a zero (integer or float) or an absence gives the integer 0. */
export function ou0(x: number | null): Terme {
  return x === null || x === 0 ? entier(0) : flottant(x);
}

const NARROW_SPACE = "\u202f";

/** A percentage as the reader's language writes it. */
export const percentText = (value: string): string => t("server:chart.percent", { value });

/** Writes the name and the value of a point in the reader's language; prepared once for the many points of a chart. */
export function pointWriter(): (name: string, value: string) => string {
  const pattern = t("server:chart.point", { name: "\ue000", value: "\ue001" });
  return (name, value) => pattern.replace(/[\ue000\ue001]/gu, (c) => (c === "\ue000" ? name : value));
}

const separatorsByLanguage = new Map<string, Readonly<Record<string, string>>>();

/** Grouping mark, decimal mark and minus sign of the reader's language. */
function separators(): Readonly<Record<string, string>> {
  const lang = currentLanguage();
  let found = separatorsByLanguage.get(lang);
  if (found === undefined) {
    const sample = formatsFor(lang).number(12345.6);
    found = { ",": sample.charAt(2), ".": sample.at(-2) ?? ".", "-": "−" };
    separatorsByLanguage.set(lang, found);
  }
  return found;
}

/** A value in the reader's language, shortened from ten thousand, with its unit. */
export function amount(v: number | null, unit = "", digits = 2): string {
  if (v === null) return "—";
  const a = Math.abs(v);
  let s = v;
  let suf = "";
  if (a >= 1e9) [s, suf] = [v / 1e9, ` ${t("server:chart.billion")}`];
  else if (a >= 1e6) [s, suf] = [v / 1e6, " M"];
  else if (a >= 1e4) [s, suf] = [v / 1e3, " k"];
  let txt = digits
    ? trimEndChars(trimEndChars(fixedText(s, digits, { grouping: true }), "0"), ".")
    : fixedText(s, 0, { grouping: true });
  const marks = separators();
  txt = txt.replace(/[,.-]/gu, (c) => marks[c] ?? c);
  const sep = unit ? NARROW_SPACE : "";
  return !suf || !unit ? `${txt}${suf}${sep}${unit}` : `${txt}${suf}${unit}`;
}

/** Exact `int >= float`. */
function entierSuperieur(r: bigint, v: number): boolean {
  return r >= BigInt(Number.isInteger(v) ? v : Math.ceil(v));
}

/** "Round" ceiling of a value: the number to write and its float, converted on demand only (an integer too large for a float refuses the chart). */
export function niceCeil(v: number): { valeur: () => number; sortie: number } {
  if (v <= 0) return { valeur: () => 1, sortie: 1 };
  const e = puissance10(plancherLog10(v));
  const multiples = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  for (const m of multiples) {
    if (typeof e === "bigint") {
      if (Number.isInteger(m)) {
        const r = BigInt(m) * e;
        if (entierSuperieur(r, v)) return { valeur: () => enFlottant(r), sortie: Number(r) };
      } else {
        const x = m * enFlottant(e);
        if (x >= v) return { valeur: () => x, sortie: x };
      }
    } else {
      const x = m * e;
      if (x >= v) return { valeur: () => x, sortie: x };
    }
  }
  if (typeof e === "bigint") return { valeur: () => enFlottant(10n * e), sortie: Number(10n * e) };
  return { valeur: () => 10 * e, sortie: 10 * e };
}

/** Label of a category: the name of an empty one, an integer without ".0", else its text. */
export function label(v: unknown): string {
  if (v === null || v === undefined) return t("server:chart.empty");
  return cellText(v);
}

export interface Serie {
  name: string;
  data: (number | null)[];
}

/** Categories to highlight that do exist; the unknown ones are announced, and nothing is greyed when none exists. */
export function highlightConnu(spec: Spec, cats: readonly string[]): Set<string> {
  const voulus = spec.opts.highlight ?? [];
  const connus = voulus.filter((h) => cats.includes(h));
  const inconnus = voulus.filter((h) => !cats.includes(h));
  if (inconnus.length > 0)
    spec.notes.warn(
      `highlight not found among the categories: ${inconnus.join(", ")}` +
        (connus.length === 0 ? " (nothing grayed out)" : ""),
    );
  return new Set(connus);
}

export function cartesian(spec: Spec, multi = true): [string[], Serie[], string, string[]] {
  const { rows, cols, notes } = spec;
  const d = dims(cols);
  const m = measures(cols);
  const explicites = new Set(spec.ys.map((c) => c.name));
  const x =
    spec.x ??
    d.find((c) => !explicites.has(c.name) && (c.dates || c.months)) ??
    d.find((c) => !explicites.has(c.name)) ??
    null;
  const used = new Set([x, spec.group, spec.size].filter((c) => c !== null).map((c) => c.name));
  let ys = spec.ys.length > 0 ? spec.ys : m.filter((c) => !used.has(c.name));
  if (ys.length === 0) {
    const mi = (c: Column): boolean => {
      const vus = rows.map((r) => lg(r, c.name)).filter((v) => v !== null && v !== "");
      return vus.length > 0 && vus.filter((v) => num(v) !== null).length * 2 > vus.length;
    };
    const quasi = d.find((c) => c.kind === "text" && !used.has(c.name) && mi(c));
    if (quasi !== undefined) {
      ys = [quasi];
      notes.warn(`'${quasi.name}' is mostly numeric: read as numbers, the other cells are ignored`);
    }
  }
  if (ys.length === 0)
    throw new SpecError(
      `no numeric column to plot (columns: ${cols.map((c) => c.name).join(", ")})`,
      'add a column of numbers, or name it with y=["column"]',
      [
        { category: "A", value: 12 },
        { category: "B", value: 7 },
      ],
    );
  let group = spec.group;
  if (group !== null && (group === x || ys.length > 1)) {
    spec.notes.fix(
      `group '${group.name}' ignored: ` +
        (group === x ? "it is already the category (x)" : "one column per series, all plotted"),
    );
    group = null;
  }
  if (multi && group === null && ys.length === 1 && x !== null) {
    const others = d.filter((c) => c !== x && !ys.includes(c));
    if (others.length > 0 && !["pie", "donut", "rose", "funnel", "waterfall"].includes(spec.kind)) {
      group = others[0] ?? null;
      if (group !== null) notes.fix(`long format: series = column '${group.name}'`);
    }
  }
  spec.group = group;
  if (group !== null && ys.length > 1) {
    notes.warn(`group + several y: only '${item(ys, 0).name}' is plotted`);
    ys = ys.slice(0, 1);
  }

  const cats = new Map<string, unknown>();
  rows.forEach((r, i) => {
    const key = x !== null ? label(lg(r, x.name)) : `#${i + 1}`;
    if (!cats.has(key)) cats.set(key, x !== null ? lg(r, x.name) : key);
  });
  let keys = [...cats.keys()];
  if (x !== null && (x.dates || x.months)) {
    const sk = (k: string): string => (x.dates ? toDate(cats.get(k)) : monthKey(cats.get(k))) ?? "";
    const triees = [...keys].sort((a, b) => {
      const [x, y] = [sk(a), sk(b)];
      return x < y ? -1 : x > y ? 1 : 0;
    });
    if (keys.some((k, i) => k !== triees[i])) {
      keys = triees;
      notes.fix(`'${x.name}' sorted chronologically`);
    }
  }

  const series = new Map<string, Map<string, number | null>>();
  const vides = new Map<string, { n: number; ex: string[] }>();
  let dup = false;
  rows.forEach((r, i) => {
    const key = x !== null ? label(lg(r, x.name)) : `#${i + 1}`;
    const noms: [string, (typeof ys)[number]][] =
      group !== null ? [[label(lg(r, group.name)), item(ys, 0)]] : ys.map((c) => [c.name, c]);
    for (const [sname, col] of noms) {
      const v = num(lg(r, col.name));
      if (v === null) {
        const brut = lg(r, col.name);
        const e = vides.get(col.name) ?? { n: 0, ex: [] };
        e.n++;
        if (brut !== null && brut !== "" && e.ex.length < 5) e.ex.push(cellText(brut));
        vides.set(col.name, e);
      }
      let s = series.get(sname);
      if (s === undefined) {
        s = new Map();
        series.set(sname, s);
      }
      const prec = s.get(key);
      if (s.has(key) && prec !== null && prec !== undefined && v !== null) {
        s.set(key, (prec ? prec : 0) + v);
        dup = true;
      } else if (!s.has(key) || prec === null) s.set(key, v);
    }
  });
  for (const [nom, e] of vides)
    notes.warn(
      `${e.n} empty or non-numeric value(s) in '${nom}': not drawn` +
        (e.ex.length > 0 ? ` (${e.ex.join(", ")})` : ""),
    );
  if (dup) notes.warn(`several rows share the same '${x !== null ? x.name : "x"}': summed`);

  let out: Serie[] = [...series].map(([name, s]) => ({
    name,
    data: keys.map((k) => {
      const v = s.get(k);
      return v === undefined || v === null ? null : v;
    }),
  }));

  const totals = keys.map((_, i) => sommeTermes(out.map((s) => ou0(abs(item(s.data, i))))).v);
  let order = keys.map((_, i) => i);
  if (spec.opts.sort === "asc" || spec.opts.sort === "desc") {
    const desc = spec.opts.sort === "desc";
    order = [...order].sort((a, b) =>
      desc ? item(totals, b) - item(totals, a) : item(totals, a) - item(totals, b),
    );
  }
  const top = spec.opts.top;
  if (top > 0 && keys.length > top) {
    const best = new Set([...order].sort((a, b) => item(totals, b) - item(totals, a)).slice(0, top));
    const keep = order.filter((i) => best.has(i));
    const rest = order.filter((i) => !best.has(i));
    const newKeys = [...keep.map((i) => item(keys, i)), otherName()];
    for (const s of out)
      s.data = [...keep.map((i) => item(s.data, i)), sommeTermes(rest.map((i) => ou0(item(s.data, i)))).v];
    notes.fix(`top ${top}: ${rest.length} categories folded into '${otherName()}'`);
    keys = newKeys;
  } else {
    keys = order.map((i) => item(keys, i));
    for (const s of out) s.data = order.map((i) => item(s.data, i));
  }

  if (out.length > MAX_SERIES) {
    const poids = (s: Serie): number => compensatedSum(s.data.map((v) => Math.abs(v ?? 0)));
    const ranked = [...out].sort((a, b) => poids(b) - poids(a));
    const keepS = new Set(ranked.slice(0, MAX_SERIES - 1));
    const restS = ranked.slice(MAX_SERIES - 1);
    const other: Serie = {
      name: otherName(),
      data: keys.map((_, i) => sommeTermes(restS.map((s) => ou0(item(s.data, i)))).v),
    };
    out = [...out.filter((s) => keepS.has(s)), other];
    notes.fix(`${restS.length} series folded into '${otherName()}' (8 colors max)`);
  }

  if (out.length === 2 && group === null) {
    const echelle = (s: Serie): number =>
      s.data.reduce<number>((mx, v) => (v === null ? mx : Math.max(mx, Math.abs(v))), 0);
    const a = echelle(item(out, 0));
    const b = echelle(item(out, 1));
    if (a && b && Math.max(a, b) / Math.min(a, b) > 25)
      notes.warn("two series with very different scales: one chart per series would read better");
  }
  return [keys, out, x !== null ? x.name : "", ys.map((c) => c.name)];
}

function abs(x: number | null): number | null {
  return x === null ? null : Math.abs(x);
}

export function base(spec: Spec): Opt {
  const o: Opt = { animationDuration: 500, animationEasing: "cubicOut" };
  const t = spec.opts.title;
  if (t || spec.opts.subtitle) o["title"] = { text: t, subtext: spec.opts.subtitle, left: 4, top: 2 };
  o["_elpis"] = { kind: spec.kind, unit: spec.opts.unit, table: table(spec) };
  return o;
}

function table(spec: Spec): Opt {
  const names = spec.cols.map((c) => c.name);
  return {
    columns: names,
    rows: spec.rows.slice(0, 500).map((r) => names.map((n) => lg(r, n))),
    truncated: spec.rows.length > 500,
  };
}

export function legend(o: Opt, n: number, force = false): void {
  if (n > 1 || force)
    o["legend"] = {
      type: "scroll",
      top: o["title"] ? 30 : 4,
      left: "center",
      icon: "roundRect",
      itemWidth: 12,
      itemHeight: 8,
    };
}

export function grid(o: Opt, bottom = 28): void {
  let top = 34;
  if (o["title"]) top += 26 + (o["title"].subtext ? 16 : 0);
  if (o["legend"]) top += 26;
  o["grid"] = { top, left: 12, right: 20, bottom };
}

export function zoom(o: Opt, n: number, axis = "x", threshold = 30): number {
  if (n <= threshold) return 28;
  const key = axis === "x" ? "xAxisIndex" : "yAxisIndex";
  o["dataZoom"] = [
    { type: "inside", [key]: 0 },
    { type: "slider", [key]: 0, height: 18, bottom: 6, showDetail: false, brushSelect: false },
  ];
  return 56;
}

export function valueLabel(pos = "top"): Opt {
  return { show: true, position: pos, color: "@ink2", fontSize: 11 };
}

export function markLines(spec: Spec, axis: string): Opt | null {
  if (spec.opts.lines.length === 0) return null;
  return {
    symbol: "none",
    silent: false,
    lineStyle: { type: "dashed", color: "@ink2", width: 1.5 },
    label: { position: "insideEndTop", color: "@ink2", fontSize: 11 },
    data: spec.opts.lines.map((ln) => {
      const texte = ln.label || amount(ln.value, spec.opts.unit);
      return { [axis]: ln.value, name: texte, label: { formatter: texte } };
    }),
  };
}

/** `x ** 2` : OverflowError quand le carré d'un flottant fini sort des flottants. */
function carre(x: number): number {
  const r = x * x;
  if (!Number.isFinite(r) && Number.isFinite(x))
    throw new ChartDataError("(34, 'Numerical result out of range')");
  return r;
}

/** Régression linéaire : pente, ordonnée et R². */
export function regression(
  xs: readonly (number | null)[],
  ys: readonly (number | null)[],
): [number, number, number] | null {
  const pts: [number, number][] = [];
  xs.forEach((a, i) => {
    const b = ys[i];
    if (a !== null && b !== null && b !== undefined) pts.push([a, b]);
  });
  if (pts.length < 3) return null;
  const n = pts.length;
  const mx = compensatedSum(pts.map((p) => p[0])) / n;
  const my = compensatedSum(pts.map((p) => p[1])) / n;
  const sxx = compensatedSum(pts.map((p) => carre(p[0] - mx)));
  if (sxx === 0) return null;
  const sxy = compensatedSum(pts.map((p) => (p[0] - mx) * (p[1] - my)));
  const a = sxy / sxx;
  const b = my - a * mx;
  const ssTot = compensatedSum(pts.map((p) => carre(p[1] - my))) || 1;
  const ssRes = compensatedSum(pts.map((p) => carre(p[1] - (a * p[0] + b))));
  return [a, b, 1 - ssRes / ssTot];
}
