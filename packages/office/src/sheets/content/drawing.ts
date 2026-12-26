// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/content/drawing.ts — the drawing of a sheet, and the native charts placed on it. */
import type { Chart } from "../../charts/chart";
import { chartPart } from "../../charts/part";
import type { ChartSource } from "../../charts/part";
import type { Theme } from "../../design/theme";
import type { OfficePackage } from "../../ooxml/package";
import { child, childElements, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import type { Language } from "../../text/language";
import { CHART_NAMESPACE, CHART_TYPE } from "./embedded-chart";

const DRAWING_TYPE = "application/vnd.openxmlformats-officedocument.drawing+xml";
const PIXEL = 9_525;
export const CHART_WIDTH = 620;
/** Columns of the usual width a chart and the space beside it cover. */
export const CHART_COLUMNS = 10;
/** Rows a chart covers, and their height in pixels. */
export const CHART_ROWS = 13;
const CHART_HEIGHT = CHART_ROWS * 24;

/** The drawing of a sheet, created when it has none. */
export function drawingOf(file: OfficePackage, sheetPart: string): { part: string; id: string } {
  const part =
    file.first(sheetPart, "drawing") ??
    file.set(file.free("xl/drawings/drawing{n}.xml"), x("xdr:wsDr"), DRAWING_TYPE);
  return { part, id: file.relate(sheetPart, "drawing", part) };
}

/** Where a chart goes: from a cell and an offset inside it, in pixels, over a size. */
export interface ChartPlace {
  row: number;
  column: number;
  offset?: number;
  width?: number;
  /** Column and offset of the right edge, for a chart that follows the width of the columns. */
  end?: { column: number; offset: number };
}

const marker = (name: string, column: number, offset: number, row: number): XmlElement =>
  x(name, null, [
    x("xdr:col", null, String(column - 1)),
    x("xdr:colOff", null, String(Math.round(offset * PIXEL))),
    x("xdr:row", null, String(row - 1)),
    x("xdr:rowOff", null, "0"),
  ]);

/** Adds a chart to a drawing. */
export function placeChart(
  file: OfficePackage,
  drawing: string,
  { chart, source }: { chart: Chart; source: ChartSource },
  at: ChartPlace,
  theme: Theme,
  language: Language,
): void {
  const [width, height] = [at.width ?? CHART_WIDTH, CHART_HEIGHT];
  const look = { theme, language, size: 9, width: width * 0.75, height: height * 0.75, card: true };
  const part = file.set(file.free("xl/charts/chart{n}.xml"), chartPart(chart, look, source), CHART_TYPE);
  const root = file.edit(drawing);
  const ids = childElements(root)
    .flatMap((anchor) => childElements(anchor))
    .map((shape) => Number(child(childElements(shape)[0], "xdr:cNvPr")?.attributes["id"] ?? 0));
  const id = Math.max(1, ...ids) + 1;
  root.children.push(
    x(at.end ? "xdr:twoCellAnchor" : "xdr:oneCellAnchor", at.end ? { editAs: "oneCell" } : null, [
      marker("xdr:from", at.column, at.offset ?? 0, at.row),
      at.end
        ? marker("xdr:to", at.end.column, at.end.offset, at.row + CHART_ROWS)
        : x("xdr:ext", { cx: width * PIXEL, cy: height * PIXEL }),
      x("xdr:graphicFrame", { macro: "" }, [
        x(
          "xdr:nvGraphicFramePr",
          null,
          x("xdr:cNvPr", { id, name: `Chart ${id - 1}`, descr: chart.title || null }),
          x("xdr:cNvGraphicFramePr"),
        ),
        x("xdr:xfrm", null, x("a:off", { x: 0, y: 0 }), x("a:ext", { cx: 0, cy: 0 })),
        x(
          "a:graphic",
          null,
          x(
            "a:graphicData",
            { uri: CHART_NAMESPACE },
            x("c:chart", { "r:id": file.relate(drawing, "chart", part) }),
          ),
        ),
      ]),
      x("xdr:clientData"),
    ]),
  );
}
