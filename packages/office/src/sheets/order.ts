// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/order.ts — the elements of each part of a workbook, in the order Excel reads them. */
const inOrder = (names: string): readonly string[] => names.split(" ");

export const SHEET_ORDER = inOrder(
  "sheetPr dimension sheetViews sheetFormatPr cols sheetData sheetCalcPr sheetProtection " +
    "protectedRanges scenarios autoFilter sortState dataConsolidate customSheetViews mergeCells " +
    "phoneticPr conditionalFormatting dataValidations hyperlinks printOptions pageMargins pageSetup " +
    "headerFooter rowBreaks colBreaks customProperties cellWatches ignoredErrors smartTags drawing " +
    "legacyDrawing legacyDrawingHF picture oleObjects controls webPublishItems tableParts extLst",
);
export const WORKBOOK_ORDER = inOrder(
  "fileVersion fileSharing workbookPr workbookProtection bookViews sheets functionGroups " +
    "externalReferences definedNames calcPr oleSize customWorkbookViews pivotCaches extLst",
);
export const METADATA_ORDER = inOrder(
  "metadataTypes metadataStrings mdxMetadata futureMetadata cellMetadata valueMetadata extLst",
);
export const STYLES_ORDER = inOrder(
  "numFmts fonts fills borders cellStyleXfs cellXfs cellStyles dxfs tableStyles colors extLst",
);
export const FONT_ORDER = inOrder(
  "b i strike condense extend outline shadow u vertAlign sz color name family charset scheme",
);
