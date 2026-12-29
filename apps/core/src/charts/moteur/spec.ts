// SPDX-License-Identifier: MIT
/** apps/core/src/charts/moteur/spec.ts — call arguments (tolerant) → canonical specification `Spec`. */
import { estDict, generalText } from "@elpis/common";
import type { Dict } from "@elpis/common";

import { matchColumn, Notes, num, profile, toRecords } from "./normalise";
import { cellText, estDictOuLigne, fold, optionText, paires } from "./readers";
import type { Column } from "./normalise";
import type { Ligne } from "./readers";
import type { GenreColonne } from "./normalise";

export const MAX_ROWS = 10_000;
/** Beyond it the smallest series are gathered: there is no ninth colour. */
export const MAX_SERIES = 8;

const STACKS = new Set(["none", "stacked", "percent"]);
const SORTS = new Set(["none", "asc", "desc"]);

/** Ligne de repère (cible, seuil). */
interface LigneRepere {
  value: number;
  label: string;
}

interface OptionsSpec {
  title: string;
  unit: string;
  stack: string;
  horizontal: boolean;
  sort: string;
  top: number;
  showValues: boolean;
  highlight: string[] | null;
  lines: LigneRepere[];
  trend: boolean;
  /** Cumuls lus dans les données d'une cascade (rempli par le compilateur). */
  wfCum?: (number | null)[];
}

export class Spec {
  kind: string;
  readonly rows: Ligne[];
  readonly cols: Column[];
  readonly notes: Notes;
  x: Column | null = null;
  ys: Column[] = [];
  group: Column | null = null;
  size: Column | null = null;
  levels: Column[] = [];
  readonly opts: OptionsSpec;
  readonly tree: unknown[] | null;

  constructor(
    kind: string,
    rows: Ligne[],
    cols: Column[],
    notes: Notes,
    opts: OptionsSpec,
    tree: unknown[] | null,
  ) {
    this.kind = kind;
    this.rows = rows;
    this.cols = cols;
    this.notes = notes;
    this.opts = opts;
    this.tree = tree;
  }
}

export class SpecError extends Error {
  readonly fix: string;
  readonly example: unknown;

  constructor(message: string, fix = "", example: unknown = null) {
    super(message);
    this.name = "SpecError";
    this.fix = fix;
    this.example = example;
  }
}

export const ROLE_NAMES: Readonly<Record<string, readonly string[]>> = {
  source: ["source", "from", "de", "origine", "depuis", "src", "emetteur", "provenance"],
  target: ["target", "to", "vers", "destination", "dest", "cible", "recepteur"],
  open: ["open", "o", "ouverture", "ouv", "first"],
  high: ["high", "h", "haut", "plus_haut", "max_jour", "hi"],
  low: ["low", "l", "bas", "plus_bas", "min_jour", "lo"],
  close: ["close", "c", "cloture", "fermeture", "dernier", "last"],
  start: ["start", "debut", "date_debut", "begin", "start_date", "commence", "depart", "du"],
  end: ["end", "fin", "date_fin", "finish", "end_date", "echeance", "au", "until"],
  max: ["max", "maximum", "objectif", "cible", "target", "total", "sur", "plafond", "capacite"],
  previous: [
    "previous",
    "precedent",
    "avant",
    "n_1",
    "prev",
    "last_period",
    "periode_precedente",
    "reference",
  ],
  parent: [
    "parent",
    "parent_id",
    "manager",
    "responsable",
    "chef",
    "pere",
    "rattache_a",
    "superieur",
    "reports_to",
  ],
  min_: ["min", "minimum"],
  q1: ["q1", "quartile1", "premier_quartile", "p25"],
  median: ["median", "mediane", "q2", "p50"],
  q3: ["q3", "quartile3", "troisieme_quartile", "p75"],
};

