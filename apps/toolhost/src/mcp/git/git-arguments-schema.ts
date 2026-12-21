// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/git/git-arguments-schema.ts — what the model may give to each `git` tool; the published schemas refuse unknown arguments. */
import { boolean, choice, integer, list, text } from "@elpis/mcp-tools";
import { z } from "zod";

const texts = () => list(text()).default(() => []);

export const gitQueryArgumentsSchema = z.strictObject({
  repo: text(),
  action: choice(
    "status",
    "log",
    "diff",
    "show",
    "blame",
    "branches",
    "tags",
    "remotes",
    "conflicts",
    "grep",
    "files",
    "find_text",
    "read",
    "repos",
  ),
  target: text().default(""),
  target2: text().default(""),
  pattern: text().default(""),
  max_count: integer().default(200),
  ignore_case: boolean().default(true),
  start_line: integer().default(1),
  max_lines: integer().default(200),
});
export type GitQueryArguments = z.output<typeof gitQueryArgumentsSchema>;

export const gitWriteArgumentsSchema = z.strictObject({
  repo: text(),
  action: choice("write", "replace"),
  path: text(),
  content: text().default(""),
  find: text().default(""),
  replace: text().default(""),
  regex: boolean().default(false),
  mode: choice("overwrite", "append").default("overwrite"),
  dry_run: boolean().default(false),
});
export type GitWriteArguments = z.output<typeof gitWriteArgumentsSchema>;

export const gitActionArgumentsSchema = z.strictObject({
  repo: text(),
  action: choice(
    "init",
    "clone",
    "switch",
    "stage",
    "unstage",
    "restore",
    "fetch",
    "pull",
    "stash",
    "stash_pop",
    "stash_list",
    "merge",
    "cherry_check",
  ),
  branch: text().default(""),
  paths: texts(),
  create: boolean().default(false),
  message: text().default(""),
  target: text().default(""),
  strategy: choice("ff-only", "merge", "rebase", "no-ff", "squash").default("ff-only"),
  dry_run: boolean().default(false),
});
export type GitActionArguments = z.output<typeof gitActionArgumentsSchema>;

export const gitRfArgumentsSchema = z.strictObject({
  repo: text(),
  action: choice("scan", "find", "settings"),
  subfolder: text().default(""),
  keyword_name: text().default(""),
  keywords_used: texts(),
  test_file_path: text().default(""),
  suite_doc: text().default(""),
  fuzzy: boolean().default(true),
});
export type GitRfArguments = z.output<typeof gitRfArgumentsSchema>;

export const gitInspectArgumentsSchema = z.strictObject({ repo: text() });

export const gitStartWorkArgumentsSchema = z.strictObject({
  repo: text(),
  branch_intent: text(),
  base: text().default(""),
});

export const gitCommitArgumentsSchema = z.strictObject({
  repo: text(),
  message: text(),
  scope: choice("auto", "staged", "paths").default("auto"),
  paths: texts(),
  allow_secrets: boolean().default(false),
});
export type GitCommitArguments = z.output<typeof gitCommitArgumentsSchema>;

export const gitSubmitArgumentsSchema = z.strictObject({
  repo: text(),
  title: text(),
  body: text().default(""),
  base: text().default(""),
  draft: boolean().default(true),
});

export const gitAbandonArgumentsSchema = z.strictObject({
  repo: text(),
  keep_branch: boolean().default(false),
});

export const gitCloneArgumentsSchema = z.strictObject({
  url: text(),
  into_path: text().default(""),
  branch: text().default(""),
});
export type GitCloneArguments = z.output<typeof gitCloneArgumentsSchema>;
