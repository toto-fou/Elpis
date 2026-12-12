// SPDX-License-Identifier: MIT
/** apps/core/src/tools/mcp/skill-arguments-schema.ts — what the model may give to the `skill` tools; the published schemas refuse unknown arguments. */
import { choice, list, text } from "@elpis/mcp-tools";
import { z } from "zod";

const fichier = z.strictObject({ path: text(), content: text().nullable() });

export const skillSaveArgumentsSchema = z.strictObject({
  name: text(),
  description: text().nullable().default(null),
  body: text().nullable().default(null),
  tags: list(text()).nullable().default(null),
  domain: text().nullable().default(null),
  files: list(fichier).nullable().default(null),
  mode: choice("create", "update", "restore").default("create"),
});

export const skillDeleteArgumentsSchema = z.strictObject({ name: text() });

export const skillGetArgumentsSchema = z.strictObject({ name: text() });

export const skillReadFileArgumentsSchema = z.strictObject({ name: text(), path: text() });
