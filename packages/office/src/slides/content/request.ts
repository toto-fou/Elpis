// SPDX-License-Identifier: MIT
/** packages/office/src/slides/content/request.ts — the slides a model asks for, read tolerantly: the layout named or understood from the fields, every content in one of a few forms. */
import { readFigure } from "../../charts/chart";
import { isChartData, readChartData } from "../../charts/data";
import { chartOption } from "../../input/context";
import type { Context } from "../../input/context";
import { OfficeError } from "../../input/error";
import { choose, fold, isEmpty, isFields, Notes, plainText, rename, unwrapJson } from "../../input/fields";
import { readGrid } from "../../text/grid";
import { inlineRuns } from "../../text/inline";
import type { Language } from "../../text/language";
import type { Content, SlideRequest } from "./forms";
import { readStep, readTile } from "./items";
import { outlineSlides } from "./markdown";
import { LAYOUT_KEYS, LAYOUTS, SIDE_FIELDS, SLIDE_FIELDS, TILE_FIELDS } from "./names";
import type { SlideField, SlideFields, SlideKind } from "./names";
import { NEEDS, SLIDE_EXAMPLES } from "./needs";
import { readPoints } from "./points";

/** What reading slides needs from outside. */
interface RequestContext {
  language: Language;
  notes: Notes;
  chart: Context["chart"];
}

const REFERENCE = /^\s*[`*_]*!?([0-9a-f]{12})[`*_]*\s*$/u;
/** The chart a value refers to: "!a1b2c3d4e5f6"; its id alone where only a chart may stand. */
const referenceIn = (value: unknown, bare = false): string | null =>
  typeof value === "string" && (bare || value.includes("!")) ? (REFERENCE.exec(value)?.[1] ?? null) : null;

const invalid = (where: string, why: string, fix: string, example: unknown): OfficeError =>
  new OfficeError(`${where}: ${why}`, { code: "invalid_slide", fix, example });

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value]);

/** The content a chart reference stands for. */
export function readFigureRef(id: string, { chart, language, notes }: RequestContext): Content {
  const figure = readFigure(chartOption(id, chart), language, notes);
  switch (figure.form) {
    case "chart":
    case "tiles":
      return figure;
    case "table":
      return {
        form: "table",
        grid: readGrid({ header: figure.columns, rows: figure.rows }, language, `chart !${id}`, notes),
        caption: figure.title,
      };
    case "picture":
      return { form: "drawing", title: figure.title, unit: figure.unit, option: figure.option };
  }
}

/** Contents without a heading, those there are. */
const plain = (...contents: (Content | null)[]): SlideRequest["contents"] =>
  contents.flatMap((content) => (content ? [{ heading: "", content }] : []));

/** Figures a slide can show. */
const TILES_MOST = 8;

/** Reads the fields of one slide. */
class SlideReader {
  private readonly fields: SlideFields;
  private readonly context: RequestContext;
  private readonly where: string;
  private readonly used = new Set<SlideField>();

  constructor(fields: SlideFields, where: string, context: RequestContext) {
    this.fields = fields;
    this.where = where;
    this.context = context;
  }

  /** Whether one of these fields is filled and not used yet. */
  has(...names: SlideField[]): boolean {
    return names.some((name) => !isEmpty(this.fields[name]) && !this.used.has(name));
  }

  /** The first of these fields that is filled. */
  take(...names: SlideField[]): unknown {
    const name = names.find((n) => this.has(n));
    if (name === undefined) return undefined;
    this.used.add(name);
    return unwrapJson(this.fields[name]);
  }

  text(...names: SlideField[]): string {
    return plainText(this.take(...names)).trim();
  }

  /** The fields nothing used. */
  ignored(): SlideField[] {
    return (Object.keys(this.fields) as SlideField[]).filter((name) => this.has(name));
  }

  private points(value: unknown): Content | null {
    const points = readPoints(value, this.context.notes);
    return points.length > 0 ? { form: "points", points } : null;
  }

