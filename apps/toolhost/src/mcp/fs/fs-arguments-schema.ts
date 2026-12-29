// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/fs/fs-arguments-schema.ts — what each tool of the `fs` family accepts from the model, and publishes to it; the handlers receive the parsed values. */
import { trimWhiteSpace } from "@elpis/common";
import { boolean, choice, forwarded, integer, list, published, text } from "@elpis/mcp-tools";
import { z } from "zod";

import { parseSince, SINCE_FORMS } from "./since";

const texts = () => list(text()).default(() => []);

export const readFileArgumentsSchema = z.strictObject({
  path: text().default(""),
  paths: texts(),
  max_chars: integer().default(20_000),
  start_line: integer().default(0),
  end_line: integer().default(0),
  head: integer().default(0),
  tail: integer().default(0),
  grep: text().default(""),
  grep_context: integer().default(0),
  ignore_case: boolean().default(true),
  with_line_numbers: boolean().default(true),
  line_ranges: list(list(integer())).default(() => []),
  offset: integer().default(0),
  length: integer().default(0),
  encoding: text().default(""),
  format: choice("", "json", "yaml").default(""),
  as_base64: boolean().default(false),
});
export type ReadFileArguments = z.output<typeof readFileArgumentsSchema>;

export const writeFileArgumentsSchema = z.strictObject({
  path: text(),
  content: text().default(""),
  mode: choice("write", "append", "b64").default("write"),
  b64: text().default(""),
  encoding: text().default("utf-8"),
  expected_sha256: text().default(""),
  backup: boolean().default(false),
  dry_run: boolean().default(false),
});
export type WriteFileArguments = z.output<typeof writeFileArgumentsSchema>;

/** The actions of one edit; `multi` runs a list of them. */
const EDIT_ACTIONS = [
  "str_replace",
  "str_replace_ctx",
  "regex",
  "insert",
  "delete",
  "replace",
  "anchor",
  "indent",
] as const;

/** One of `values` in any case, surrounding white space ignored: how `edit_file` reads `action` and `position`. */
function foldedChoice<const V extends readonly string[]>(...values: V) {
  const expected = `one of ${values.map((v) => JSON.stringify(v)).join(", ")}`;
  const schema = forwarded().transform((v, ctx) => {
    const folded = typeof v === "string" ? trimWhiteSpace(v).toLowerCase() : null;
    const found = values.find((c): c is V[number] => c === folded);
    if (found !== undefined) return found;
    ctx.addIssue({ code: "custom", message: expected, params: { received: v } });
    return z.NEVER;
  });
  return published({ enum: values, type: "string" }, schema);
}

/** The fields of one edit, read the same way at the top level of `edit_file` and in each item of `edits`. */
const editFields = {
  old_str: text(),
  new_str: text(),
  start_line: integer(),
  end_line: integer(),
  content: text(),
  count: integer().nullable(),
  pattern: text(),
  replacement: text(),
  flags: text(),
  anchor_str: text(),
  anchor_re: text(),
  position: foldedChoice("before", "after"),
  occurrence: integer(),
  indent_delta: integer(),
  before_context: list(text()),
  after_context: list(text()),
};

/** One item of `edits`: an absent field takes the default of the item's action; keys an edit does not read are dropped, as the published schema allows them. */
const editSchema = z.object({
  action: foldedChoice(...EDIT_ACTIONS),
  ...z.object(editFields).partial().shape,
});
export type Edit = z.output<typeof editSchema>;

export const editFileArgumentsSchema = z.strictObject({
  path: text(),
  action: foldedChoice(...EDIT_ACTIONS, "multi"),
  old_str: editFields.old_str.default(""),
  new_str: editFields.new_str.default(""),
  start_line: editFields.start_line.default(0),
  end_line: editFields.end_line.default(0),
  content: editFields.content.default(""),
  count: editFields.count.default(null),
  pattern: editFields.pattern.default(""),
  replacement: editFields.replacement.default(""),
  flags: editFields.flags.default(""),
  edits: list(published({ additionalProperties: true, type: "object" }, editSchema)).default(() => []),
  dry_run: boolean().default(false),
  expected_sha256: text().default(""),
  anchor_str: editFields.anchor_str.default(""),
  anchor_re: editFields.anchor_re.default(""),
  position: editFields.position.default("after"),
  occurrence: editFields.occurrence.default(1),
  indent_delta: editFields.indent_delta.default(0),
  auto_format: boolean().default(false),
  before_context: editFields.before_context.default(() => []),
  after_context: editFields.after_context.default(() => []),
});
export type EditFileArguments = z.output<typeof editFileArgumentsSchema>;

export const listFilesArgumentsSchema = z.strictObject({
  path: text().default("."),
  pattern: text().default(""),
  search_text: text().default(""),
  recursive: boolean().default(false),
  ignore_case: boolean().default(true),
  max_results: integer().default(200),
  details: boolean().default(false),
  exclude: texts(),
  sort_by: choice("name", "size", "mtime").default("name"),
  include_hidden: boolean().default(false),
  summary: boolean().default(false),
  cursor: text().default(""),
  since: text()
    .default("")
    .superRefine((v, ctx) => {
      if (v && parseSince(v) === null)
        ctx.addIssue({ code: "custom", message: SINCE_FORMS, params: { received: v } });
    }),
  include_git_status: boolean().default(false),
});
export type ListFilesArguments = z.output<typeof listFilesArgumentsSchema>;

export const manageFilesArgumentsSchema = z.strictObject({
  action: choice("copy", "move", "delete", "chmod", "mkdir", "batch_delete"),
  path: text().default(""),
  dest: text().default(""),
  recursive: boolean().default(false),
  paths: texts(),
  overwrite: boolean().default(true),
  dry_run: boolean().default(false),
});
export type ManageFilesArguments = z.output<typeof manageFilesArgumentsSchema>;

export const codeArgumentsSchema = z.strictObject({
  action: choice("outline", "symbols", "definition", "references"),
  path: text().default(""),
  paths: texts(),
  symbol: text().default(""),
  scope: text().default(""),
  include_glob: text().default(""),
  exclude: texts(),
  max_depth: integer().default(4),
  max_results: integer().default(200),
  recursive: boolean().default(true),
});
export type CodeArguments = z.output<typeof codeArgumentsSchema>;
