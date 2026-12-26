// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/previews/manifest-schema.ts — what the cache keeps of a preview (`manifest.json`), as this host writes it. */
import { z } from "zod";

const count = z.number().int();
const pagesSchema = z.object({ count: count.nullable(), truncated: z.boolean() });
const sheetSchema = z.object({
  name: z.string(),
  hidden: z.boolean(),
  rows: count,
  cols: count,
  chunks: count,
  complete: z.boolean(),
  truncated: z.boolean(),
  widths: z.array(count),
});
const gridSchema = z.object({ chunk: count, sheets: z.array(sheetSchema), truncated: z.boolean() });
const sourceSchema = z.object({ member: z.string(), date1904: z.boolean(), no_dim: z.boolean() });

export const manifestSchema = z.object({
  v: z.literal(1),
  key: z.string(),
  rel: z.string(),
  kind: z.string(),
  size: count,
  mtime: z.number(),
  created: z.number(),
  pages: pagesSchema.optional(),
  grid: gridSchema.optional(),
  grid_src: z.array(sourceSchema).optional(),
});

export type Manifest = z.infer<typeof manifestSchema>;
export type GridSheet = z.infer<typeof sheetSchema>;
/** Where one sheet of a workbook lives in the archive. */
export type SheetSource = z.infer<typeof sourceSchema>;
