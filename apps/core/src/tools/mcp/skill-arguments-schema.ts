// SPDX-License-Identifier: MIT
/** apps/core/src/tools/mcp/skill-arguments-schema.ts — what the model may give to the `skill` tools; the published schemas refuse unknown arguments. */
import { choice, list, maybe, text } from "@elpis/mcp-tools";
import { z } from "zod";

const fichier = z.strictObject({
  path: text().describe("Path relative to the skill folder, e.g. 'scripts/run.sh'."),
  content: text().nullable().describe("File text; null removes the file."),
});

export const skillSaveArgumentsSchema = z.strictObject({
  name: text().describe(
    "Kebab-case name, e.g. 'deploy-staging'; for update or restore, the name from the index.",
  ),
  description: maybe(
    text(),
    "One sentence: what the skill does and when to use it (at most 1024 characters, no < or >). Required to create.",
  ),
  body: maybe(
    text(),
    "The procedure in Markdown: concrete steps, exact commands, real paths. Required to create.",
  ),
  tags: maybe(list(text()), "Extra keywords."),
  domain: maybe(text(), "Domain grouping the skill in the index, e.g. 'jenkins'."),
  files: maybe(list(fichier), "Bundled files to write or remove."),
  mode: choice("create", "update", "restore").default("create").describe("create | update | restore"),
});

export const skillDeleteArgumentsSchema = z.strictObject({
  name: text().describe("Skill name as in the skills index; a sub-skill by its id 'package/sub'."),
});

export const skillGetArgumentsSchema = z.strictObject({
  name: text().describe("Skill name as in the skills index; a sub-skill by its id 'package/sub'."),
});

export const skillReadFileArgumentsSchema = z.strictObject({
  name: text().describe("Skill name as in the skills index; a sub-skill by its id 'package/sub'."),
  path: text().describe("Path from the skill's `files`, e.g. 'references/notes.md'."),
});
