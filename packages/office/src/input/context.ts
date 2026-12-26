// SPDX-License-Identifier: MIT
/** packages/office/src/input/context.ts — what building a file needs from outside: the charts and the files of the workspace, the library that draws, the date, the kind of file wanted. */
import { OfficeError } from "./error";
import { plainText } from "./fields";
import type { Fields, Notes } from "./fields";

/** A picture ready to be placed; its size gives its proportions. */
export interface Picture {
  bytes: Uint8Array;
  extension: string;
  width: number;
  height: number;
}

/** Draws a chart as SVG, `tokens` being the colours its option names, or says why it cannot. */
export type Plotter = (task: {
  option: Fields;
  width: number;
  height: number;
  tokens: Readonly<Record<string, unknown>>;
  /** Language of the file ("fr-FR"): the one of its numbers and of its months. */
  language: string;
}) => { svg: string } | { error: string };

export interface Context {
  now: Date;
  /** The file made has a plain name (.docx, .pptx, .xlsx): out of a template or a file with macros comes a plain file. */
  plain: boolean;
  /** A chart of the chart tools, by its reference; undefined when there is none. */
  chart: (id: string) => Fields | undefined;
  /** A picture of the workspace, or why it cannot be placed: "is not found". */
  picture: (path: string) => Promise<Picture | string>;
  /** The bytes of a file of the workspace; refuses when there is none. */
  file: (path: string) => Promise<Uint8Array>;
  /** Draws the charts Office has no form for. */
  plot: Plotter;
}

/** A picture, or null once told why its place stays empty. */
export async function placeable(
  path: string,
  picture: Context["picture"],
  notes: Notes,
): Promise<Picture | null> {
  const found = await picture(path);
  if (typeof found !== "string") return found;
  notes.warn(`picture '${path}' ${found}: a grey frame marks its place`);
  return null;
}

const noChart = (message: string): OfficeError =>
  new OfficeError(message, {
    code: "chart_not_found",
    fix: "give the values of the chart, {type, x, series}, or copy exactly the ref a chart_<type> tool returned (e.g. !a1b2c3d4e5f6)",
  });

/** The reference a field gives: "!a1b2c3d4e5f6", or the same without its sign. */
export function chartId(given: unknown): string {
  const [id] = /[0-9a-f]{12}/u.exec(plainText(given)) ?? [];
  if (id === undefined) throw noChart(`'${plainText(given)}' is not a chart reference`);
  return id;
}

/** A chart by its reference, or the refusal that says how to make one. */
export function chartOption(id: string, chart: Context["chart"]): Fields {
  const option = chart(id);
  if (option === undefined) throw noChart(`chart !${id} not found`);
  return option;
}
