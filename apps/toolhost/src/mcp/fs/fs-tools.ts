// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/fs/fs-tools.ts — what the `fs` tools publish to the model: text, hints and result; their arguments are described where they are read. */
import {
  boolean,
  forwarded,
  integer,
  list,
  map,
  maybe,
  published,
  publishedTool,
  results,
  success,
  text,
} from "@elpis/mcp-tools";
import type { ToolFamily } from "@elpis/mcp-tools";
import { z } from "zod";

import {
  codeArgumentsSchema,
  editFileArgumentsSchema,
  listFilesArgumentsSchema,
  manageFilesArgumentsSchema,
  readFileArgumentsSchema,
  writeFileArgumentsSchema,
} from "./fs-arguments-schema";

const FS: ToolFamily = {
  famille: "fs",
  category: { name: "fs", label: "Files", icon: "ph-folder", color: "orange" },
};
const POLICY = { serial: true, prune: "diff", replay_safe: false };

export const readFileTool = publishedTool({
  ...FS,
  name: "read_file",
  arguments: readFileArgumentsSchema,
  description: `Smart file reader — single or batch. Auto-truncates oversized text.

Single file:
  read_file(path="src/main.py")
  read_file(path="big.log", tail=200)
  read_file(path="config.json", format="json")
  read_file(path="src/main.py", grep="def ", grep_context=2)

Batch (one call, N files):
  read_file(paths=["src/a.py", "src/b.py", "src/c.py"])
  → returns {ok, count, files: {<path>: <result_dict>, ...}}
  All other params (head, grep, max_chars, …) apply to EVERY path.
  Independent failures don't abort siblings. Max 20 paths per call.
  Use this whenever you'd otherwise chain ≥2 read_file calls.

Text modes (use ONE per call):
  start_line/end_line : 1-based inclusive slice
  head=N / tail=N     : first / last N lines
  grep='pat'          : regex filter within THIS file (grep_context=N for
                        surrounding lines). For cross-file search use
                        list_files(search_text=…); for structure use code().
                        The pattern is a JavaScript regular expression; \`\\w \\W \\b \\B\` count letters and digits of any script;
                        the Python spellings (?P<name>…), \\A, \\Z and a leading (?i)/(?m)/(?s) are accepted.
  line_ranges=[[s,e],...] : multi-span read in one call
  format='json'|'yaml': validate + pretty-print structured data

Auto-truncation:
  When NO explicit mode is set and the file body exceeds max_chars
  (default 20_000), the response is automatically a head+tail preview
  (format="auto_truncated") with a hint listing the ways to drill down.
  Pass max_chars=<huge> to force the full content.

Binary modes:
  offset/length       : read byte range (returned as base64)
  (huge bin, no args) : hexdump preview of first 512 bytes

Options:
  with_line_numbers   : ON BY DEFAULT — each line is prefixed \`number<TAB>\`.
                        NEVER include these prefixes in str_replace's
                        old_str/new_str (everything after the tab is the real
                        content). Pass with_line_numbers=false for raw text
                        (e.g. before copying a whole block verbatim).
  as_base64           : force base64 even for text (safe embedding)
  encoding            : override encoding detection

Always returns: sha256, mime, size, type, encoding (text), total_lines (text).
Use the returned sha256 as \`expected_sha256\` in edit_file/write_file for
race-free edits — the success returns also expose \`next_expected_sha256\`.`,
  hints: ["readOnly", "idempotent"],
  result: results(
    success("Result of read_file in batch mode (paths=[...]).", {
      action: published({ const: "batch_read", default: "batch_read", type: "string" }, text()),
      count: integer().describe("Number of paths requested."),
      succeeded: integer().describe("Number of reads that returned ok=true."),
      failed: integer().describe("Number of reads that returned ok=false."),
      files: map(map(forwarded())).describe("Per-path result dict (success OR error envelope)."),
    }),
    success("Result of read_file in single-file mode.", {
      path: text().describe("Absolute host path read."),
      rel_path: maybe(text(), "Path relative to sandbox root."),
      content: maybe(text(), "Decoded text content (None for binary/auto_truncated/error)."),
      encoding: maybe(text(), "Encoding used for text decode."),
      mime: maybe(text(), "Best-effort MIME type."),
      size: maybe(integer(), "File size in bytes."),
      type: maybe(text(), "One of: file | dir | symlink."),
      sha256: maybe(text(), "SHA-256 of full file content."),
      total_lines: maybe(integer(), "Total line count (text files)."),
      format: maybe(
        text(),
        "Output format: auto_truncated | head | tail | grep | range | summary | binary | json | yaml | b64.",
      ),
      truncated: maybe(boolean(), "True iff content was truncated to fit max_chars."),
      base64: maybe(text(), "Base64-encoded bytes (binary / as_base64=True)."),
      next_expected_sha256: maybe(
        text(),
        "Use as expected_sha256 on the next edit_file/write_file for race-free updates.",
      ),
    }),
  ),
});