  private prose(value: unknown): Content | null {
    const text = plainText(value).trim();
    if (!text) return null;
    if (/^\s*(?:[-*•]|1[.)])\s/mu.test(text)) return this.points(text);
    return { form: "prose", paragraphs: text.split(/\n+/u).map((line) => inlineRuns(line.trim())) };
  }

  /** A chart given by its values, or by the lines of a text and what is said above them. */
  private chart(value: unknown): Content {
    const { language, notes } = this.context;
    const beside = isFields(value) && typeof value["text"] === "string" ? value : {};
    return readChartData(beside["text"] ?? value, language, notes, `${this.where}.chart`, beside);
  }

  private table(value: unknown): Content {
    const id = referenceIn(value, true);
    if (id !== null) return readFigureRef(id, this.context);
    const { language, notes } = this.context;
    return { form: "table", grid: readGrid(value, language, `${this.where}.table`, notes), caption: "" };
  }

  private tiles(value: unknown): Content {
    const items = listOf(value);
    if (items.length > TILES_MOST)
      this.context.notes.warn(
        `${this.where}: only the first ${TILES_MOST} of ${items.length} items are shown`,
      );
    return { form: "tiles", tiles: items.slice(0, TILES_MOST).map((item) => readTile(item, this.context)) };
  }

  private steps(form: "timeline" | "process", value: unknown): Content {
    const items = typeof value === "string" ? value.split("\n").filter((l) => l.trim()) : listOf(value);
    return { form, steps: items.map((item) => readStep(item, this.context.notes)) };
  }

  /** One side of a slide: points, a text, a chart, a table, or {title, items}. */
  private side(name: "left" | "right"): SlideRequest["contents"][number] | null {
    const value = this.take(name);
    const heading = this.text(`${name}_title`);
    if (value === undefined) return null;
    const { notes } = this.context;
    const where = `${this.where}.${name}`;
    const whole = this.anything(value);
    if (whole) return { heading, content: whole };
    if (!isFields(value)) {
      const said = this.prose(value);
      return said && { heading, content: said };
    }
    const { title, ...rest } = rename(value, { ...SLIDE_FIELDS, ...SIDE_FIELDS }, notes, `${where}: `);
    const inner = new SlideReader(rest, where, this.context);
    const content = inner.main() ?? { form: "points", points: [] };
    for (const field of inner.ignored())
      notes.warn(`${where}: '${field}' is ignored: a side shows one content`);
    return { heading: heading || plainText(title), content };
  }

  /** A value that says by itself what it is. */
  private anything(value: unknown): Content | null {
    const id = referenceIn(value);
    if (id !== null) return readFigureRef(id, this.context);
    if (typeof value === "string")
      return value.includes("|") && value.includes("\n") ? this.table(value) : this.prose(value);
    if (isFields(value) && isChartData(value) && !("chart" in value)) return this.chart(value);
    return Array.isArray(value) ? (this.isTiles(value) ? this.tiles(value) : this.points(value)) : null;
  }

  private isTiles(value: unknown): boolean {
    const names: readonly string[] = [...TILE_FIELDS.value, "value"];
    return (
      Array.isArray(value) &&
      value.length > 0 &&
      value.every((item) => isFields(item) && Object.keys(item).some((k) => names.includes(fold(k))))
    );
  }

  /** The content its fields give, whatever the layout: the most telling first. */
  private main(): Content | null {
    if (this.has("chart")) {
      const value = this.take("chart");
      const id = referenceIn(value, true);
      return id === null ? this.chart(value) : readFigureRef(id, this.context);
    }
    if (this.has("table")) return this.table(this.take("table"));
    if (this.has("items") && this.isTiles(this.fields.items)) return this.tiles(this.take("items"));
    if (this.has("milestones")) return this.steps("timeline", this.take("milestones"));
    if (this.has("steps")) return this.steps("process", this.take("steps"));
    if (this.has("image"))
      return { form: "picture", path: this.text("image"), caption: this.text("caption") };
    return this.words();
  }

  /** Points, or a text. */
  private words(): Content | null {
    if (this.has("bullets", "items")) return this.points(this.take("bullets", "items"));
    return this.has("text") ? this.prose(this.take("text")) : null;
  }

  /** The contents of a slide of this kind, its own first. */
  contents(kind: SlideKind): SlideRequest["contents"] {
    switch (kind) {
      case "title":
      case "section":
      case "closing":
      case "quote":
        return [];
      case "agenda": {
        const points = readPoints(this.take("items", "bullets", "text"), this.context.notes);
        return plain(points.length > 0 ? { form: "points", points, numbered: 1 } : null);
      }
      case "two_content":
      case "comparison": {
        const sides = [this.side("left"), this.side("right")].filter((side) => side !== null);
        if (sides.length === 1) this.context.notes.warn(`${this.where}: only one side is given`);
        return sides.length > 0 ? sides : plain(this.main());
      }
      case "timeline":
      case "process": {
        const steps = this.take("milestones", "steps", "items", "bullets");
        return plain(steps === undefined ? null : this.steps(kind, steps));
      }
      case "kpi": {
        const items = this.take("items", "bullets");
        return plain(items === undefined ? null : this.tiles(items), this.main());
      }
      case "bullets":
        return plain(this.words(), this.main());
      case "table": {
        const items = this.has("table", "chart") ? undefined : this.take("items");
        return plain(items === undefined ? null : this.table(items), this.main(), this.words());
      }
      default:
        return plain(this.main(), this.words());
    }
  }

  /** Who and when, or whom to write to, under the words of a cover or of a quote. */
  byline(kind: SlideKind): string[] {
    const isEnd = kind === "closing";
    if (kind === "quote")
      return [[this.text("author"), this.text("role")].filter(Boolean).join(", ")].filter(Boolean);
    if (kind !== "title" && !isEnd) return [];
    const contacts = isEnd ? listOf(this.take("contact")).map((one) => plainText(one).trim()) : [];
    return [...contacts, this.text("author"), this.text("date")].filter(Boolean);
  }

  /** The layout its fields call for. */
  guess(index: number): SlideKind {
    if (this.has("chart")) return "chart";
    if (this.isTiles(this.fields.items)) return "kpi";
    if (this.has("milestones")) return "timeline";
    if (this.has("steps")) return "process";
    if (this.has("table")) return "table";
    if (this.has("left") && this.has("right"))
      return isFields(this.fields.left) && isFields(this.fields.right) ? "comparison" : "two_content";
    if (this.has("image")) return "image";
    if (this.has("author") && !this.has("title")) return "quote";
    if (this.has("bullets", "text", "items")) return "bullets";
    return index === 0 ? "title" : "section";
  }
}