/** Première colonne dont le nom plié désigne le rôle (et dont le genre convient). */
export function byName(
  cols: readonly Column[],
  role: string,
  kinds: readonly GenreColonne[] | null = null,
): Column | null {
  const names = ROLE_NAMES[role] ?? [];
  return cols.find((c) => names.includes(fold(c.name)) && (kinds === null || kinds.includes(c.kind))) ?? null;
}

export function dims(cols: readonly Column[]): Column[] {
  return cols.filter((c) => c.kind === "text" || c.kind === "date");
}

export function measures(cols: readonly Column[]): Column[] {
  return cols.filter((c) => c.kind === "number");
}

const STACK_ALIAS = new Map<string, string>([
  ["true", "stacked"],
  ["yes", "stacked"],
  ["oui", "stacked"],
  ["stack", "stacked"],
  ["empile", "stacked"],
  ["false", "none"],
  ["non", "none"],
  ["no", "none"],
  ["100", "percent"],
  ["pourcent", "percent"],
  ["pourcentage", "percent"],
  ["normalized", "percent"],
  ["normalise", "percent"],
]);

const SORT_ALIAS = new Map<string, string>([
  ["ascending", "asc"],
  ["croissant", "asc"],
  ["descending", "desc"],
  ["decroissant", "desc"],
  ["false", "none"],
  ["true", "desc"],
]);

/** `args`: the options the tool of one chart type accepts, and that `type`. */
export function buildSpec(args: Dict): Spec {
  const notes = new Notes();
  const rows = toRecords(args["data"], notes);
  if (rows.length === 0)
    throw new SpecError("data is empty or unreadable", "data = a list of rows, one per category or point.", [
      { month: "Jan", sales: 120 },
      { month: "Feb", sales: 135 },
    ]);
  let lignes = rows;
  if (lignes.length > MAX_ROWS) {
    notes.warn(`${lignes.length} rows: only the first ${MAX_ROWS} are kept`);
    lignes = lignes.slice(0, MAX_ROWS);
  }

  if (!lignes.some((r) => [...r.values()].some((v) => v !== null && v !== "")))
    throw new SpecError(
      "data has no values (empty rows)",
      "each row is an object with the SAME keys, all filled",
      [
        { name: "Throughput", value: 120, unit: "MB/s" },
        { name: "Latency", value: 8, unit: "ms" },
      ],
    );

  const tree = lignes.some((r) => [...r.keys()].some((k) => fold(k) === "children")) ? lignes : null;
  const cles0 = [...(lignes[0]?.keys() ?? [])].sort().join("\u0000");
  if (tree === null && lignes.some((r) => [...r.keys()].sort().join("\u0000") !== cles0))
    notes.warn(
      `rows do not all have the same keys (first row: ${[...(lignes[0]?.keys() ?? [])].join(", ")}): columns merged, missing cells left empty`,
    );
  const cols = profile(tree === null ? lignes : flattenTree(lignes));

  const opts: OptionsSpec = {
    title: optionText(args["title"]),
    unit: optionText(args["unit"]),
    stack: "none",
    horizontal: args["horizontal"] === true,
    sort: "none",
    top: 0,
    showValues: args["show_values"] === true,
    highlight: null,
    lines: [],
    trend: args["trend"] === true,
  };
  const st = args["stack"];
  if (st !== undefined && st !== null) {
    let fs = typeof st === "boolean" ? (st ? "stacked" : "none") : fold(st);
    fs = STACK_ALIAS.get(fs) ?? fs;
    if (STACKS.has(fs)) opts.stack = fs;
    else notes.warn(`unknown stack '${cellText(st)}' (none | stacked | percent): ignored`);
  }
  if (args["sort"] !== undefined) {
    let fs = fold(args["sort"]);
    fs = SORT_ALIAS.get(fs) ?? fs;
    if (SORTS.has(fs)) opts.sort = fs;
    else notes.warn(`unknown sort '${cellText(args["sort"])}' (none | asc | desc): ignored`);
  }
  const top = num(args["top"]);
  if (top !== null && top > 0) opts.top = Math.trunc(top);
  const h = args["highlight"] ?? null;
  if (!(h === null || h === "" || (Array.isArray(h) && h.length === 0))) {
    opts.highlight = Array.isArray(h) ? h.map((x: unknown) => cellText(x)) : [cellText(h)];
  }
  const lines = args["lines"] ?? null;
  if (lines !== null && lines !== "") opts.lines = normLines(lines, notes);

  const spec = new Spec(String(args["type"]), lignes, cols, notes, opts, tree);

  const xs = args["x"];
  if (Array.isArray(xs)) {
    spec.levels = xs
      .map((v: unknown) => matchColumn(v, cols, notes, "x"))
      .filter((c): c is Column => c !== null);
    spec.x = spec.levels[0] ?? null;
  } else spec.x = matchColumn(xs, cols, notes, "x");
  let ys = args["y"] ?? null;
  if (!(ys === null || ys === "" || (Array.isArray(ys) && ys.length === 0))) {
    ys = Array.isArray(ys) ? ys : [ys];
    spec.ys = (ys as unknown[])
      .map((v) => matchColumn(v, cols, notes, "y"))
      .filter((c): c is Column => c !== null);
  }
  spec.group = matchColumn(args["group"], cols, notes, "group");
  if (spec.group !== null && spec.group.kind === "number") {
    notes.fix(`group '${spec.group.name}' is a numeric column: ignored (one series per numeric column)`);
    spec.group = null;
  }
  spec.size = matchColumn(args["size"], cols, notes, "size");

  if (!opts.unit) {
    const units = new Set<string>();
    for (const c of spec.ys.length > 0 ? spec.ys : measures(cols)) if (c.unit) units.add(c.unit);
    if (units.size === 1) opts.unit = [...units][0] ?? "";
  }
  const nCoerced = cols.filter((c) => c.kind === "number").reduce((acc, c) => acc + c.nCoerced, 0);
  if (nCoerced > 0) {
    const ex = cols.find((c) => c.kind === "number" && c.example !== null)?.example ?? null;
    const exs = ex === null ? "" : ` ('${ex[0]}' -> ${formatG(ex[1])})`;
    notes.fix(`${nCoerced} value(s) written as text read as numbers${exs}`);
  }
  return spec;
}

