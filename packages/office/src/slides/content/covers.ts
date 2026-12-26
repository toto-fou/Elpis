// SPDX-License-Identifier: MIT
/** packages/office/src/slides/content/covers.ts — the slides that carry a few words only: a cover, a section, a closing, a quote. */
import { inlineRuns } from "../../text/inline";
import type { Run } from "../../text/inline";
import { gridOf, regionOf } from "../design/grid";
import { layoutFor, missingPlace, pickLayout, roomOf, textPlaces, titlePlace } from "../design/layouts";
import type { LayoutKind } from "../design/layouts";
import type { SlideRequest } from "./forms";
import { TEXT_SIZES } from "./lists";
import { Page } from "./page";
import type { Workshop } from "./page";

/** The layouts each would like. */
const COVERS = {
  title: ["cover", "section", "plain"],
  section: ["section", "cover", "plain"],
  closing: ["closing", "cover", "section", "plain"],
} as const satisfies Record<string, readonly LayoutKind[]>;
export const isCover = (kind: string): kind is keyof typeof COVERS => kind in COVERS;

/** Without links: their colour would not read on a cover. */
const unlinked = (text: string): Run[] => inlineRuns(text).map(({ link: _, ...run }) => run);

export function drawCover(
  slide: SlideRequest,
  kind: keyof typeof COVERS,
  words: string,
  shop: Workshop,
): Page {
  const layout = pickLayout(shop.deck.layouts, COVERS[kind]);
  const page = new Page(shop, layout, words);
  const { body, height: high } = gridOf(shop.deck.size);
  const title =
    titlePlace(layout) ?? missingPlace("title", { ...body, y: high * 0.2, height: high * 0.32 }, 44);
  const { x: left, y, width, height: room } = roomOf(title);
  const under = { x: left, y: Math.min(y + room + 14, high * 0.8), width, height: high * 0.18 };
  const [second = missingPlace("subTitle", under, 22), third] = textPlaces(layout);
  const height = page.fill(title, [unlinked(words)]);
  const byline = slide.byline.map(unlinked);
  const subtitle = slide.subtitle.split("\n").filter(Boolean).map(unlinked);
  page.fill(second, third ? subtitle : [...subtitle, ...byline], TEXT_SIZES);
  page.fill(third, byline, TEXT_SIZES);
  if (slide.number && shop.isOurs)
    page.canvas.text({ x: left, y: y + room - height - 78, width, height: 74 }, [
      {
        runs: [{ text: String(slide.number) }],
        size: 60,
        bold: true,
        heading: true,
        color: page.theme.accent,
      },
    ]);
  return page;
}

/** Height of the line above a quote, in points. */
const ABOVE = 40;

/** A quote: its words large under what it is about, its author under them however many lines they take. */
export function drawQuote(slide: SlideRequest, shop: Workshop): Page {
  const { deck, theme, isOurs } = shop;
  const made = layoutFor(deck.layouts, "quote");
  const layout = made ?? pickLayout(deck.layouts, ["plain", "content"]);
  const page = new Page(shop, layout, slide.title);
  const [second] = made ? textPlaces(made) : [];
  const { x: left, y: top, width, height } = regionOf(deck, false);
  const box = { x: left + 92, y: top + height * 0.25, width: width - 184, height: height * 0.5 };
  const title = titlePlace(layout) ?? missingPlace("title", box, 32);
  const place = made ? roomOf(title) : box;
  const above = slide.subtitle ? ABOVE : 0;
  const words = { ...place, y: place.y + above, height: place.height - above };
  if (!made)
    page.canvas.text({ x: left, y: words.y - 34, width: 80, height: 130 }, [
      { runs: [{ text: "“" }], size: 130, bold: true, heading: true, color: theme.accentInk },
    ]);
  if (above > 0)
    page.canvas.text({ ...place, height: above }, [
      { runs: unlinked(slide.subtitle), size: 18, bold: true, color: theme.accentInk },
    ]);
  const taken = page.fill(title, [unlinked(slide.title)], [32, 28, 24, 22, 20, 18], words, "t");
  const byline = slide.byline.map(unlinked);
  const under = { ...words, y: words.y + taken + 22, height: 48 };
  if (second) page.fill(second, byline, TEXT_SIZES, isOurs ? under : undefined);
  else
    page.canvas.text(
      under,
      byline.map((runs) => ({ runs, size: 18, color: theme.inkSoft })),
    );
  return page;
}
