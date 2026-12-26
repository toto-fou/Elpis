// SPDX-License-Identifier: MIT
/** packages/office/src/slides/design/layouts.ts — the layouts of a deck, ours or those of a company template: which one suits a slide, and the places it offers with their position and size of text. */
import { EMU } from "../../design/paint";
import type { OfficePackage } from "../../ooxml/package";
import { child, childElements, descendants, path } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { inset, outset } from "../../design/box";
import type { Box, Insets } from "../../design/box";

/** Margins of a text that says nothing of its own. */
export const INSETS: Insets = [7.2, 3.6, 7.2, 3.6];

/** A place for a title, a text or an object. */
export interface Place {
  /** "" for a place that takes any content. */
  type: string;
  idx: string | undefined;
  box: Box;
  /** Size of the first level of text. */
  size: number;
  /** Size of the text at each level, and where it starts after its bullet. */
  levels: readonly { size: number; indent: number }[];
  /** The design writes it in capitals. */
  caps: boolean;
  insets: Insets;
  /** The layout has no such place: a slide that fills it says where it is and how it looks. */
  isMissing?: boolean;
}

export interface Layout {
  part: string;
  type: string;
  name: string;
  places: readonly Place[];
}

/** What a slide needs of its layout. */
export type LayoutKind =
  "cover" | "section" | "content" | "two" | "comparison" | "plain" | "blank" | "quote" | "closing";
const KINDS: Readonly<Record<LayoutKind, { types: readonly string[]; name: RegExp }>> = {
  cover: { types: ["title"], name: /title slide|cover|couverture|page de (?:garde|titre)|^titre$/iu },
  section: { types: ["secHead"], name: /section|chapit|chapter|intercalaire|divider/iu },
  content: { types: ["obj", "tx"], name: /title (?:and|&) (?:content|text)|titre et (?:contenu|texte)/iu },
  two: { types: ["twoObj", "twoColTx"], name: /two (?:content|col)|deux (?:contenus|col)|2 col/iu },
  comparison: { types: ["twoTxTwoObj"], name: /compar/iu },
  plain: { types: ["titleOnly"], name: /title only|titre (?:seul|uniquement)/iu },
  blank: { types: ["blank"], name: /^(?:blank|vide|vierge)/iu },
  quote: { types: [], name: /quote|citation/iu },
  closing: { types: [], name: /closing|thank|merci|remerciement|\bend\b|^fin$/iu },
};

export const isTitle = (type: string | undefined): boolean => type === "title" || type === "ctrTitle";
export const isFooter = (type: string): boolean => ["dt", "ftr", "sldNum", "hdr"].includes(type);

/** Position of a shape, in points; undefined when it is inherited. */
export function boxOf(shape: XmlElement | undefined): Box | undefined {
  const look = child(shape, "p:spPr") ?? child(shape, "p:grpSpPr");
  const frame = child(look, "a:xfrm") ?? child(shape, "p:xfrm");
  const [off, ext] = [child(frame, "a:off")?.attributes, child(frame, "a:ext")?.attributes];
  if (!off || !ext) return undefined;
  const points = (value: string | undefined): number => Number(value ?? 0) / EMU;
  return { x: points(off["x"]), y: points(off["y"]), width: points(ext["cx"]), height: points(ext["cy"]) };
}

/** What a shape says of the place it fills; undefined for a shape of its own. */
export const placeholderOf = (shape: XmlElement): XmlElement["attributes"] | undefined =>
  path(childElements(shape)[0], "p:nvPr", "p:ph")?.attributes;
const shapesOf = (root: XmlElement): XmlElement[] =>
  childElements(path(root, "p:cSld", "p:spTree"), "p:sp").filter((s) => placeholderOf(s) !== undefined);