export const writeFileTool = publishedTool({
  ...FS,
  name: "write_file",
  arguments: writeFileArgumentsSchema,
  description: `Write a file atomically. Modes: write|append|b64.
Parent dirs are created automatically; for an EMPTY dir use
manage_files(action='mkdir').

Safety:
  expected_sha256 : if set AND file exists, fail on hash mismatch (optimistic lock).
                     Use empty string for 'create new / accept any existing'.
  backup=True     : copy existing file to <path>.bak before writing.
  dry_run=True    : compute what would happen (bytes, sha, diff) without writing.

On success, the result includes \`next_expected_sha256\` — pass it as
\`expected_sha256\` on your NEXT edit/write to this file to detect
concurrent modifications.

For surgical edits on large files, prefer edit_file.`,
  hints: ["idempotent"],
  policy: POLICY,
  result: results(
    success("Result of write_file (write/append/mkdir/b64).", {
      path: text().describe("Absolute host path written."),
      action: text().describe("write | append | mkdir | b64_write | noop."),
      bytes: maybe(integer(), "Final file size in bytes (write/append/b64)."),
      old_sha256: maybe(text(), "SHA-256 BEFORE write (empty if new file)."),
      new_sha256: maybe(text(), "SHA-256 AFTER write."),
      next_expected_sha256: maybe(text(), "Use as expected_sha256 on the NEXT edit/write to this file."),
      lines_added: maybe(integer(), "Number of new lines vs. prior content."),
      lines_removed: maybe(integer(), "Number of removed lines vs. prior content."),
      unchanged: maybe(boolean(), "True iff the new content equals the prior content (action=noop)."),
      note: maybe(text(), "Human-readable hint (esp. on noop)."),
      dry_run: maybe(boolean(), "True iff dry_run=True was passed."),
      bytes_before: maybe(integer(), "File size BEFORE write (dry_run only)."),
      bytes_after: maybe(integer(), "File size that WOULD result (dry_run only)."),
      would_create: maybe(boolean(), "mkdir dry_run: whether the dir would be newly created."),
    }),
  ),
});

