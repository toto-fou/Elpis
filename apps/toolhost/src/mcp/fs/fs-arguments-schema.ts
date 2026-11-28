// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/fs/fs-arguments-schema.ts — what each tool of the `fs` family accepts from the model, as `fs.golden.json` publishes it; the handlers receive the parsed values. */
import { boolean, choice, forwarded, integer, list, map, text } from "@elpis/mcp-tools";
import { z } from "zod";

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

export const editFileArgumentsSchema = z.strictObject({
  path: text(),
  action: choice(
    "str_replace",
    "str_replace_ctx",
    "regex",
    "insert",
    "delete",
    "replace",
    "anchor",
    "indent",
    "multi",
  ),
  old_str: text().default(""),
  new_str: text().default(""),
  start_line: integer().default(0),
  end_line: integer().default(0),
  content: text().default(""),
  count: integer().nullable().default(null),
  pattern: text().default(""),
  replacement: text().default(""),
  flags: text().default(""),
  edits: list(map(forwarded())).default(() => []),
  dry_run: boolean().default(false),
  expected_sha256: text().default(""),
  anchor_str: text().default(""),
  anchor_re: text().default(""),
  position: choice("before", "after").default("after"),
  occurrence: integer().default(1),
  indent_delta: integer().default(0),
  auto_format: boolean().default(false),
  before_context: texts(),
  after_context: texts(),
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
  since: text().default(""),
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
