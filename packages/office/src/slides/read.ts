// SPDX-License-Identifier: MIT
/** packages/office/src/slides/read.ts — what a deck says: its slides with their texts, tables and charts, or the places where some words are. */
import { OfficeError } from "../input/error";
import { plainText, wholeNumber } from "../input/fields";
import type { Fields } from "../input/fields";
import { searchPatterns } from "../text/replace";
import { Deck } from "./deck";
import type { SlideEntry } from "./deck";
import { readNotes } from "./content/notes";
import { describeShape, fieldsLeft, shapesOf } from "./content/shapes";

const FOUND_MOST = 50;
const NOTES_MOST = 200;

/** The texts of a shape, one by one: its cells, or its words and what a chart names. */
function textsOf({ rows, text, categories, series }: Fields): string[] {
  if (Array.isArray(rows)) return (rows as string[][]).flat();
  const names = ((series ?? []) as { name: string }[]).map(({ name }) => name);
  return [plainText(text), ...((categories ?? []) as string[]), ...names];
}

/** What stands around a match, short enough for a list. */
const around = (text: string, at: number): string =>
  text.slice(Math.max(0, Math.min(at - 60, text.length - 160)), Math.max(160, at + 100));

/** A shape in one line, for the overview of a deck: "4 chart bar: 2025, 2026". */
function lineOf({ shape, kind, type, text, rows, rows_total: total, series }: Fields): string {
  const table = rows as string[][] | undefined;
  const size = table ? ` ${String(total ?? table.length)}x${table[0]?.length ?? 0}` : "";
  const said = table?.[0]?.join(" | ") ?? (Array.isArray(series) ? series.join(", ") : plainText(text));
  return `${String(shape)} ${String(kind)}${size}${type ? ` ${String(type)}` : ""}${said ? `: ${said}` : ""}`;
}

/** A slide as a model reads it: its title, then what each shape shows. */
function describeSlide(deck: Deck, entry: SlideEntry, number: number, brief: boolean): Fields {
  const { file } = deck;
  const root = file.xml(entry.part);
  const shapes = shapesOf(root).flatMap((shape) => {
    const shown = describeShape(file, entry.part, shape, brief);
    return shown ? [{ shape: shape.number, ...shown }] : [];
  });
  const notes = readNotes(deck, entry.part);
  return {
    slide: number,
    layout: deck.layoutOf(entry)?.name ?? "",
    title: deck.titleOf(entry),
    ...(root.attributes["show"] === "0" ? { hidden: true } : {}),
    shapes: brief ? shapes.filter((s) => "kind" in s && s.kind !== "title").map(lineOf) : shapes,
    ...(notes ? { notes: brief ? notes.slice(0, NOTES_MOST) : notes } : {}),
  };
}

/** A deck in a few lines, once it is made or changed: the title of each slide, and its fields to fill. */
export function summaryOf(deck: Deck): Fields {
  const titles = deck.slides.map((slide, i) => [i + 1, deck.titleOf(slide).slice(0, 100)] as const);
  const left = fieldsLeft(deck);
  return {
    slides: titles.length,
    outline: Object.fromEntries(titles),
    ...(left.length > 0 ? { still_to_fill: left } : {}),
  };
}

/** Reads a deck: all its slides, one of them in full, or the places that hold `find`. */
export function readDeck(bytes: Uint8Array, request: Fields): Fields {
  const deck = Deck.open(bytes);
  const { slides } = deck;
  const one = wholeNumber(request["slide"]);
  if (one !== null && !slides[one - 1])
    throw new OfficeError(`slide ${one} does not exist`, {
      code: "bad_index",
      fix: `the deck has slides 1 to ${slides.length}`,
    });
  const all = slides.map((entry, i) => ({ entry, number: i + 1 }));
  const chosen = one === null ? all : all.filter(({ number }) => number === one);
  const find = plainText(request["find"]);
  const isBrief = one === null && !find;
  const described = chosen.map(({ entry, number }) => describeSlide(deck, entry, number, isBrief));
  if (find) {
    const [, pattern] = searchPatterns(find);
    const matches = described.flatMap((slide) => {
      const places: Fields[] = [
        ...(slide["shapes"] as Fields[]).map((shape) =>
          shape["kind"] === "title" ? { ...shape, text: slide["title"] } : shape,
        ),
        ...(slide["notes"] ? [{ shape: "notes", text: slide["notes"] }] : []),
      ];
      return places.flatMap((shape) =>
        textsOf(shape)
          .map((text) => ({ text, at: text.search(pattern) }))
          .filter(({ at }) => at >= 0)
          .map(({ text, at }) => ({ slide: slide["slide"], shape: shape["shape"], text: around(text, at) })),
      );
    });
    const note = matches.length === 0 ? { note: `'${find}' is nowhere in the deck` } : {};
    return {
      slides_total: slides.length,
      found: matches.length,
      matches: matches.slice(0, FOUND_MOST),
      ...note,
    };
  }
  const fields = fieldsLeft(deck);
  const [width, height] = deck.size.map((points) => ((points / 72) * 2.54).toFixed(1));
  return {
    slides_total: slides.length,
    size: `${width} x ${height} cm`,
    slides: described,
    ...(isBrief ? { next: "slide = a number, to read it in full" } : {}),
    ...(fields.length > 0 ? { placeholders: fields } : {}),
  };
}