export const editFileTool = publishedTool({
  ...FS,
  name: "edit_file",
  arguments: editFileArgumentsSchema,
  description: `Surgical file editor — precise changes without rewriting the whole file.

Actions:
  str_replace     : replace \`old_str\` by \`new_str\`. count=1 (default) / -1 (all).
                    Fails if old_str is ambiguous in the file.
  str_replace_ctx : replace \`old_str\` disambiguated by surrounding context lines.
                    Use when old_str alone matches multiple places. Provide
                    before_context=[...] and/or after_context=[...] (whitespace
                    is normalized for the context match; old_str itself is
                    matched verbatim). Example:
                      edit_file('str_replace_ctx',
                        old_str='return None',
                        new_str='return result',
                        before_context=['result = process(data)'],
                        after_context=['except ValueError:'])
  regex           : replace \`pattern\` by \`replacement\` — ALL matches by default
                    (count=N limits to the first N). flags: 'i','m','s'.
                    \`pattern\` and \`anchor_re\` are each a JavaScript regular expression; \`\\w \\W \\b \\B\` count letters and digits of any script;
                    the Python spellings (?P<name>…), \\A, \\Z and a leading (?i)/(?m)/(?s) are accepted.
                    In \`replacement\`, $ is always a literal dollar, \\1, \\g<name> and \\g<0> are the group references,
                    and \\n \\t \\r \\\\ are the only other escapes.
  insert      : insert \`content\` at \`start_line\` (1-based). 0=prepend, -1=append.
  delete      : remove lines start_line..end_line (1-based inclusive).
  replace     : replace lines start_line..end_line with \`content\`.
  anchor      : insert \`content\` before/after a regex or string anchor.
                 Stable across previous edits (NO line numbers needed) — use this
                 instead of \`insert\` when you want robustness against shifts.
                 Params: anchor_str OR anchor_re, position='after'|'before',
                         occurrence=N (1-based, default 1), content=text.
                 Example: add an import after the last existing import →
                   anchor_re='^from .+ import', position='after', occurrence=-1
                   (-1 = last match — see below).
  indent      : re-indent lines start_line..end_line by \`indent_delta\` spaces.
                 Positive=add, negative=remove (fails if not enough leading
                 spaces — never silently corrupts).
                 Useful after wrapping a block in \`if\`/\`for\`/\`try\`.
  multi       : apply \`edits=[{action:..., ...}, ...]\` atomically.
                 Line numbers refer to the file as READ (before the batch):
                 line edits are applied bottom-up, then content edits
                 (str_replace, regex, anchor…) in the given order.
                 If any edit fails, the file is NOT written.

Auto-formatting:
  auto_format=True : after the edit, run \`black\` (.py), \`prettier\` (.js/.ts/
                      .json/.md), \`shfmt\` (.sh) or \`yamlfmt\` (.yaml) over the
                      result if the binary is installed. Skipped silently
                      otherwise. Avoids formatter-only diffs at commit time.

Safety:
  expected_sha256 : fail if file hash differs (optimistic lock).
  dry_run=True    : compute diff only, don't write.

Returns: diff (unified), old_sha256, new_sha256, bytes_before/after, lines_before/after.
For multi: returns \`applied=[{action, ...info}]\` with each edit's result.`,
  hints: ["idempotent"],
  policy: POLICY,
  result: results(
    success(
      "Result of edit_file (str_replace / regex / insert / delete / replace / anchor / indent / multi).",
      {
        path: text().describe("Absolute host path edited."),
        action: text().describe("Edit action that was applied."),
        dry_run: boolean().default(false).describe("True iff dry_run=True."),
        diff: maybe(text(), "Unified diff (truncated to fit budget)."),
        old_sha256: maybe(text(), "SHA-256 BEFORE edit."),
        new_sha256: maybe(text(), "SHA-256 AFTER edit."),
        next_expected_sha256: maybe(text(), "Use as expected_sha256 on the NEXT edit to this file."),
        bytes_before: maybe(integer(), "File size BEFORE."),
        bytes_after: maybe(integer(), "File size AFTER."),
        lines_before: maybe(integer(), "Line count BEFORE."),
        lines_after: maybe(integer(), "Line count AFTER."),
        lines_added: maybe(integer(), "Lines added by the edit."),
        lines_removed: maybe(integer(), "Lines removed by the edit."),
        applied: maybe(list(map(forwarded())), "Per-edit info (action=multi)."),
        formatter: maybe(text(), "Formatter name if auto_format ran."),
        unchanged: maybe(boolean(), "True iff the edit produced no net change."),
        note: maybe(text(), "Human-readable hint (esp. on unchanged)."),
      },
    ),
  ),
});

export const listFilesTool = publishedTool({
  ...FS,
  name: "list_files",
  arguments: listFilesArgumentsSchema,
  description: `List directory / find by glob / grep file contents / stat one path.

Modes:
  (default)           : list children. recursive=True walks subdirs.
  pattern='*.py'      : glob filter (applies on relative path).
  search_text='foo'   : grep text across files (always recursive under path).
                        With path=<file>, greps inside that single file.
  path=<FILE>         : metadata for that file (size, mtime, mime, encoding,
                        text/binary; sha256 with details=True).

Time filter:
  since='1h'|'7d'|'30m'|'2025-01-01'|<epoch>  : keep only files modified
    after that time. Useful for "what changed recently". Skipped silently
    if the value can't be parsed.

Annotation:
  include_git_status=True : annotate each file with its git porcelain status
    code (e.g. ' M', '??', 'A '). Only adds entries for files actually
    tracked or modified — clean files have no status field. Requires
    \`details=True\` to be visible (status is added to per-item dicts).
    If no status could be read (not a repo, repo refused, git unavailable),
    \`git_status_error\` says why: the empty map then means nothing.

Options:
  exclude=['node_modules','.git','*.pyc']  : skip matching paths/names.
  sort_by='name'|'size'|'mtime'            : sort direction (asc by name, desc by size/mtime).
  include_hidden=True                      : show dotfiles.
  summary=True                             : add counts/total size/file-type breakdown.
  cursor='<opaque>'                        : resume from previous truncated call.
  details=True                             : include size/mtime/mode per item.

Returns cursor for pagination when truncated. Pass it back to continue.`,
  hints: ["readOnly", "idempotent"],
  result: results(
    success("Result of list_files.", {
      path: text().describe("Listed directory (absolute host)."),
      items: list(forwarded())
        .optional()
        .describe("Listed entries: relative paths (str), or per-file stat dicts when details=True."),
      count: integer().default(0).describe("Number of entries returned."),
      truncated: maybe(boolean(), "True iff capped at MAX_LIST."),
    }),
  ),
});

