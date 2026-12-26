// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/design/styles.ts — the cell formats of a workbook: a look asked for becomes the number of a stored format, reused when it exists. */
import type { Hex } from "../../design/color";
import type { Theme } from "../../design/theme";
import { child, childElements, ensure, put, SHEET_NAMESPACE, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { FONT_ORDER, STYLES_ORDER } from "../order";
import { BUILT_IN_CODES } from "../formulas/number-code";

/** What to change of a format; what is absent stays as it is. */
export interface CellLook {
  code?: string;
  bold?: boolean;
  italic?: boolean;
  size?: number;
  color?: Hex;
  fill?: Hex | null;
  /** Colour of a thin line, or null for none. */
  top?: Hex | null;
  bottom?: Hex | null;
  left?: Hex | null;
  right?: Hex | null;
  align?: "left" | "center" | "right";
  middle?: boolean;
  wrap?: boolean;
  indent?: number;
  /** Same font under another record: LibreOffice drops the indent of a number whose neighbour differs by its code only. */
  twin?: boolean;
}

const SIDES = ["left", "right", "top", "bottom"] as const;
const FIRST_FREE_CODE = 164;

const rgb = (color: Hex): string => `FF${color}`;
const clone = (element: XmlElement): XmlElement => structuredClone(element);

/** The stylesheet of a new workbook. */
export function blankStyles(theme: Theme): XmlElement {
  return x("styleSheet", { xmlns: SHEET_NAMESPACE }, [
    x(
      "fonts",
      { count: 1 },
      x(
        "font",
        null,
        x("sz", { val: 11 }),
        x("color", { theme: 1 }),
        x("name", { val: theme.bodyFont }),
        x("family", { val: 2 }),
        x("scheme", { val: "minor" }),
      ),
    ),
    x(
      "fills",
      { count: 2 },
      x("fill", null, x("patternFill", { patternType: "none" })),
      x("fill", null, x("patternFill", { patternType: "gray125" })),
    ),
    x(
      "borders",
      { count: 1 },
      x("border", null, x("left"), x("right"), x("top"), x("bottom"), x("diagonal")),
    ),
    x("cellStyleXfs", { count: 1 }, x("xf", { numFmtId: 0, fontId: 0, fillId: 0, borderId: 0 })),
    x("cellXfs", { count: 1 }, x("xf", { numFmtId: 0, fontId: 0, fillId: 0, borderId: 0, xfId: 0 })),
    x("cellStyles", { count: 1 }, x("cellStyle", { name: "Normal", xfId: 0, builtinId: 0 })),
    x("dxfs", { count: 0 }),
    x("tableStyles", {
      count: 0,
      defaultTableStyle: "TableStyleMedium2",
      defaultPivotStyle: "PivotStyleLight16",
    }),
  ]);
}

export class Styles {
  private readonly root: XmlElement;
  private readonly known = new Map<string, number>();
  /** Where each element of a list is, by its text. */
  private readonly places = new Map<string, Map<string, number>>();
  private readonly looks = new WeakMap<CellLook, number>();
  private readonly codes = new Map<number, string>();
  /** The code of each cell format, once it was asked. */
  private readonly codesOf: string[] = [];

  constructor(root: XmlElement) {
    this.root = root;
    for (const format of childElements(child(root, "numFmts"), "numFmt"))
      this.codes.set(Number(format.attributes["numFmtId"]), format.attributes["formatCode"] ?? "");
  }

  private list(name: string): XmlElement {
    return ensure(this.root, name, STYLES_ORDER);
  }

  /** Place of an element in a list of the stylesheet, added when it is not there. */
  private place(list: string, element: XmlElement): number {
    const parent = this.list(list);
    let places = this.places.get(list);
    if (places === undefined) {
      places = new Map();
      for (const [i, e] of childElements(parent).entries()) {
        const written = JSON.stringify(e);
        if (!places.has(written)) places.set(written, i);
      }
      this.places.set(list, places);
    }
    const text = JSON.stringify(element);
    const known = places.get(text);
    if (known !== undefined) return known;
    const at = childElements(parent).length;
    parent.children.push(element);
    parent.attributes["count"] = String(at + 1);
    places.set(text, at);
    return at;
  }

  private codeNumber(code: string): number {
    if (code === "" || code === "General") return 0;
    const builtIn = Object.entries(BUILT_IN_CODES).find(([, c]) => c === code);
    if (builtIn) return Number(builtIn[0]);
    for (const [id, known] of this.codes) if (known === code) return id;
    const id = Math.max(FIRST_FREE_CODE - 1, ...this.codes.keys()) + 1;
    this.codes.set(id, code);
    const list = this.list("numFmts");
    list.children.push(x("numFmt", { numFmtId: id, formatCode: code }));
    list.attributes["count"] = String(childElements(list).length);
    return id;
  }

  private font(base: XmlElement, look: CellLook): XmlElement {
    const font = clone(base);
    const flag = (name: string, on: boolean | undefined): void => {
      if (on === undefined) return;
      font.children = font.children.filter((n) => typeof n === "string" || n.name !== name);
      if (on) put(font, x(name), FONT_ORDER);
    };
    flag("b", look.bold);
    flag("i", look.italic);
    if (look.size !== undefined) put(font, x("sz", { val: look.size }), FONT_ORDER);
    if (look.color !== undefined) put(font, x("color", { rgb: rgb(look.color) }), FONT_ORDER);
    if (look.twin) font.children = font.children.filter((n) => typeof n === "string" || n.name !== "family");
    return font;
  }

  private border(base: XmlElement, look: CellLook): XmlElement {
    const border = clone(base);
    for (const side of SIDES) {
      const color = look[side];
      if (color === undefined) continue;
      put(border, color === null ? x(side) : x(side, { style: "thin" }, x("color", { rgb: rgb(color) })), [
        ...SIDES,
        "diagonal",
      ]);
    }
    return border;
  }

  /** Number of the format `base` changed by `look`. */
  index(look: CellLook, base = 0): number {
    if (base !== 0) return this.stored(look, base);
    const at = this.looks.get(look) ?? this.stored(look, 0);
    this.looks.set(look, at);
    return at;
  }

  private stored(look: CellLook, base: number): number {
    const key = `${base}|${JSON.stringify(look)}`;
    const known = this.known.get(key);
    if (known !== undefined) return known;
    const xf = clone(
      childElements(this.list("cellXfs"))[base] ??
        x("xf", { numFmtId: 0, fontId: 0, fillId: 0, borderId: 0, xfId: 0 }),
    );
    const from = (list: string, attribute: string): XmlElement =>
      childElements(this.list(list))[Number(xf.attributes[attribute] ?? 0)] ?? x("font");
    const set = (attribute: string, value: number, applied: string): void => {
      xf.attributes[attribute] = String(value);
      xf.attributes[applied] = "1";
    };
    if (look.code !== undefined) set("numFmtId", this.codeNumber(look.code), "applyNumberFormat");
    if ([look.bold, look.italic, look.size, look.color, look.twin].some((v) => v !== undefined))
      set("fontId", this.place("fonts", this.font(from("fonts", "fontId"), look)), "applyFont");
    if (look.fill !== undefined) {
      const fill =
        look.fill === null
          ? x("patternFill", { patternType: "none" })
          : x(
              "patternFill",
              { patternType: "solid" },
              x("fgColor", { rgb: rgb(look.fill) }),
              x("bgColor", { indexed: 64 }),
            );
      set("fillId", this.place("fills", x("fill", null, fill)), "applyFill");
    }
    if (SIDES.some((side) => look[side] !== undefined))
      set("borderId", this.place("borders", this.border(from("borders", "borderId"), look)), "applyBorder");
    if ([look.align, look.middle, look.wrap, look.indent].some((v) => v !== undefined)) {
      const alignment = child(xf, "alignment") ?? x("alignment");
      if (look.align !== undefined) alignment.attributes["horizontal"] = look.align;
      if (look.middle !== undefined) alignment.attributes["vertical"] = look.middle ? "center" : "bottom";
      if (look.wrap !== undefined) alignment.attributes["wrapText"] = look.wrap ? "1" : "0";
      if (look.indent !== undefined) alignment.attributes["indent"] = String(look.indent);
      put(xf, alignment, ["alignment", "protection", "extLst"]);
      xf.attributes["applyAlignment"] = "1";
    }
    const at = this.place("cellXfs", xf);
    this.known.set(key, at);
    return at;
  }

  /** Number of a conditional format: only what it changes is stored. */
  conditional(look: Pick<CellLook, "bold" | "color" | "fill">): number {
    return this.place(
      "dxfs",
      x("dxf", null, [
        look.bold || look.color
          ? x(
              "font",
              null,
              look.bold ? x("b") : null,
              look.color ? x("color", { rgb: rgb(look.color) }) : null,
            )
          : null,
        look.fill ? x("fill", null, x("patternFill", null, x("bgColor", { rgb: rgb(look.fill) }))) : null,
      ]),
    );
  }

  /** The codes the file adds to those built in. */
  get ownCodes(): Iterable<string> {
    return this.codes.values();
  }

  /** Format code of a cell format. */
  codeOf(index: number): string {
    return (this.codesOf[index] ??= this.codeAt(index));
  }

  private codeAt(index: number): string {
    const id = Number(childElements(this.list("cellXfs"))[index]?.attributes["numFmtId"] ?? 0);
    return this.codes.get(id) ?? BUILT_IN_CODES[id] ?? "General";
  }

  /** The letters of a cell format, as they are measured. */
  faceOf(index: number): { size: number; bold: boolean } {
    const at = Number(childElements(this.list("cellXfs"))[index]?.attributes["fontId"] ?? 0);
    const font = childElements(this.list("fonts"))[at];
    const bold = child(font, "b");
    return {
      size: Number(child(font, "sz")?.attributes["val"] ?? 11),
      bold: bold !== undefined && bold.attributes["val"] !== "0",
    };
  }
}
