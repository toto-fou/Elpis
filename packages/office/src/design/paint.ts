// SPDX-License-Identifier: MIT
/** packages/office/src/design/paint.ts — colours and lines as DrawingML writes them: a colour of the design is named by its place in the theme, so that the file follows a change of theme. */
import { x } from "../ooxml/xml";
import type { XmlElement } from "../ooxml/xml";
import { difference, shade, shareFor } from "./color";
import type { Hex } from "./color";
import type { Theme } from "./theme";

/** English metric units in a point. */
export const EMU = 12_700;
export const emu = (points: number): number => Math.round(points * EMU);
/** An angle in degrees, as DrawingML writes it: from 0 to a whole turn, in 60,000ths. */
export const turn = (degrees: number): number => Math.round((((degrees % 360) + 360) % 360) * 60_000);

/** A place in the theme, and the shares of its lightness that are kept and added, in percent. */
type Place = readonly [name: string, kept?: number, added?: number];

const places = new WeakMap<Theme, Map<Hex, Place>>();

/** The colours of a design that are those of its theme part, or a shade of one that Office can name. */
function placesOf(theme: Theme): Map<Hex, Place> {
  let found = places.get(theme);
  if (found) return found;
  const { slots } = theme;
  // The first name given to a colour wins: a text is "tx1" even when an accent is as dark.
  const { bg1, tx1, bg2, tx2, ...accents } = slots;
  const named = Object.entries({ bg1, tx1, ...accents, bg2, tx2 });
  found = new Map(named.reverse().map(([slot, hex]): [Hex, Place] => [hex, [slot]]));
  const washes = [theme.accentDeep, theme.accentSoft, theme.accentFaint, theme.accentInk, ...theme.past];
  const greys = [theme.surface, theme.rule, theme.quiet, theme.muted, theme.inkSoft];
  for (const wanted of [...washes, ...greys]) {
    if (found.has(wanted)) continue;
    const isWash = washes.includes(wanted) && !theme.dark;
    const bases = isWash ? (["accent1"] as const) : (["tx1", "bg1"] as const);
    const [best] = bases
      .map((slot) => {
        const [kept, added] = shareFor(slots[slot], wanted);
        const apart = difference(shade(slots[slot], kept / 100, added / 100), wanted);
        return { apart, place: [slot, kept, added] as const };
      })
      .sort((a, b) => a.apart - b.apart);
    if (best && best.apart < (isWash ? 3.5 : 2)) found.set(wanted, best.place);
  }
  places.set(theme, found);
  return found;
}

/** The place a colour of the design has in the theme, when it has one. */
export const placeOf = (theme: Theme, color: Hex): Place | undefined => placesOf(theme).get(color);

/** A fill of one colour. */
export function paint(theme: Theme, color: Hex, opacity = 100): XmlElement {
  const [name, kept, added] = placeOf(theme, color) ?? [];
  const changes = [
    kept !== undefined && kept < 100 ? x("a:lumMod", { val: kept * 1000 }) : null,
    added ? x("a:lumOff", { val: added * 1000 }) : null,
    opacity < 100 ? x("a:alpha", { val: Math.round(opacity * 1000) }) : null,
  ];
  return x(
    "a:solidFill",
    null,
    name ? x("a:schemeClr", { val: name }, changes) : x("a:srgbClr", { val: color }, changes),
  );
}
export const NO_FILL = x("a:noFill");

/** A line of one colour; `dash` is one of the patterns of DrawingML. */
export const stroke = (theme: Theme, color: Hex, points: number, dash?: string, opacity = 100): XmlElement =>
  x(
    "a:ln",
    { w: emu(points), cap: "rnd" },
    paint(theme, color, opacity),
    dash ? x("a:prstDash", { val: dash }) : null,
    x("a:round"),
  );
export const NO_LINE = x("a:ln", null, x("a:noFill"));
