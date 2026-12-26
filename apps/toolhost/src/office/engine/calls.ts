// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/engine/calls.ts — what a call of the Office engine is, and what each one does. */
import {
  createDeck,
  createDocument,
  createWorkbook,
  editDeck,
  editDocument,
  editWorkbook,
  numberContents,
  readDeck,
  readDocument,
  readWorkbook,
  toPdf,
} from "@elpis/office";
import type { Context, Fields, Notes } from "@elpis/office";

/** What to do, with which arguments, on the bytes of which file. */
export interface EngineCall {
  readonly tool: EngineTool;
  readonly given: Fields;
  readonly file?: Uint8Array;
  /** The file is written under a plain name (.docx, .pptx, .xlsx). */
  readonly plain: boolean;
  /** Folder of the charts of the account. */
  readonly charts: string;
}

/** What comes out of it: an answer for the model, and a file unless it was only read. */
export interface Made {
  readonly answer: Fields;
  readonly bytes?: Uint8Array;
}

/** A document written, the pages of its table of contents counted. */
const numbered = async (
  { answer, bytes }: { answer: Fields; bytes: Uint8Array },
  { now }: Context,
  notes: Notes,
): Promise<Made> => ({ answer, bytes: await numberContents(bytes, now, notes) });

type Tool = (call: EngineCall, context: Context, notes: Notes) => Made | Promise<Made>;

const fileOf = ({ tool, file }: EngineCall): Uint8Array => {
  if (file === undefined) throw new Error(`${tool} needs the bytes of a file`);
  return file;
};

export const CALLS = {
  docx_create: async ({ given }, context, notes) =>
    numbered(await createDocument(given, context, notes), context, notes),
  docx_read: (call) => ({ answer: readDocument(fileOf(call), call.given) }),
  docx_edit: async (call, context, notes) =>
    numbered(await editDocument(fileOf(call), call.given, context, notes), context, notes),
  pptx_create: ({ given }, context, notes) => createDeck(given, context, notes),
  pptx_read: (call) => ({ answer: readDeck(fileOf(call), call.given) }),
  pptx_edit: (call, context, notes) => editDeck(fileOf(call), call.given, context, notes),
  xlsx_create: ({ given }, context, notes) => createWorkbook(given, context, notes),
  xlsx_read: (call, { now }) => ({ answer: readWorkbook(fileOf(call), call.given, now) }),
  xlsx_edit: (call, context, notes) => editWorkbook(fileOf(call), call.given, context, notes),
  /** Its pages; `cells`: how many of a workbook to show, where a larger one is refused otherwise. */
  pdf: async (call, { now }, notes) => {
    const cells = call.given["cells"] as number | undefined;
    const { pdf, pages, isCut, lacks } = await toPdf(fileOf(call), now, cells);
    for (const lack of lacks) notes.warn(lack);
    return { answer: { pages, cut: isCut }, bytes: pdf };
  },
} satisfies Record<string, Tool>;

export type EngineTool = keyof typeof CALLS;
