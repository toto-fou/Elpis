// SPDX-License-Identifier: MIT
/** packages/office/src/slides/drawing/canvas.ts — the shapes of a slide, drawn one after the other: text, rectangles, lines, pictures, charts and tables in points. */
import { CHART_NAMESPACE } from "../../sheets/content/embedded-chart";
import { labelBox, outlineShape } from "../../charts/drawing";
import type { Mark } from "../../charts/drawing";
import { geometry, position } from "../../design/box";
import type { Box } from "../../design/box";
import type { Hex } from "../../design/color";
import { emu, NO_FILL, NO_LINE, paint, stroke } from "../../design/paint";
import { child, descendants, x } from "../../ooxml/xml";
import type { XmlChild, XmlElement } from "../../ooxml/xml";
import { textBody } from "./text";
import type { BodyLook, Paragraph, TextWriter } from "./text";

/** What a screen reader says of a shape: nothing when it is only there for the eye. */
interface Meaning {
  name: string;
  alt?: string;
  decorative?: boolean;
}

interface ShapeLook extends Meaning, BodyLook {
  geometry?: string;
  /** Turn around its middle, in degrees. */
  angle?: number;
  /** Value of the first handle of the geometry, in thousandths of the shorter side. */
  adjust?: number;
  fill?: Hex;
  line?: readonly [color: Hex, points: number];
  text?: readonly Paragraph[];
}

export interface PlaceholderLook extends BodyLook {
  type?: string;
  idx?: string;
  /** Where it goes when it is not where the layout puts it. */
  box?: Box;
  /** Look of its levels, when a layout defines it. */
  levels?: XmlElement;
  fill?: Hex;
}

const DECORATIVE = "{C183D7F6-B498-43B3-948B-1728B52AA6E4}";
const NUMBER_FIELD = "{7C2B1D1E-52A5-4E3B-9E0F-3A6B0D9C4F11}";
const PLACEHOLDER_NAMES: Readonly<Record<string, string>> = {
  title: "Title",
  ctrTitle: "Title",
  subTitle: "Subtitle",
  dt: "Date",
  ftr: "Footer",
  sldNum: "Slide Number",
  body: "Text",
};

/** Where a group stands: what it holds is placed on the page, not in the group. */
const groupPlace = (box: Box): XmlElement => {
  const place = position("a:xfrm", box);
  place.children.push(
    x("a:chOff", { x: emu(box.x), y: emu(box.y) }),
    x("a:chExt", { cx: emu(box.width), cy: emu(box.height) }),
  );
  return x("p:grpSpPr", null, place);
};

export class Canvas {
  readonly shapes: XmlElement[] = [];
  readonly writer: TextWriter;
  private last: number;

  constructor(writer: TextWriter, last = 1) {
    this.writer = writer;
    this.last = last;
  }

  /** What is common to every shape: a number, a name, a description. */
  private heading(
    kind: string,
    { name, alt, decorative }: Meaning,
    locks?: XmlElement,
    place?: XmlChild,
  ): XmlElement {
    this.last += 1;
    return x(`p:nv${kind}Pr`, null, [
      x(
        "p:cNvPr",
        { id: this.last, name: `${name} ${this.last - 1}`, descr: alt || null },
        decorative
          ? x("a:extLst", null, x("a:ext", { uri: DECORATIVE }, x("adec:decorative", { val: 1 })))
          : null,
      ),
      x(`p:cNv${kind}Pr`, kind === "Sp" && name === "Text Box" ? { txBox: 1 } : null, locks),
      x("p:nvPr", null, place),
    ]);
  }

  /** A shape of its own, with or without text. */
  shape(box: Box, look: ShapeLook): void {
    const { theme } = this.writer;
    const { angle, fill, line, text } = look;
    this.shapes.push(
      x("p:sp", null, [
        this.heading("Sp", look),
        x("p:spPr", null, [
          position("a:xfrm", box, angle),
          geometry(look.geometry ?? "rect", look.adjust),
          fill ? paint(theme, fill) : NO_FILL,
          line ? stroke(theme, line[0], line[1]) : NO_LINE,
        ]),
        textBody("p:txBody", text ?? [], this.writer, { insets: [0, 0, 0, 0], ...look }),
      ]),
    );
  }

  /** A copy of a shape of another slide. */
  adopt(shape: XmlElement): XmlElement {
    const copy = structuredClone(shape);
    for (const { attributes } of descendants(copy, "p:cNvPr")) attributes["id"] = String((this.last += 1));
    this.shapes.push(copy);
    return copy;
  }

  /** Text alone. */
  text(box: Box, text: readonly Paragraph[], look: BodyLook & { angle?: number } = {}): void {
    this.shape(box, { name: "Text Box", text, ...look });
  }

  line(
    from: readonly [x: number, y: number],
    to: readonly [x: number, y: number],
    color: Hex,
    points: number,
  ): void {
    const box = { x: from[0], y: from[1], width: to[0] - from[0], height: to[1] - from[1] };
    this.shapes.push(
      x("p:cxnSp", null, [
        this.heading("CxnSp", { name: "Line", decorative: true }),
        x("p:spPr", null, [
          position("a:xfrm", box),
          geometry("line"),
          stroke(this.writer.theme, color, points),
        ]),
      ]),
    );
  }