/** What a slide means by `header` or `columns`: its title, the headers of its table, or its two sides. */
function headed({ header: given, title, table, left }: SlideFields): SlideFields {
  const header = unwrapJson(given);
  if (isEmpty(header)) return {};
  if (!Array.isArray(header)) return isEmpty(title) ? { header: null, title: header } : {};
  if (Array.isArray(table)) return { header: null, table: { header, rows: table } };
  const [first, second]: unknown[] = header;
  return header.length === 2 && isEmpty(left) ? { header: null, left: first, right: second } : {};
}

/** The kind of a slide: the one it names, else the one its fields call for. */
function kindOf(named: unknown, reader: SlideReader, index: number, where: string, notes: Notes): SlideKind {
  const kind = named === undefined ? null : choose(named, LAYOUTS, notes, `${where}.layout`);
  if (kind !== null) return kind;
  const guessed = reader.guess(index);
  notes.fix(`${where}: layout '${guessed}' chosen from its fields`);
  return guessed;
}

function readSlide(given: unknown, index: number, context: RequestContext): SlideRequest {
  const { notes } = context;
  const where = `slides[${index}]`;
  const value = unwrapJson(given);
  if (typeof value === "string") notes.fix(`${where} given as text: read as a title`);
  const raw = typeof value === "string" ? { title: value } : value;
  if (!isFields(raw))
    throw invalid(where, "is not an object", 'each slide is {"layout": …, …}', SLIDE_EXAMPLES);
  const key = Object.keys(raw).find((k) => LAYOUT_KEYS.includes(fold(k)));
  const others = Object.fromEntries(Object.entries(raw).filter(([k]) => k !== key));
  const fields = rename(others, SLIDE_FIELDS, notes, `${where}.`);
  const reader = new SlideReader({ ...fields, ...headed(fields) }, where, context);
  const kind = kindOf(key === undefined ? undefined : raw[key], reader, index, where, notes);
  const isQuote = kind === "quote";
  const isCover = ["title", "section", "closing"].includes(kind);
  const slide: SlideRequest = {
    kind,
    title: isQuote ? reader.text("text", "title", "bullets") : reader.text("title"),
    subtitle: isQuote ? reader.text("title") : isCover ? reader.text("subtitle", "text") : "",
    takeaway: isQuote || isCover ? "" : reader.text("takeaway"),
    notes: reader.text("notes"),
    byline: reader.byline(kind),
    contents: reader.contents(kind),
    where,
  };
  const need = NEEDS[kind];
  if (need && (isQuote ? !slide.title : slide.contents.length === 0))
    throw invalid(`${where} (${kind})`, ...need);
  for (const name of reader.ignored())
    notes.warn(`${where}: '${name}' is not used by a '${kind}' slide: it is ignored`);
  return slide;
}

/** The slides of a list. */
function readSlides(given: unknown, context: RequestContext): SlideRequest[] {
  const value = unwrapJson(given);
  const list = isFields(value) ? [value] : value;
  if (!Array.isArray(list) || list.length === 0)
    throw new OfficeError("slides is empty", {
      code: "empty_content",
      fix: "slides = a list of slide objects, each with a layout",
      example: SLIDE_EXAMPLES,
    });
  return list.map((slide: unknown, i) => readSlide(slide, i, context));
}

/** The slides a request asks for, given one by one or as an outline. */
export function askedSlides(slides: unknown, markdown: unknown, context: RequestContext): SlideRequest[] {
  const outline = plainText(markdown);
  if (!isEmpty(slides) && outline) context.notes.warn("'markdown' is ignored: 'slides' is given");
  if (!isEmpty(slides) || !outline) return readSlides(slides, context);
  // How an outline was read is not news: only what could not be is.
  const notes = new Notes();
  const found = readSlides(outlineSlides(outline, context.notes), { ...context, notes });
  for (const warning of notes.warnings) context.notes.warn(warning);
  return found;
}
