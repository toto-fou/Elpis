// SPDX-License-Identifier: MIT
/** packages/office/src/documents/design/parts.ts — the parts a document has beside its text: found or added, and for a new one the settings and the fonts of a current Word, so that it does not open as an old file. */
import type { Theme } from "../../design/theme";
import type { OfficePackage } from "../../ooxml/package";
import { x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import type { Language } from "../../text/language";

/** What the types of the parts of a document start with. */
export const WORDML = "application/vnd.openxmlformats-officedocument.wordprocessingml.";

/** The part of this kind the document leads to, created when missing. */
export function partOf(file: OfficePackage, main: string, kind: string, root: () => XmlElement): string {
  const known = file.first(main, kind);
  if (known) return known;
  const usual = `word/${kind}.xml`;
  const part = file.has(usual) ? file.free(`word/${kind}{n}.xml`) : usual;
  file.set(part, root(), `${WORDML}${kind}+xml`);
  file.relate(main, kind, part);
  return part;
}

/** Order of the settings, among those a file may have. */
export const SETTINGS_ORDER =
  "writeProtection view zoom removePersonalInformation mirrorMargins trackRevisions documentProtection defaultTabStop autoHyphenation evenAndOddHeaders characterSpacingControl updateFields hdrShapeDefaults footnotePr endnotePr compat docVars rsids mathPr attachedSchema themeFontLang clrSchemeMapping shapeDefaults decimalSymbol listSeparator"
    .split(" ")
    .map((name) => (name === "mathPr" ? "m:mathPr" : `w:${name}`));

const COMPATIBILITY = {
  compatibilityMode: 15,
  overrideTableStyleFontSizeAndJustification: 1,
  enableOpenTypeFeatures: 1,
  doNotFlipMirrorIndents: 1,
  differentiateMultirowTableHeaders: 1,
};

export function settingsPart(language: Language): XmlElement {
  const uri = "http://schemas.microsoft.com/office/word";
  const accents = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`w:accent${n}`, `accent${n}`]));
  const [decimal, separator] = language.startsWith("en") ? [".", ","] : [",", ";"];
  return x("w:settings", null, [
    x("w:zoom", { "w:percent": 100 }),
    x("w:defaultTabStop", { "w:val": 708 }),
    x("w:characterSpacingControl", { "w:val": "doNotCompress" }),
    x(
      "w:compat",
      null,
      Object.entries(COMPATIBILITY).map(([name, value]) =>
        x("w:compatSetting", { "w:name": name, "w:uri": uri, "w:val": value }),
      ),
    ),
    x("w:themeFontLang", { "w:val": language }),
    x("w:clrSchemeMapping", {
      "w:bg1": "light1",
      "w:t1": "dark1",
      "w:bg2": "light2",
      "w:t2": "dark2",
      ...accents,
      "w:hyperlink": "hyperlink",
      "w:followedHyperlink": "followedHyperlink",
    }),
    x("w:decimalSymbol", { "w:val": decimal }),
    x("w:listSeparator", { "w:val": separator }),
  ]);
}

/** What a reader without a font needs to choose one that looks like it. */
const FONTS: Readonly<Record<string, { panose: string; family: string; pitch: string }>> = {
  Calibri: { panose: "020F0502020204030204", family: "swiss", pitch: "variable" },
  Consolas: { panose: "020B0609020204030204", family: "modern", pitch: "fixed" },
};

export const fontsPart = (theme: Theme): XmlElement =>
  x(
    "w:fonts",
    null,
    [...new Set([theme.bodyFont, theme.headingFont, theme.monoFont])].map((name) => {
      const { panose, family, pitch } = FONTS[name] ?? {};
      return x("w:font", { "w:name": name }, [
        panose ? x("w:panose1", { "w:val": panose }) : null,
        x("w:charset", { "w:val": "00" }),
        family ? x("w:family", { "w:val": family }) : null,
        pitch ? x("w:pitch", { "w:val": pitch }) : null,
      ]);
    }),
  );