  /** Text in a place the layout defines: its position and its look come from there unless given. */
  placeholder(text: readonly Paragraph[], { type, idx, box, levels, fill, ...look }: PlaceholderLook): void {
    this.shapes.push(
      x("p:sp", null, [
        this.heading(
          "Sp",
          { name: PLACEHOLDER_NAMES[type ?? ""] ?? "Content" },
          x("a:spLocks", { noGrp: 1 }),
          x("p:ph", { type: type ?? null, idx: idx ?? null }),
        ),
        x("p:spPr", null, box ? position("a:xfrm", box) : null, fill ? paint(this.writer.theme, fill) : null),
        textBody("p:txBody", text, this.writer, look, levels),
      ]),
    );
  }

  /** The number of the slide, in its place of the layout. */
  slideNumber(idx: string, look: PlaceholderLook = {}): void {
    this.placeholder([], { ...look, type: "sldNum", idx });
    const paragraph = child(child(this.shapes.at(-1), "p:txBody"), "a:p");
    paragraph?.children.splice(
      1,
      0,
      x("a:fld", { id: NUMBER_FIELD, type: "slidenum" }, [
        x("a:rPr", { lang: this.writer.language }),
        x("a:t", null, "‹#›"),
      ]),
    );
  }

  /** A chart or a table; `idx` is the place of the layout it fills. */
  private frame(box: Box, meaning: Meaning, uri: string, content: XmlElement, idx?: string): void {
    this.shapes.push(
      x("p:graphicFrame", null, [
        this.heading(
          "GraphicFrame",
          meaning,
          x("a:graphicFrameLocks", { noGrp: 1 }),
          idx === undefined ? null : x("p:ph", { idx }),
        ),
        position("p:xfrm", box),
        x("a:graphic", null, x("a:graphicData", { uri }, content)),
      ]),
    );
  }

  chart(box: Box, relationship: string, meaning: Meaning, idx?: string): void {
    this.frame(box, meaning, CHART_NAMESPACE, x("c:chart", { "r:id": relationship }), idx);
  }

  table(box: Box, table: XmlElement, meaning: Meaning, idx?: string): void {
    this.frame(box, meaning, "http://schemas.openxmlformats.org/drawingml/2006/table", table, idx);
  }

  picture(box: Box, relationship: string, meaning: Meaning): void {
    this.shapes.push(
      x("p:pic", null, [
        this.heading("Pic", meaning, x("a:picLocks", { noChangeAspect: 1 })),
        x(
          "p:blipFill",
          null,
          x("a:blip", { "r:embed": relationship }),
          x("a:stretch", null, x("a:fillRect")),
        ),
        x("p:spPr", null, position("a:xfrm", box), geometry("rect")),
      ]),
    );
  }

  /** A chart drawn mark by mark: `marks` are placed from the corner of the box. */
  drawing(box: Box, marks: readonly Mark[], meaning: Meaning): void {
    this.group(box, meaning, (inside) => {
      for (const mark of marks) {
        if (mark.form === "label") {
          const { text, angle, align, size, bold, color } = mark;
          const place = labelBox(mark, this.writer.theme.bodyFont);
          const line = { runs: [{ text }], size, color, ...(bold ? { bold } : {}) };
          inside.text(
            { ...place, x: box.x + place.x, y: box.y + place.y },
            [align === "l" ? line : { ...line, align }],
            { anchor: "ctr", wrap: false, angle },
          );
        } else
          inside.shapes.push(
            x("p:sp", null, [
              inside.heading("Sp", { name: "Mark" }),
              x("p:spPr", null, outlineShape(mark, box, this.writer.theme)),
            ]),
          );
      }
    });
  }

  /** A shape with a bar of the accent along its left side. */
  marked(box: Box, name: string, look: ShapeLook): void {
    const { accent } = this.writer.theme;
    this.group(box, { name }, (inside) => {
      inside.shape(box, look);
      inside.shape({ ...box, width: 5 }, { name: "Mark", fill: accent, decorative: true });
    });
  }

  /** Shapes that move together. */
  group(box: Box, meaning: Meaning, draw: (inside: Canvas) => void): void {
    const heading = this.heading("GrpSp", meaning);
    const inside = new Canvas(this.writer, this.last);
    draw(inside);
    this.last = inside.last;
    this.shapes.push(x("p:grpSp", null, heading, groupPlace(box), inside.shapes));
  }

  /** The tree of the slide. */
  tree(): XmlElement {
    return x("p:spTree", null, [
      x("p:nvGrpSpPr", null, x("p:cNvPr", { id: 1, name: "" }), x("p:cNvGrpSpPr"), x("p:nvPr")),
      groupPlace({ x: 0, y: 0, width: 0, height: 0 }),
      this.shapes,
    ]);
  }
}
