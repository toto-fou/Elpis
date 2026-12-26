// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/previews/sights.ts — what is wrong on the pages of a document, from where its words stand: pages almost empty, a heading left alone, texts over one another or out of the page. */

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}
interface Line extends Box {
  readonly text: string;
}
interface Page {
  readonly width: number;
  readonly height: number;
  readonly lines: readonly Line[];
}

const TOLD_MOST = 12;
/** Lines of a page compared with one another. */
const COMPARED_MOST = 1_000;
/** Lines a watermark is as tall as, at least. */
const WATERMARK = 6;
/** Header and footer stand out of this part of a page. */
const BODY = { from: 0.08, to: 0.92 };

const numberIn = (tag: string, name: string): number =>
  Number(new RegExp(`\\b${name}="([\\d.-]+)"`, "u").exec(tag)?.[1] ?? 0);
const boxOf = (tag: string): Box => ({
  left: numberIn(tag, "xMin"),
  top: numberIn(tag, "yMin"),
  right: numberIn(tag, "xMax"),
  bottom: numberIn(tag, "yMax"),
});
const plain = (text: string): string =>
  text
    .replace(
      /&(?:amp|lt|gt|quot|apos|#39);/gu,
      (sign) => ({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"' })[sign] ?? "'",
    )
    .trim();

/** The pages `pdftotext -bbox-layout` tells, those it told whole. */
const pagesIn = (told: string): Page[] =>
  told
    .split(/<page\b/u)
    .slice(1)
    .filter((page) => page.includes("</page>"))
    .map((page) => ({
      width: numberIn(page, "width"),
      height: numberIn(page, "height"),
      lines: page
        .split(/<line\b/u)
        .slice(1)
        .map((line) => ({
          ...boxOf(line),
          text: plain([...line.matchAll(/<word\b[^>]*>([^<]*)<\/word>/gu)].map(([, word]) => word).join(" ")),
        })),
    }));

const height = ({ top, bottom }: Box): number => bottom - top;
/** The height of most lines. */
const usual = (lines: readonly Line[]): number =>
  lines.map(height).sort((a, b) => a - b)[Math.floor(lines.length / 2)] ?? 0;
const quoted = (text: string): string => `'${text.length > 50 ? `${text.slice(0, 49)}…` : text}'`;

/** Whether two lines are written over one another, more than fonts that touch. */
function isOver(a: Box, b: Box): boolean {
  const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return across > 6 && down > 0.45 * Math.min(height(a), height(b));
}

/** The first lines written over one another, from the top of the page. */
function pileIn(lines: readonly Line[]): [Line, Line] | null {
  const down = lines.slice(0, COMPARED_MOST).toSorted((a, b) => a.top - b.top);
  for (const [i, a] of down.entries())
    for (let j = i + 1; j < down.length; j += 1) {
      const b = down[j] as Line;
      if (b.top >= a.bottom) break;
      if (isOver(a, b)) return [a, b];
    }
  return null;
}

function sightsOf(
  { width, height: tall, lines }: Page,
  isLast: boolean,
  isWord: boolean,
  hasPicture: boolean,
): string[] {
  const said: string[] = [];
  // A watermark is behind the text: written aslant, it is far taller than a line, even in pieces.
  const tallest = WATERMARK * usual(lines);
  const flat = lines.filter((line) => height(line) < tallest);
  const out = flat.find((l) => l.right > width + 2 || l.bottom > tall + 2 || l.left < -2 || l.top < -2);
  if (out) said.push(`${quoted(out.text)} goes out of the page`);
  const pair = pileIn(flat);
  if (pair) said.push(`${quoted(pair[0].text)} is written over ${quoted(pair[1].text)}`);
  if (!isWord) return said;
  const body = flat.filter((l) => l.top > tall * BODY.from && l.bottom < tall * BODY.to);
  const last = body.reduce<Line | undefined>(
    (low, line) => (low && low.bottom > line.bottom ? low : line),
    undefined,
  );
  if (!last) return hasPicture ? said : [...said, "is empty"];
  if (body.length <= 3 && last.bottom < tall * 0.3 && !hasPicture)
    said.push(`holds only ${body.length} line(s)${isLast ? ": shorten the text to save it" : ""}`);
  if (!isLast && body.length > 5 && last.bottom > tall * 0.75 && height(last) > usual(body) * 1.2)
    said.push(`ends with the heading ${quoted(last.text)}, its text on the next page`);
  return said;
}

/** What to look at, page after page; `pictured`: the pages that hold a picture. */
export function sightsIn(told: string, isWord: boolean, pictured: ReadonlySet<number>): string[] {
  const pages = pagesIn(told);
  const all = pages.flatMap((page, i) =>
    sightsOf(page, i === pages.length - 1, isWord, pictured.has(i + 1)).map(
      (what) => `page ${i + 1} ${what}`,
    ),
  );
  return all.length > TOLD_MOST ? [...all.slice(0, TOLD_MOST), `${all.length - TOLD_MOST} more`] : all;
}
