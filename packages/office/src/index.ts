// SPDX-License-Identifier: MIT
/** packages/office/src/index.ts — what the engine offers: each format created, read and changed, from the arguments of a tool to the bytes of a file. */
export { createDocument } from "./documents/create";
export { editDocument } from "./documents/edit";
export { readDocument } from "./documents/read";
export type { Context, Picture, Plotter } from "./input/context";
export { OfficeError } from "./input/error";
export type { RefusalDetails } from "./input/error";
export { isEmpty, isFields, nearest, Notes, plainText } from "./input/fields";
export type { Fields } from "./input/fields";
export { OfficePackage } from "./ooxml/package";
export { numberContents } from "./pdf/contents";
export { DRAWN_BY, toPdf } from "./pdf/convert";
export { createWorkbook } from "./sheets/create";
export { BUILT_IN_CODES } from "./sheets/formulas/number-code";
export { editWorkbook } from "./sheets/edit";
export { readWorkbook } from "./sheets/read";
export { createDeck } from "./slides/create";
export { editDeck } from "./slides/edit";
export { readDeck } from "./slides/read";
