// SPDX-License-Identifier: MIT
/** packages/office/src/design/theme-part.ts — the theme part every Office file carries: its colours and fonts are the ones the user finds in the menus, and changes in one click. */
import { child, childElements, path, x } from "../ooxml/xml";
import type { XmlElement } from "../ooxml/xml";
import { readColor, shade } from "./color";
import type { Hex } from "./color";
import type { Palette, Slots, Theme } from "./theme";

/** Name of the theme of the files made here. */
export const OUR_THEME = "Elpis";
export const THEME_TYPE = "application/vnd.openxmlformats-officedocument.theme+xml";

/** The colour an element holds: a value, or a place in the theme with its changes; undefined for a gradient or a picture. */
export function colorOf(holder: XmlElement | undefined, slots?: Slots): Hex | undefined {
  const [color] = childElements(holder);
  const { val = "", lastClr } = color?.attributes ?? {};
  const base =
    color?.name === "a:srgbClr" || color?.name === "a:sysClr"
      ? readColor(lastClr ?? val)
      : color?.name === "a:schemeClr" && slots
        ? slots[(ALIASES[val] ?? val) as keyof Slots]
        : undefined;
  if (!base) return undefined;
  // "75%" in a strict file, 75000 in the others.
  const change = (name: string, usual: number): number => {
    const share = child(color, name)?.attributes["val"] ?? "";
    const read = Number.parseFloat(share) / (share.endsWith("%") ? 100 : 100_000);
    return Number.isFinite(read) ? read : usual;
  };
  return shade(base, change("a:lumMod", 1), change("a:lumOff", 0));
}
const ALIASES: Readonly<Record<string, string>> = { lt1: "bg1", dk1: "tx1", lt2: "bg2", dk2: "tx2" };

/** Which colours of the theme are the background and the text of a page. */
const USUAL_MAP: Readonly<Record<string, string>> = { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" };
/** The colours of Office, for a theme that does not say one. */
const OFFICE_SLOTS: Slots = {
  bg1: "FFFFFF",
  tx1: "000000",
  bg2: "E8E8E8",
  tx2: "0E2841",
  accent1: "156082",
  accent2: "E97132",
  accent3: "196B24",
  accent4: "0F9ED5",
  accent5: "A02B93",
  accent6: "4EA72E",
};

/** The colour map of a master, which names every colour a page may use. */
export function colorMap(isDark: boolean): XmlElement {
  const same = ["accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"];
  const map = isDark ? { bg1: "dk1", tx1: "lt1", bg2: "dk2", tx2: "lt2" } : USUAL_MAP;
  return x("p:clrMap", { ...map, ...Object.fromEntries(same.map((name) => [name, name])) });
}

/** The look a file has from its theme part; `map` tells which of its colours are the text and the background. */
export function paletteOf(root: XmlElement, map: Readonly<Record<string, string>> = {}): Palette {
  const elements = child(root, "a:themeElements");
  const scheme = child(elements, "a:clrScheme");
  const font = (name: string): string =>
    path(elements, "a:fontScheme", name, "a:latin")?.attributes["typeface"] ?? "";
  const slots = Object.fromEntries(
    Object.entries(OFFICE_SLOTS).map(([name, missing]) => {
      const place = map[name] ?? USUAL_MAP[name] ?? name;
      return [name, colorOf(child(scheme, `a:${place}`)) ?? missing];
    }),
  ) as Slots;
  return {
    slots,
    background: slots.bg1,
    headingFont: font("a:majorFont"),
    bodyFont: font("a:minorFont"),
  };
}

const placeholder = (...children: XmlElement[]): XmlElement =>
  x("a:solidFill", null, x("a:schemeClr", { val: "phClr" }, children));

export function themePart(theme: Theme): XmlElement {
  const color = (name: string, val: string): XmlElement => x(`a:${name}`, null, x("a:srgbClr", { val }));
  const fonts = (name: string, typeface: string): XmlElement =>
    x(
      `a:${name}`,
      null,
      x("a:latin", { typeface }),
      x("a:ea", { typeface: "" }),
      x("a:cs", { typeface: "" }),
    );
  const { slots } = theme;
  const [paper, ink] = theme.dark ? (["tx", "bg"] as const) : (["bg", "tx"] as const);
  const line = (w: number): XmlElement =>
    x(
      "a:ln",
      { w, cap: "flat", cmpd: "sng", algn: "ctr" },
      placeholder(),
      x("a:prstDash", { val: "solid" }),
      x("a:miter", { lim: 800000 }),
    );
  const plain = (): XmlElement => x("a:effectStyle", null, x("a:effectLst"));
  return x("a:theme", { name: OUR_THEME }, [
    x("a:themeElements", null, [
      x("a:clrScheme", { name: theme.name }, [
        color("dk1", slots[`${ink}1`]),
        color("lt1", slots[`${paper}1`]),
        color("dk2", slots[`${ink}2`]),
        color("lt2", slots[`${paper}2`]),
        ([1, 2, 3, 4, 5, 6] as const).map((n) => color(`accent${n}`, slots[`accent${n}`])),
        color("hlink", theme.dark ? theme.accent : theme.accentInk),
        color("folHlink", theme.muted),
      ]),
      x(
        "a:fontScheme",
        { name: theme.name },
        fonts("majorFont", theme.headingFont),
        fonts("minorFont", theme.bodyFont),
      ),
      x("a:fmtScheme", { name: OUR_THEME }, [
        x("a:fillStyleLst", null, placeholder(), placeholder(), placeholder()),
        x("a:lnStyleLst", null, line(6350), line(12700), line(19050)),
        x("a:effectStyleLst", null, plain(), plain(), plain()),
        x("a:bgFillStyleLst", null, placeholder(), placeholder(), placeholder()),
      ]),
    ]),
    x("a:objectDefaults"),
    x("a:extraClrSchemeLst"),
  ]);
}
