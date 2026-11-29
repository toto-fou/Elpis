// SPDX-License-Identifier: MIT
/** apps/core/src/tools/mcp/skill-arguments-schema.ts — what the model may give to the `skill` tools; the published schemas refuse unknown arguments. */
import { list, text } from "@elpis/mcp-tools";
import { z } from "zod";

export const skillSaveArgumentsSchema = z.strictObject({
  name: text(),
  description: text(),
  body: text(),
  tags: list(text()).nullable().default(null),
  domain: text().nullable().default(null),
});

export const skillAddFileArgumentsSchema = z.strictObject({ name: text(), path: text(), content: text() });

export const skillGetArgumentsSchema = z.strictObject({ name: text() });

export const skillReadFileArgumentsSchema = z.strictObject({ name: text(), path: text() });