export const manageFilesTool = publishedTool({
  ...FS,
  name: "manage_files",
  arguments: manageFilesArgumentsSchema,
  description: `File operations. Actions: copy|move|delete|chmod|mkdir|batch_delete.

  copy / move   : requires path + dest. overwrite=False fails if dest exists.
  delete        : requires path. recursive=True for dirs.
  chmod         : requires path. Makes the path executable, cross-UID (host +
                  container can both run/edit it).
  mkdir         : requires path. Creates the directory (and parents). No-op if it
                  already exists; errors if path is an existing file.
  batch_delete  : requires paths=[...]. All deleted atomically-ish.

Safety:
  dry_run=True  : preview what would be done without touching the filesystem.
                  (recommended on delete / batch_delete).`,
  hints: ["destructive"],
  policy: { serial: true, replay_safe: false },
  result: results(
    success("Result of manage_files (copy/move/delete/chmod/mkdir/batch_delete).", {
      action: text().describe("copy | move | delete | chmod | mkdir | batch_delete."),
      path: maybe(text(), "Operated path (single-target actions)."),
      src: maybe(text(), "Source (copy/move)."),
      dest: maybe(text(), "Destination (copy/move)."),
      mode: maybe(text(), "New octal mode (chmod)."),
      deleted: maybe(list(text()), "Deleted paths (batch_delete)."),
      count: maybe(integer(), "Number of items operated on."),
      dry_run: maybe(boolean(), "True iff dry_run=True."),
      plan: maybe(list(map(forwarded())), "Planned actions (dry_run batch_delete)."),
      created: maybe(
        boolean(),
        "mkdir: True iff the directory was newly created (False if it already existed).",
      ),
      would_create: maybe(boolean(), "mkdir dry_run: whether the directory would be newly created."),
    }),
  ),
});

export const codeTool = publishedTool({
  ...FS,
  name: "code",
  arguments: codeArgumentsSchema,
  description: `Code intelligence — structure & navigation without reading whole files.

Actions:
  outline    : hierarchical structure of a file (path=… or paths=[…] batch).
               Languages: Python (AST-precise), JS/TS, Robot Framework,
               Bash, YAML/Ansible, JSON, Markdown. max_depth=N (default 4).
  symbols    : FLAT list of symbols defined in \`path\` ({kind,name,line}).
  definition : where \`symbol\` is DEFINED, under \`scope\` (default: sandbox
               root), filtered by include_glob='*.py' / exclude=[...].
  references : every line containing \`symbol\` as a word (same filters).

Examples:
  code(action='outline', path='src/app.py')
  code(action='definition', symbol='handle_request', include_glob='*.py')
  code(action='references', symbol='LLM_SEMAPHORE', scope='llm_core/')

Returns: outline → {language, outline, summary} ; symbols → {matches} ;
definition/references → {count, matches:[{file,line,…}], truncated}.`,
  hints: ["readOnly", "idempotent"],
  result: results(
    success("Result of code_outline.", {
      path: maybe(text(), "Single file path."),
      outline: maybe(
        list(
          z
            .looseObject({
              kind: text().describe("function | class | method | const | import …"),
              name: text(),
              line: integer().describe("1-based line where the symbol starts."),
            })
            .describe("One symbol in a code_outline result."),
        ),
        "Flat list of symbols.",
      ),
      files: maybe(map(forwarded()), "Per-path outline (batch mode)."),
      language: maybe(text(), "Detected language (py/js/ts/robot/sh/yaml/json/md)."),
    }),
    success("Result of code_navigate.", {
      matches: list(map(forwarded())).optional().describe("Hits with {path, line, kind, name, preview}."),
      count: integer().default(0).describe("Number of hits returned."),
      truncated: maybe(boolean(), "True iff capped."),
    }),
  ),
});
