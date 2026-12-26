// SPDX-License-Identifier: MIT
/** packages/office/src/slides/design/master.ts — the design of a new deck as PowerPoint stores it: a theme, a master and its layouts, every text in a place that a change of the master moves and restyles. */
import type { Hex } from "../../design/color";
import { emu, paint } from "../../design/paint";
import type { Theme } from "../../design/theme";
import { colorMap, THEME_TYPE, themePart } from "../../design/theme-part";
import { OfficePackage } from "../../ooxml/package";
import { x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import type { Language } from "../../text/language";
import { Canvas } from "../drawing/canvas";
import { gridOf, SIZES } from "./grid";
import { bulleted, level } from "./levels";
import { footers, layoutsOf, prompt, put, TITLE } from "./plans";

const PRESENTATION = "application/vnd.openxmlformats-officedocument.presentationml.";
const MAIN = "ppt/presentation.xml";
export const SLIDE_TYPE = `${PRESENTATION}slide+xml`;
export const NOTES_TYPE = `${PRESENTATION}notesSlide+xml`;
export const NOTES_MASTER_TYPE = `${PRESENTATION}notesMaster+xml`;

/** A page in the colours of its master. */
export const MASTER_COLORS = x("p:clrMapOvr", null, x("a:masterClrMapping"));

/** Order of the children of the presentation part. */
export const PRESENTATION_ORDER = [
  "p:sldMasterIdLst",
  "p:notesMasterIdLst",
  "p:handoutMasterIdLst",
  "p:sldIdLst",
  "p:sldSz",
  "p:notesSz",
  "p:smartTags",
  "p:embeddedFontLst",
  "p:custShowLst",
  "p:photoAlbum",
  "p:custDataLst",
  "p:kinsoku",
  "p:defaultTextStyle",
  "p:modifyVerifier",
  "p:extLst",
];

const background = (theme: Theme, color: Hex): XmlElement =>
  x("p:bg", null, x("p:bgPr", null, paint(theme, color), x("a:effectLst")));

/** A deck without slides, in the design of a theme. */
export function blankDeck(theme: Theme, language: Language, size: keyof typeof SIZES): OfficePackage {
  const file = new OfficePackage();
  const [width, height] = SIZES[size];
  const grid = gridOf(SIZES[size]);
  const master = "ppt/slideMasters/slideMaster1.xml";
  const canvas = (): Canvas => new Canvas({ theme, language, link: () => "" });
  const layouts = layoutsOf(theme, grid).map((plan, i) => {
    const part = `ppt/slideLayouts/slideLayout${i + 1}.xml`;
    const page = canvas();
    plan.draw(page);
    if (plan.numbered) footers(page, theme, grid);
    file.set(
      part,
      x("p:sldLayout", { showMasterSp: plan.bare ? 0 : null, type: plan.type ?? null, preserve: 1 }, [
        x(
          "p:cSld",
          { name: plan.name },
          plan.background ? background(theme, plan.background) : null,
          page.tree(),
        ),
        MASTER_COLORS,
      ]),
      `${PRESENTATION}slideLayout+xml`,
    );
    file.relate(part, "slideMaster", master);
    return file.relate(master, "slideLayout", part);
  });
  const page = canvas();
  page.shape(
    { x: 0, y: grid.title.y + 14, width: 10, height: grid.title.height - 28 },
    {
      name: "Mark",
      fill: theme.accent,
      decorative: true,
    },
  );
  put(page, TITLE, { type: "title", box: grid.title, anchor: "ctr" });
  put(page, prompt(5), { type: "body", idx: "1", box: grid.body });
  footers(page, theme, grid);
  const ink = theme.dark ? theme.ink : theme.accentDeep;
  file.set(
    master,
    x("p:sldMaster", null, [
      x("p:cSld", null, background(theme, theme.background), page.tree()),
      colorMap(theme.dark),
      x(
        "p:sldLayoutIdLst",
        null,
        layouts.map((id, i) => x("p:sldLayoutId", { id: 2_147_483_649 + i, "r:id": id })),
      ),
      x("p:txStyles", null, [
        x("p:titleStyle", null, level(theme, 1, { size: 28, color: ink, bold: true, heading: true })),
        x(
          "p:bodyStyle",
          null,
          bulleted(theme, 24).map((look, i) => level(theme, i + 1, look)),
        ),
        x("p:otherStyle", null, level(theme, 1, { size: 18, color: theme.ink })),
      ]),
    ]),
    `${PRESENTATION}slideMaster+xml`,
  );
  file.set("ppt/theme/theme1.xml", themePart(theme), THEME_TYPE);
  file.relate(master, "theme", "ppt/theme/theme1.xml");
  file.set(
    MAIN,
    x("p:presentation", { saveSubsetFonts: 1, autoCompressPictures: 0 }, [
      x(
        "p:sldMasterIdLst",
        null,
        x("p:sldMasterId", { id: 2_147_483_648, "r:id": file.relate(MAIN, "slideMaster", master) }),
      ),
      x("p:sldIdLst"),
      x("p:sldSz", { cx: emu(width), cy: emu(height) }),
      x("p:notesSz", { cx: 6_858_000, cy: 9_144_000 }),
      x("p:defaultTextStyle", null, level(theme, 1, { size: 18, color: theme.ink })),
    ]),
    `${PRESENTATION}presentation.main+xml`,
  );
  file.relate("", "officeDocument", MAIN);
  file.relate(MAIN, "theme", "ppt/theme/theme1.xml");
  return file;
}