/** The first answer of those asked in turn: a shape, then what it takes its look from. */
export function firstOf<From, Found>(
  all: readonly From[],
  ask: (one: From) => Found | undefined,
): Found | undefined {
  for (const one of all) {
    const found = ask(one);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The places of a layout; what it does not say comes from its master. */
function placesOf(layout: XmlElement, master: XmlElement): Place[] {
  const parents = new Map(shapesOf(master).map((s) => [placeholderOf(s)?.["type"] ?? "obj", s]));
  return shapesOf(layout).flatMap((shape) => {
    const { type = "", idx } = placeholderOf(shape) ?? {};
    const parent = parents.get(isTitle(type) ? "title" : isFooter(type) ? type : "body");
    const box = boxOf(shape) ?? boxOf(parent);
    if (box === undefined) return [];
    const bodies = [child(shape, "p:txBody"), child(parent, "p:txBody")];
    const styles = [
      ...bodies.map((body) => child(body, "a:lstStyle")),
      path(master, "p:txStyles", isTitle(type) ? "p:titleStyle" : "p:bodyStyle"),
    ];
    const levels = [1, 2, 3, 4, 5].map((n) => {
      const looks = styles.map((style) => child(style, `a:lvl${n}pPr`));
      const size = firstOf(looks, (look) => child(look, "a:defRPr")?.attributes["sz"]);
      const indent = firstOf(looks, (look) => look?.attributes["marL"]);
      return { size: Number(size ?? 1800) / 100, indent: Number(indent ?? 0) / EMU };
    });
    const caps = firstOf(styles, (style) => path(style, "a:lvl1pPr", "a:defRPr")?.attributes["cap"]);
    const margin = (name: string, usual: number): number => {
      const given = firstOf(bodies, (body) => child(body, "a:bodyPr")?.attributes[name]);
      return given === undefined ? usual : Number(given) / EMU;
    };
    const [left, top, right, bottom] = INSETS;
    return [
      {
        type,
        idx,
        box,
        size: levels[0]?.size ?? 18,
        levels,
        caps: caps === "all",
        insets: [margin("lIns", left), margin("tIns", top), margin("rIns", right), margin("bIns", bottom)],
      },
    ];
  });
}

/** The room of a place, inside its margins. */
export const roomOf = ({ box, insets }: Place): Box => inset(box, insets);

/** The layouts of a deck, in the order PowerPoint shows them. */
export function readLayouts(file: OfficePackage, main: string): Layout[] {
  return [...descendants(file.xml(main), "p:sldMasterId")].flatMap((entry) => {
    const master = file.related(main, entry.attributes["r:id"]);
    if (master === undefined) return [];
    const root = file.xml(master);
    return [...descendants(root, "p:sldLayoutId")].flatMap((link) => {
      const part = file.related(master, link.attributes["r:id"]);
      if (part === undefined) return [];
      const layout = file.xml(part);
      return [
        {
          part,
          type: layout.attributes["type"] ?? "",
          name: child(layout, "p:cSld")?.attributes["name"] ?? "",
          places: placesOf(layout, root),
        },
      ];
    });
  });
}

export const titlePlace = (layout: Layout): Place | undefined => layout.places.find((p) => isTitle(p.type));

/** A place a layout does not have, for a text that must not be lost; the box is that of the text. */
export const missingPlace = (type: "title" | "subTitle", text: Box, size: number): Place => ({
  type,
  idx: undefined,
  box: outset(text, INSETS),
  size,
  levels: [],
  caps: false,
  insets: INSETS,
  isMissing: true,
});

const areaOf = ({ box }: Place): number => box.width * box.height;
/** The places a text can fill, in reading order. */
export const textPlaces = (layout: Layout): Place[] =>
  layout.places
    .filter((p) => ["", "obj", "body", "subTitle"].includes(p.type) && p.box.width >= 60)
    .sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
/** The largest of these places, in reading order: a subtitle or a source line is not where the content goes. */
export function mainPlaces(layout: Layout, count: number): Place[] {
  const places = textPlaces(layout);
  const largest = places.toSorted((a, b) => areaOf(b) - areaOf(a)).slice(0, count);
  return places.filter((p) => largest.includes(p));
}

/** What the places of a layout say it is for, when neither its type nor its name does. */
function isShapedFor(layout: Layout, kind: LayoutKind): boolean {
  const places = textPlaces(layout).filter((p) => p.box.height >= 60);
  if (titlePlace(layout) === undefined)
    return kind === "blank" && layout.places.every((p) => isFooter(p.type));
  if (kind === "plain") return layout.places.every((p) => isTitle(p.type) || isFooter(p.type));
  if (kind === "content") return places.length === 1 && (places[0]?.box.height ?? 0) >= 150;
  const [left, right] = places;
  if (kind !== "two" || !left || !right || places.length > 2) return false;
  return Math.abs(left.box.y - right.box.y) < 10 && right.box.x >= left.box.x + left.box.width - 10;
}

/** The layout made for a kind of slide: by its type, by its name, else by its places. */
export function layoutFor(layouts: readonly Layout[], kind: LayoutKind): Layout | undefined {
  const { types, name } = KINDS[kind];
  return (
    firstOf(types, (type) => layouts.find((l) => l.type === type)) ??
    layouts.find((l) => name.test(l.name)) ??
    layouts.find((l) => isShapedFor(l, kind))
  );
}

/** The layout made for the first of these kinds a deck has one for, else its first one. */
export function pickLayout(layouts: readonly Layout[], kinds: readonly LayoutKind[]): Layout {
  const found = firstOf(kinds, (kind) => layoutFor(layouts, kind)) ?? layouts[0];
  if (found === undefined) throw new Error("the deck has no layout");
  return found;
}
