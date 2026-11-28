// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/office/office-arguments-schema.ts — what the model may give to each Office tool: every value goes as received to the Python worker, which reads and checks it; the published schemas refuse unknown arguments. */
import { forwarded } from "@elpis/mcp-tools";
import { z } from "zod";

/** An optional argument: absent reads as `null`, which the worker never receives. */
const optional = () => forwarded().default(null);

export const docxCreateArgumentsSchema = z.strictObject({
  path: forwarded(),
  content: forwarded(),
  title: optional(),
  subtitle: optional(),
  author: optional(),
  date: optional(),
  cover: optional(),
  toc: optional(),
  template: optional(),
  theme: optional(),
  page: optional(),
  header: optional(),
  footer: optional(),
  page_numbers: optional(),
  watermark: optional(),
  lang: optional(),
});

export const docxReadArgumentsSchema = z.strictObject({
  path: forwarded(),
  find: optional(),
  start: optional(),
  limit: optional(),
  table: optional(),
});

export const docxEditArgumentsSchema = z.strictObject({
  path: forwarded(),
  ops: forwarded(),
  save_as: optional(),
});

export const pptxCreateArgumentsSchema = z.strictObject({
  path: forwarded(),
  slides: optional(),
  title: optional(),
  author: optional(),
  theme: optional(),
  template: optional(),
  size: optional(),
  footer: optional(),
  slide_numbers: optional(),
  markdown: optional(),
  lang: optional(),
});

export const pptxReadArgumentsSchema = z.strictObject({
  path: forwarded(),
  slide: optional(),
  find: optional(),
});

export const pptxEditArgumentsSchema = z.strictObject({
  path: forwarded(),
  ops: forwarded(),
  save_as: optional(),
});

export const officeExportArgumentsSchema = z.strictObject({
  path: forwarded(),
  to: optional(),
  save_as: optional(),
});
