// SPDX-License-Identifier: MIT
/** packages/office/src/slides/content/forms.ts — what a slide is asked to show, once read: its kind, its words, and its contents in one of a few forms. */
import type { Chart, Tile } from "../../charts/chart";
import type { Fields } from "../../input/fields";
import type { Grid } from "../../text/grid";
import type { Run } from "../../text/inline";
import type { SlideKind } from "./names";

/** A line of a list; the first level is 0. */
export interface Point {
  runs: Run[];
  level: number;
}
export interface Step {
  date: string;
  title: string;
  text: string;
  done: boolean;
}
/** What fills a slide, or one side of it. */
export type Content =
  | {
      form: "points";
      points: Point[];
      /** Number of its first point, when they have one. */
      numbered?: number;
    }
  | { form: "prose"; paragraphs: Run[][] }
  | { form: "chart"; chart: Chart }
  | { form: "drawing"; title: string; unit: string; option: Fields }
  | { form: "tiles"; tiles: Tile[] }
  | { form: "table"; grid: Grid; caption: string }
  | { form: "timeline" | "process"; steps: Step[] }
  | { form: "picture"; path: string; caption: string };

export interface SlideRequest {
  kind: SlideKind;
  /** Title as Markdown; the words of a quote. */
  title: string;
  /** What stands under the title, or above a quote. */
  subtitle: string;
  takeaway: string;
  notes: string;
  /** Who and when: on a cover, under a quote. */
  byline: string[];
  /** One content, or two side by side, each under a heading or none. */
  contents: { heading: string; content: Content }[];
  /** Rank of a section, shown above its title. */
  number?: number;
  /** What the messages call it. */
  where: string;
}
