// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/previews/look.ts — the pages of a document as one picture a model can see, with what is wrong on them; the sandbox draws them. */
import { readFile } from "node:fs/promises";

import { PreviewError } from "./error";
import { sightsIn } from "./sights";

/** Runs a command in the sandbox of the account; gives all it writes. */
export type RunInSandbox = (argv: readonly string[], stdin: Buffer) => Promise<{ code: number; out: Buffer }>;

interface Look {
  readonly image: string;
  readonly pages: number;
  readonly shown: string;
  readonly alerts: readonly string[];
}

/** Pages in one picture at most. */
const SHOWN_MOST = 12;
/** Pages whose words are read, and what they weigh at most. */
const READ_MOST = 200;
const WORDS_MOST = 16 * 2 ** 20;
/** Draws pages $1 to $2, $3 wide, $4 on a row; writes the sizes of three parts, then these: the words, the pictures, the drawing. */
const SCRIPT = `set -e
d=$(mktemp -d); trap 'rm -rf "$d"' EXIT; cat >"$d/in.pdf"
pdftotext -bbox-layout -l ${READ_MOST} "$d/in.pdf" - 2>/dev/null | head -c ${WORDS_MOST} >"$d/words" &
pdfimages -list -l ${READ_MOST} "$d/in.pdf" 2>/dev/null | head -c 1000000 >"$d/pictures" &
pdftoppm -jpeg -f "$1" -l "$2" -scale-to-x "$3" -scale-to-y -1 "$d/in.pdf" "$d/page" 2>/dev/null
wait
if [ "$1" = "$2" ]; then mv "$d"/page*.jpg "$d/all.jpg"
else montage "$d"/page*.jpg -tile "$4x" -geometry +10+10 -background '#8a8a8a' "$d/all.jpg"; fi
stat -c %s "$d/words" "$d/pictures" "$d/all.jpg" | tr '\\n' ' '; echo
cat "$d/words" "$d/pictures" "$d/all.jpg"`;

/** The first and the last page asked for: "3", "2-5", or as many as a picture holds. */
function rangeOf(asked: string, count: number): [from: number, to: number] {
  const [, first, last] = /^\s*(\d{1,5})\s*(?:-\s*(\d{1,5}))?\s*$/u.exec(asked) ?? [];
  if (asked.trim() && first === undefined)
    throw new PreviewError("asked", 400, `pages: '${asked}' is not a page or a range such as '2-5'`);
  const from = Math.max(1, Number(first ?? 1));
  if (from > count) throw new PreviewError("asked", 400, `the document has ${count} page(s)`);
  const to = Number(last ?? (first === undefined ? count : from));
  return [from, Math.min(count, Math.max(from, to), from + SHOWN_MOST - 1)];
}

/** How many pages a PDF has, by what the sandbox reads of it. */
async function pagesOf(pdf: Buffer, run: RunInSandbox): Promise<number> {
  const { out } = await run(["sh", "-c", "pdfinfo - 2>/dev/null | sed -n 's/^Pages: *//p'"], pdf);
  const count = Number(out.toString());
  if (count > 0) return count;
  throw new PreviewError("failed", 502, "the pages of this PDF cannot be read");
}

/** Draws pages of a PDF; `count`: those it has, when it is known. */
export async function lookAt(
  file: string,
  { count, asked, isWord, run }: { count: number | null; asked: string; isWord: boolean; run: RunInSandbox },
): Promise<Look> {
  const pdf = await readFile(file);
  const pages = count ?? (await pagesOf(pdf, run));
  const [from, to] = rangeOf(asked, pages);
  const many = to - from + 1;
  const [width, across] = many === 1 ? [1400, 1] : many <= 4 ? [900, 2] : [620, many <= 6 ? 3 : 4];
  const { code, out } = await run(
    ["sh", "-c", SCRIPT, "look", ...[from, to, width, across].map(String)],
    pdf,
  );
  const head = out.indexOf("\n");
  const [words = 0, pictures = 0, image = 0] = out
    .toString("latin1", 0, Math.max(0, head))
    .trim()
    .split(" ")
    .map(Number);
  if (code !== 0 || !(image > 0)) throw new PreviewError("failed", 502, "the pages could not be drawn");
  const at = head + 1;
  const listed = out.toString("utf8", at + words, at + words + pictures);
  const pictured = new Set([...listed.matchAll(/^\s*(\d+)\s+\d+\s/gmu)].map(([, page]) => Number(page)));
  return {
    image: out.subarray(at + words + pictures, at + words + pictures + image).toString("base64"),
    pages,
    shown: from === to ? String(from) : `${from}-${to}`,
    alerts: sightsIn(out.toString("utf8", at, at + words), isWord, pictured),
  };
}