/** `f"{x:g}"`. */
function formatG(x: number): string {
  return generalText(x, 6);
}

function normLines(lines: unknown, notes: Notes): LigneRepere[] {
  const out: LigneRepere[] = [];
  const items = Array.isArray(lines) ? lines : [lines];
  for (const it of items as unknown[]) {
    if (num(it) !== null) {
      out.push({ value: num(it) ?? 0, label: "" });
    } else if (estDict(it)) {
      let v: number | null = null;
      for (const [k, val] of paires(it))
        if (["value", "y", "valeur", "y_min", "ymin", "at", "seuil"].includes(fold(k))) v = num(val);
      const lab = paires(it).find(([k]) => ["label", "name", "libelle", "text", "nom"].includes(fold(k)));
      if (v !== null) out.push({ value: v, label: lab === undefined ? "" : cellText(lab[1]) });
      else notes.warn("reference line without a value: ignored");
    }
  }
  return out;
}

/** Aplatit une hiérarchie déjà imbriquée (`children`) en lignes. */
function flattenTree(nodes: readonly unknown[]): Ligne[] {
  const out: Ligne[] = [];
  for (const n of nodes) {
    if (!estDictOuLigne(n)) continue;
    const entrees = paires(n);
    out.push(new Map(entrees.filter(([k]) => fold(k) !== "children")));
    const kids = entrees.find(([k]) => fold(k) === "children")?.[1];
    if (Array.isArray(kids)) for (const ligne of flattenTree(kids)) out.push(ligne);
  }
  return out;
}
