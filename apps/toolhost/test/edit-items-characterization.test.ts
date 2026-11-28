// SPDX-License-Identifier: MIT
/** apps/toolhost/test/edit-items-characterization.test.ts — what the model reads back from edit_file for each field of one edit, sent in an item of `edits` (action "multi") and as a single edit: per field, form → outcome; then whole batches (order, overlaps, CRLF files, ignored keys). Real sandbox agent without a container, dry runs on a temporary folder. */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { AgentClient } from "@elpis/fichiers";
import { contenuElide, ouvrirEnMemoire, ServeurOutils } from "@elpis/mcp-tools";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { BacTest, dossierTemporaire, PYTHON } from "@elpis/fichiers/test";
import { Espace, installerFabriqueEspace } from "../src/mcp/espace";
import { outilsFs } from "../src/mcp/fs/famille";

/** An expected outcome: its text, the text pinned for another value of the same field, or the argument refusal naming the field (`at`: the index inside a list field). */
type Expected = string | { readonly same: unknown } | { readonly typed: string; readonly at?: number };

interface FieldCase {
  /** The edit's action; empty for the `action` field itself. */
  readonly action: string;
  /** The other fields of the edit. */
  readonly base: Dict;
  /** Values whose outcome is written out: value, in an item, in a single edit. */
  readonly refs: readonly (readonly [unknown, string, string])[];
  /** Other forms: form, in an item, in a single edit. */
  readonly rows: readonly (readonly [unknown, Expected, Expected])[];
}

const same = (value: unknown): Expected => ({ same: value });
const typed = (expected: string, at?: number): Expected =>
  at === undefined ? { typed: expected } : { typed: expected, at };
const crash = (text: string): string => `unexpected | unexpected: ${text}`;
const intArgument = (type: string): string =>
  crash(`int() argument must be a string, a bytes-like object or a real number, not '${type}'`);
const failed = (code: string, text: string): string =>
  `${code} | edit #1 (index 0) failed: ${text} | fix: All edits aborted; file unchanged. Fix the failing edit and retry. | {"failed_index":0,"applied_so_far":[]}`;
const unknownAction = (action: string): string =>
  failed(
    "unknown_action",
    `unknown action '${action}' — use str_replace|regex|insert|delete|replace|anchor|indent`,
  );
const invalidLiteral = (text: string): string =>
  failed("invalid_integer", `invalid literal for int() with base 10: '${text}'`);
const badPosition = failed("invalid_position", "anchor: position must be 'before' or 'after'");
const ACTIONS =
  'one of "str_replace", "str_replace_ctx", "regex", "insert", "delete", "replace", "anchor", "indent", "multi"';
const POSITIONS = 'one of "before", "after"';

/** Both files hold five lines; `w.txt` ends them with CRLF. */
const FILES: Readonly<Record<string, string>> = {
  "e.txt": "a\na\nb\nc\nd\n",
  "w.txt": "a\r\na\r\nb\r\nc\r\nd\r\n",
};

let root = "";
let cleanup: () => void = () => undefined;
let sandbox: BacTest;
let client: Client;
let close: () => Promise<void> = async () => undefined;

beforeAll(async () => {
  if (!PYTHON) return;
  [root, cleanup] = dossierTemporaire("elpis-edit-items-");
  sandbox = new BacTest(root, "alice");
  vi.stubEnv("APP_FILE_HISTORY_DIR", path.join(root, "fh"));
  vi.stubEnv("FSTOOLS_FLOCK", "0");
  installerFabriqueEspace(async () => new Espace(sandbox.sandboxPath, 7, new AgentClient(sandbox)));
  for (const [name, text] of Object.entries(FILES)) writeFileSync(path.join(sandbox.sandboxPath, name), text);
  const server = new ServeurOutils({ limiteDebit: null, limiteConcurrence: null });
  server.enregistrerFamille("fs", outilsFs());
  const connection = await ouvrirEnMemoire(server, { famille: "fs" });
  client = new Client({ name: "test", version: "1" });
  await client.connect(connection.transport);
  close = () => connection.fermer();
});

afterAll(async () => {
  if (!PYTHON) return;
  await close();
  installerFabriqueEspace(null);
  vi.unstubAllEnvs();
  await sandbox.arreter();
  cleanup();
});

/** One dry-run call: `<error> | <message>[ | fix: <fix>][ | <other keys>]`, or `ok | <applied> | <changed lines> | <digest of the whole result>`. */
async function outcome(args: Dict): Promise<string> {
  const reply = (await client.callTool({
    name: "edit_file",
    arguments: { ...args, dry_run: true },
    _meta: { username: "alice", user_id: "7" },
  })) as Dict;
  const structured = reply["structuredContent"] as Dict | undefined;
  const text = ((reply["content"] as Dict[])[0]?.["text"] as string | undefined) ?? "{}";
  const r = (structured?.["result"] as Dict | undefined) ?? (JSON.parse(text) as Dict);
  if (r["ok"] === true) {
    const changed = String(r["diff"])
      .split("\n")
      .filter((l) => /^[-+](?![-+]{2} )/u.test(l))
      .join(" ");
    const digest = createHash("sha256").update(JSON.stringify(r)).digest("hex").slice(0, 10);
    return `ok | ${JSON.stringify(r["applied"])} | ${changed} | ${digest}`;
  }
  const { ok: _ok, error, message, fix, ...rest } = r;
  const hint = fix === undefined ? "" : ` | fix: ${String(fix)}`;
  const extra = Object.keys(rest).length > 0 ? ` | ${JSON.stringify(rest)}` : "";
  return `${String(error)} | ${String(message)}${hint}${extra}`;
}

/** The outcome in an item of `edits` and in a single edit, for `field` given `value`. */
async function both(field: string, c: FieldCase, value: unknown): Promise<[string, string]> {
  const edit =
    field === "action" ? { ...c.base, action: value } : { ...c.base, action: c.action, [field]: value };
  return [
    await outcome({ path: "e.txt", action: "multi", edits: [edit] }),
    await outcome({ path: "e.txt", ...edit }),
  ];
}

function resolve(field: string, c: FieldCase, form: unknown, column: 1 | 2, e: Expected): string {
  if (typeof e === "string") return e;
  if ("same" in e) {
    const ref = c.refs.find(([v]) => JSON.stringify(v) === JSON.stringify(e.same));
    if (ref === undefined) throw new Error(`${field}: no reference value ${JSON.stringify(e.same)}`);
    return ref[column];
  }
  const at = e.at === undefined ? "" : `.${e.at}`;
  const received: unknown = e.at === undefined ? form : Array.isArray(form) ? form[e.at] : undefined;
  const name = column === 1 ? `edits.0.${field}${at}` : `${field}${at}`;
  return `invalid_argument | edit_file: ${name}: expected ${e.typed}, got ${JSON.stringify(received)} | fix: Call edit_file again with these arguments corrected.`;
}

const FIELDS: Readonly<Record<string, FieldCase>> = {
  action: {
    action: "",
    base: { old_str: "b", new_str: "B" },
    refs: [
      [
        "str_replace",
        'ok | [{"index":0,"action":"str_replace","replacements":1}] | -b +B | 1990f15375',
        'ok | [{"action":"str_replace","replacements":1}] | -b +B | 26138e0249',
      ],
    ],
    rows: [
      ["  STR_REPLACE ", same("str_replace"), typed(ACTIONS)],
      ["Str_Replace", same("str_replace"), typed(ACTIONS)],
      [
        "multi",
        unknownAction("multi"),
        "edits_required | A non-empty edits list is required. | fix: Pass edits=[{action:...}, ...]",
      ],
      ["frobnicate", unknownAction("frobnicate"), typed(ACTIONS)],
      [["str_replace"], crash("'list' object has no attribute 'strip'"), typed(ACTIONS)],
      [5, crash("'int' object has no attribute 'strip'"), typed(ACTIONS)],
      [-1, crash("'int' object has no attribute 'strip'"), typed(ACTIONS)],
      [0, unknownAction(""), typed(ACTIONS)],
      [1.5, crash("'float' object has no attribute 'strip'"), typed(ACTIONS)],
      [true, crash("'bool' object has no attribute 'strip'"), typed(ACTIONS)],
      [false, unknownAction(""), typed(ACTIONS)],
      [null, unknownAction(""), typed(ACTIONS)],
      [[1], crash("'list' object has no attribute 'strip'"), typed(ACTIONS)],
      [{ a: 1 }, crash("'dict' object has no attribute 'strip'"), typed(ACTIONS)],
      ["5", unknownAction("5"), typed(ACTIONS)],
      [" 5 ", unknownAction("5"), typed(ACTIONS)],
      ["+5", unknownAction("+5"), typed(ACTIONS)],
      ["5.0", unknownAction("5.0"), typed(ACTIONS)],
      ["1_000", unknownAction("1_000"), typed(ACTIONS)],
      ["\u0665", unknownAction("٥"), typed(ACTIONS)],
      ["", unknownAction(""), typed(ACTIONS)],
      ["abc", unknownAction("abc"), typed(ACTIONS)],
      [2 ** 64, crash("'int' object has no attribute 'strip'"), typed(ACTIONS)],
    ],
  },
  old_str: {
    action: "str_replace",
    base: { new_str: "B" },
    refs: [
      [
        "b",
        'ok | [{"index":0,"action":"str_replace","replacements":1}] | -b +B | 1990f15375',
        'ok | [{"action":"str_replace","replacements":1}] | -b +B | 26138e0249',
      ],
      [
        "abc",
        failed(
          "old_str_not_found",
          "str_replace: old_str not found — check whitespace, indentation, line endings",
        ),
        "old_str_not_found | str_replace: old_str not found — check whitespace, indentation, line endings | fix: Re-read the file — your context is stale (old_str/pattern not found).",
      ],
    ],
    rows: [
      [5, crash("old_str must be str, not int"), typed("text")],
      [-1, crash("old_str must be str, not int"), typed("text")],
      [0, crash("old_str must be str, not int"), typed("text")],
      [1.5, crash("old_str must be str, not float"), typed("text")],
      [true, crash("old_str must be str, not bool"), typed("text")],
      [false, crash("old_str must be str, not bool"), typed("text")],
      [null, crash("old_str must be str, not NoneType"), typed("text")],
      [[1], crash("old_str must be str, not list"), typed("text")],
      [{ a: 1 }, crash("old_str must be str, not dict"), typed("text")],
      ["5", same("abc"), same("abc")],
      [
        "",
        failed("old_str_required", "str_replace: old_str required"),
        "old_str_required | str_replace: old_str required",
      ],
      [2 ** 64, crash("old_str must be str, not int"), typed("text")],
    ],
  },
  new_str: {
    action: "str_replace",
    base: { old_str: "b" },
    refs: [
      [
        "B",
        'ok | [{"index":0,"action":"str_replace","replacements":1}] | -b +B | 1990f15375',
        'ok | [{"action":"str_replace","replacements":1}] | -b +B | 26138e0249',
      ],
    ],
    rows: [
      [5, crash("new_str must be str, not int"), typed("text")],
      [-1, crash("new_str must be str, not int"), typed("text")],
      [0, crash("new_str must be str, not int"), typed("text")],
      [1.5, crash("new_str must be str, not float"), typed("text")],
      [true, crash("new_str must be str, not bool"), typed("text")],
      [false, crash("new_str must be str, not bool"), typed("text")],
      [null, crash("new_str must be str, not NoneType"), typed("text")],
      [[1], crash("new_str must be str, not list"), typed("text")],
      [{ a: 1 }, crash("new_str must be str, not dict"), typed("text")],
      [
        "5",
        'ok | [{"index":0,"action":"str_replace","replacements":1}] | -b +5 | 66a46aa9ba',
        'ok | [{"action":"str_replace","replacements":1}] | -b +5 | 0680030e03',
      ],
      [
        "",
        'ok | [{"index":0,"action":"str_replace","replacements":1}] | -b + | 70f210f0d7',
        'ok | [{"action":"str_replace","replacements":1}] | -b + | 2f7b56133c',
      ],
      [2 ** 64, crash("new_str must be str, not int"), typed("text")],
    ],
  },
  count: {
    action: "str_replace",
    base: { old_str: "a", new_str: "A" },
    refs: [
      [
        1,
        'old_str_ambiguous | edit #1 (index 0) failed: str_replace: expected 1 occurrences, found 2 (lines 1, 2) — expand old_str for uniqueness or use count=-1 | fix: All edits aborted; file unchanged. Fix the failing edit and retry. | {"occurrences":[{"line":1,"text":"a"},{"line":2,"text":"a"}],"total":2,"failed_index":0,"applied_so_far":[]}',
        'old_str_ambiguous | str_replace: expected 1 occurrences, found 2 (lines 1, 2) — expand old_str for uniqueness or use count=-1 | fix: Widen old_str, or use str_replace_ctx with before_context=/after_context=. | {"occurrences":[{"line":1,"text":"a"},{"line":2,"text":"a"}],"total":2}',
      ],
      [
        5,
        'old_str_ambiguous | edit #1 (index 0) failed: str_replace: expected 5 occurrences, found 2 (lines 1, 2) — expand old_str for uniqueness or use count=-1 | fix: All edits aborted; file unchanged. Fix the failing edit and retry. | {"occurrences":[{"line":1,"text":"a"},{"line":2,"text":"a"}],"total":2,"failed_index":0,"applied_so_far":[]}',
        'old_str_ambiguous | str_replace: expected 5 occurrences, found 2 (lines 1, 2) — expand old_str for uniqueness or use count=-1 | fix: Widen old_str, or use str_replace_ctx with before_context=/after_context=. | {"occurrences":[{"line":1,"text":"a"},{"line":2,"text":"a"}],"total":2}',
      ],
      [
        -1,
        'ok | [{"index":0,"action":"str_replace","replacements":2}] | -a -a +A +A | 0b1b6a9eee',
        'ok | [{"action":"str_replace","replacements":2}] | -a -a +A +A | d3cb318b69',
      ],
      [
        0,
        'old_str_ambiguous | edit #1 (index 0) failed: str_replace: expected 0 occurrences, found 2 (lines 1, 2) — expand old_str for uniqueness or use count=-1 | fix: All edits aborted; file unchanged. Fix the failing edit and retry. | {"occurrences":[{"line":1,"text":"a"},{"line":2,"text":"a"}],"total":2,"failed_index":0,"applied_so_far":[]}',
        'old_str_ambiguous | str_replace: expected 0 occurrences, found 2 (lines 1, 2) — expand old_str for uniqueness or use count=-1 | fix: Widen old_str, or use str_replace_ctx with before_context=/after_context=. | {"occurrences":[{"line":1,"text":"a"},{"line":2,"text":"a"}],"total":2}',
      ],
    ],
    rows: [
      [2, same(-1), same(-1)],
      [1.5, same(1), typed("an integer")],
      [true, same(1), typed("an integer")],
      [false, same(0), typed("an integer")],
      [null, intArgument("NoneType"), same(1)],
      [[1], intArgument("list"), typed("an integer")],
      [{ a: 1 }, intArgument("dict"), typed("an integer")],
      ["5", same(5), same(5)],
      [" 5 ", same(5), same(5)],
      ["+5", same(5), same(5)],
      ["5.0", invalidLiteral("5.0"), same(5)],
      [
        "1_000",
        'old_str_ambiguous | edit #1 (index 0) failed: str_replace: expected 1000 occurrences, found 2 (lines 1, 2) — expand old_str for uniqueness or use count=-1 | fix: All edits aborted; file unchanged. Fix the failing edit and retry. | {"occurrences":[{"line":1,"text":"a"},{"line":2,"text":"a"}],"total":2,"failed_index":0,"applied_so_far":[]}',
        typed("an integer"),
      ],
      ["\u0665", same(5), typed("an integer")],
      ["", invalidLiteral(""), typed("an integer")],
      ["abc", invalidLiteral("abc"), typed("an integer")],
      [
        2 ** 64,
        'old_str_ambiguous | edit #1 (index 0) failed: str_replace: expected 18446744073709552000 occurrences, found 2 (lines 1, 2) — expand old_str for uniqueness or use count=-1 | fix: All edits aborted; file unchanged. Fix the failing edit and retry. | {"occurrences":[{"line":1,"text":"a"},{"line":2,"text":"a"}],"total":2,"failed_index":0,"applied_so_far":[]}',
        typed("an integer"),
      ],
    ],
  },
  start_line: {
    action: "replace",
    base: { content: "X" },
    refs: [
      [
        1,
        'ok | [{"index":0,"action":"replace","lines_replaced":1}] | -a +X | 2db83d8fd3',
        'ok | [{"action":"replace","lines_replaced":1}] | -a +X | f4afedcafc',
      ],
      [
        5,
        'ok | [{"index":0,"action":"replace","lines_replaced":1}] | -d +X | 20e526b743',
        'ok | [{"action":"replace","lines_replaced":1}] | -d +X | 769bb9707a',
      ],
      [
        0,
        failed("invalid_line", "replace: start_line required"),
        "invalid_line | replace: start_line required | fix: Use 1-based line numbers within the file.",
      ],
    ],
    rows: [
      [
        4,
        'ok | [{"index":0,"action":"replace","lines_replaced":1}] | -c +X | fdd0cce063',
        'ok | [{"action":"replace","lines_replaced":1}] | -c +X | 863b93b7be',
      ],
      [-1, same(0), same(0)],
      [1.5, same(1), typed("an integer")],
      [true, same(1), typed("an integer")],
      [false, same(0), typed("an integer")],
      [null, intArgument("NoneType"), typed("an integer")],
      [[1], intArgument("list"), typed("an integer")],
      [{ a: 1 }, intArgument("dict"), typed("an integer")],
      ["5", same(5), same(5)],
      [" 5 ", same(5), same(5)],
      ["+5", same(5), same(5)],
      ["5.0", invalidLiteral("5.0"), same(5)],
      ["1_000", failed("line_out_of_range", "replace: start_line 1000 > total 5"), typed("an integer")],
      ["\u0665", same(5), typed("an integer")],
      ["", invalidLiteral(""), typed("an integer")],
      ["abc", invalidLiteral("abc"), typed("an integer")],
      [
        2 ** 64,
        failed("line_out_of_range", "replace: start_line 18446744073709552000 > total 5"),
        typed("an integer"),
      ],
    ],
  },
  end_line: {
    action: "delete",
    base: { start_line: 2 },
    refs: [
      [
        0,
        'ok | [{"index":0,"action":"delete","lines_removed":1}] | -a | cba8ef41c2',
        'ok | [{"action":"delete","lines_removed":1}] | -a | 0fb5f662e0',
      ],
      [
        1,
        'ok | [{"index":0,"action":"delete","lines_removed":0}] |  | 5cd361870a',
        'ok | [{"action":"delete","lines_removed":0}] |  | f606a1db21',
      ],
      [
        5,
        'ok | [{"index":0,"action":"delete","lines_removed":4}] | -a -b -c -d | c69d409069',
        'ok | [{"action":"delete","lines_removed":4}] | -a -b -c -d | 2f6173c328',
      ],
      [
        -1,
        'ok | [{"index":0,"action":"delete","lines_removed":-2}] |  | dcc0f3ff2d',
        'ok | [{"action":"delete","lines_removed":-2}] |  | 23ff0a15a9',
      ],
    ],
    rows: [
      [2, same(0), same(0)],
      [
        4,
        'ok | [{"index":0,"action":"delete","lines_removed":3}] | -a -b -c | cd0a5a013d',
        'ok | [{"action":"delete","lines_removed":3}] | -a -b -c | 7a80029141',
      ],
      [1.5, same(1), typed("an integer")],
      [true, same(1), typed("an integer")],
      [false, same(0), typed("an integer")],
      [null, same(0), typed("an integer")],
      [[1], intArgument("list"), typed("an integer")],
      [{ a: 1 }, intArgument("dict"), typed("an integer")],
      ["5", same(5), same(5)],
      [" 5 ", same(5), same(5)],
      ["+5", same(5), same(5)],
      ["5.0", invalidLiteral("5.0"), same(5)],
      ["1_000", same(5), typed("an integer")],
      ["\u0665", same(5), typed("an integer")],
      ["", same(0), typed("an integer")],
      ["abc", invalidLiteral("abc"), typed("an integer")],
      [2 ** 64, same(5), typed("an integer")],
    ],
  },
  content: {
    action: "insert",
    base: { start_line: 2 },
    refs: [
      [
        "X",
        'ok | [{"index":0,"action":"insert","at":2}] | +X | fcad16cfe4',
        'ok | [{"action":"insert","at":2}] | +X | 3f941548e8',
      ],
    ],
    rows: [
      [5, crash("content must be str, not int"), typed("text")],
      [-1, crash("content must be str, not int"), typed("text")],
      [0, crash("content must be str, not int"), typed("text")],
      [1.5, crash("content must be str, not float"), typed("text")],
      [true, crash("content must be str, not bool"), typed("text")],
      [false, crash("content must be str, not bool"), typed("text")],
      [null, crash("content must be str, not NoneType"), typed("text")],
      [[1], crash("content must be str, not list"), typed("text")],
      [{ a: 1 }, crash("content must be str, not dict"), typed("text")],
      [
        "5",
        'ok | [{"index":0,"action":"insert","at":2}] | +5 | 04c80b9fc9',
        'ok | [{"action":"insert","at":2}] | +5 | 195bc299b9',
      ],
      [
        "",
        failed("content_required", "insert: content required"),
        "content_required | insert: content required",
      ],
      [2 ** 64, crash("content must be str, not int"), typed("text")],
    ],
  },
  pattern: {
    action: "regex",
    base: { replacement: "Z" },
    refs: [
      [
        "a",
        'ok | [{"index":0,"action":"regex","replacements":2}] | -a -a +Z +Z | 396e3f190f',
        'ok | [{"action":"regex","replacements":2}] | -a -a +Z +Z | b316153c7a',
      ],
      [
        "abc",
        failed("old_str_not_found", "regex: pattern matched 0 times — check pattern or flags"),
        "old_str_not_found | regex: pattern matched 0 times — check pattern or flags | fix: Re-read the file — your context is stale (old_str/pattern not found).",
      ],
    ],
    rows: [
      [5, crash("pattern must be str, not int"), typed("text")],
      [-1, crash("pattern must be str, not int"), typed("text")],
      [0, crash("pattern must be str, not int"), typed("text")],
      [1.5, crash("pattern must be str, not float"), typed("text")],
      [true, crash("pattern must be str, not bool"), typed("text")],
      [false, crash("pattern must be str, not bool"), typed("text")],
      [null, crash("pattern must be str, not NoneType"), typed("text")],
      [[1], crash("pattern must be str, not list"), typed("text")],
      [{ a: 1 }, crash("pattern must be str, not dict"), typed("text")],
      ["5", same("abc"), same("abc")],
      [
        "",
        failed("pattern_required", "regex: pattern required"),
        "pattern_required | regex: pattern required",
      ],
      [2 ** 64, crash("pattern must be str, not int"), typed("text")],
    ],
  },
  replacement: {
    action: "regex",
    base: { pattern: "b" },
    refs: [
      [
        "Z",
        'ok | [{"index":0,"action":"regex","replacements":1}] | -b +Z | 6eb71fa14a',
        'ok | [{"action":"regex","replacements":1}] | -b +Z | f6702e4e60',
      ],
    ],
    rows: [
      [5, crash("replacement must be str, not int"), typed("text")],
      [-1, crash("replacement must be str, not int"), typed("text")],
      [0, crash("replacement must be str, not int"), typed("text")],
      [1.5, crash("replacement must be str, not float"), typed("text")],
      [true, crash("replacement must be str, not bool"), typed("text")],
      [false, crash("replacement must be str, not bool"), typed("text")],
      [null, crash("replacement must be str, not NoneType"), typed("text")],
      [[1], crash("replacement must be str, not list"), typed("text")],
      [{ a: 1 }, crash("replacement must be str, not dict"), typed("text")],
      [
        "5",
        'ok | [{"index":0,"action":"regex","replacements":1}] | -b +5 | 910be78d9d',
        'ok | [{"action":"regex","replacements":1}] | -b +5 | 0c84a5ea35',
      ],
      [
        "",
        'ok | [{"index":0,"action":"regex","replacements":1}] | -b + | 982b4650d6',
        'ok | [{"action":"regex","replacements":1}] | -b + | 2760a4d4db',
      ],
      [2 ** 64, crash("replacement must be str, not int"), typed("text")],
    ],
  },
  flags: {
    action: "regex",
    base: { pattern: "B", replacement: "Z" },
    refs: [
      [
        "i",
        'ok | [{"index":0,"action":"regex","replacements":1}] | -b +Z | 6eb71fa14a',
        'ok | [{"action":"regex","replacements":1}] | -b +Z | f6702e4e60',
      ],
      [
        "",
        failed("old_str_not_found", "regex: pattern matched 0 times — check pattern or flags"),
        "old_str_not_found | regex: pattern matched 0 times — check pattern or flags | fix: Re-read the file — your context is stale (old_str/pattern not found).",
      ],
    ],
    rows: [
      ["I", same("i"), same("i")],
      ["x", same(""), same("")],
      [5, crash("'int' object has no attribute 'lower'"), typed("text")],
      [-1, crash("'int' object has no attribute 'lower'"), typed("text")],
      [0, same(""), typed("text")],
      [1.5, crash("'float' object has no attribute 'lower'"), typed("text")],
      [true, crash("'bool' object has no attribute 'lower'"), typed("text")],
      [false, same(""), typed("text")],
      [null, same(""), typed("text")],
      [[1], crash("'list' object has no attribute 'lower'"), typed("text")],
      [{ a: 1 }, crash("'dict' object has no attribute 'lower'"), typed("text")],
      ["5", same(""), same("")],
      [" 5 ", same(""), same("")],
      ["+5", same(""), same("")],
      ["5.0", same(""), same("")],
      ["1_000", same(""), same("")],
      ["\u0665", same(""), same("")],
      ["abc", same(""), same("")],
      [2 ** 64, crash("'int' object has no attribute 'lower'"), typed("text")],
    ],
  },
  anchor_str: {
    action: "anchor",
    base: { content: "X" },
    refs: [
      [
        "b",
        'ok | [{"index":0,"action":"anchor","position":"after","anchor_line":3,"occurrence":1}] | +X | 55ae845970',
        'ok | [{"action":"anchor","position":"after","anchor_line":3,"occurrence":1}] | +X | 8415c37c1b',
      ],
      [
        "abc",
        failed("old_str_not_found", "anchor: not found in file"),
        "old_str_not_found | anchor: not found in file | fix: Re-read the file — your context is stale (old_str/pattern not found).",
      ],
    ],
    rows: [
      [5, crash("anchor_str must be str, not int"), typed("text")],
      [-1, crash("anchor_str must be str, not int"), typed("text")],
      [0, crash("anchor_str must be str, not int"), typed("text")],
      [1.5, crash("anchor_str must be str, not float"), typed("text")],
      [true, crash("anchor_str must be str, not bool"), typed("text")],
      [false, crash("anchor_str must be str, not bool"), typed("text")],
      [null, crash("anchor_str must be str, not NoneType"), typed("text")],
      [[1], crash("anchor_str must be str, not list"), typed("text")],
      [{ a: 1 }, crash("anchor_str must be str, not dict"), typed("text")],
      ["5", same("abc"), same("abc")],
      [
        "",
        failed("anchor_required", "anchor: provide anchor_str or anchor_re"),
        "anchor_required | anchor: provide anchor_str or anchor_re",
      ],
      [2 ** 64, crash("anchor_str must be str, not int"), typed("text")],
    ],
  },
  anchor_re: {
    action: "anchor",
    base: { content: "X" },
    refs: [
      [
        "^c",
        'ok | [{"index":0,"action":"anchor","position":"after","anchor_line":4,"occurrence":1}] | +X | 325d6bf855',
        'ok | [{"action":"anchor","position":"after","anchor_line":4,"occurrence":1}] | +X | b2b8724681',
      ],
      [
        "abc",
        failed("old_str_not_found", "anchor: not found in file"),
        "old_str_not_found | anchor: not found in file | fix: Re-read the file — your context is stale (old_str/pattern not found).",
      ],
    ],
    rows: [
      [5, crash("anchor_re must be str, not int"), typed("text")],
      [-1, crash("anchor_re must be str, not int"), typed("text")],
      [0, crash("anchor_re must be str, not int"), typed("text")],
      [1.5, crash("anchor_re must be str, not float"), typed("text")],
      [true, crash("anchor_re must be str, not bool"), typed("text")],
      [false, crash("anchor_re must be str, not bool"), typed("text")],
      [null, crash("anchor_re must be str, not NoneType"), typed("text")],
      [[1], crash("anchor_re must be str, not list"), typed("text")],
      [{ a: 1 }, crash("anchor_re must be str, not dict"), typed("text")],
      ["5", same("abc"), same("abc")],
      [
        "",
        failed("anchor_required", "anchor: provide anchor_str or anchor_re"),
        "anchor_required | anchor: provide anchor_str or anchor_re",
      ],
      [2 ** 64, crash("anchor_re must be str, not int"), typed("text")],
    ],
  },
  position: {
    action: "anchor",
    base: { anchor_str: "b", content: "X" },
    refs: [
      [
        "before",
        'ok | [{"index":0,"action":"anchor","position":"before","anchor_line":3,"occurrence":1}] | +X | db25ef00ed',
        'ok | [{"action":"anchor","position":"before","anchor_line":3,"occurrence":1}] | +X | 5e771448b6',
      ],
      [
        "after",
        'ok | [{"index":0,"action":"anchor","position":"after","anchor_line":3,"occurrence":1}] | +X | 55ae845970',
        'ok | [{"action":"anchor","position":"after","anchor_line":3,"occurrence":1}] | +X | 8415c37c1b',
      ],
    ],
    rows: [
      ["BEFORE", same("before"), typed(POSITIONS)],
      ["After", same("after"), typed(POSITIONS)],
      [" before", badPosition, typed(POSITIONS)],
      ["middle", badPosition, typed(POSITIONS)],
      [5, crash("'int' object has no attribute 'lower'"), typed(POSITIONS)],
      [-1, crash("'int' object has no attribute 'lower'"), typed(POSITIONS)],
      [0, same("after"), typed(POSITIONS)],
      [1.5, crash("'float' object has no attribute 'lower'"), typed(POSITIONS)],
      [true, crash("'bool' object has no attribute 'lower'"), typed(POSITIONS)],
      [false, same("after"), typed(POSITIONS)],
      [null, same("after"), typed(POSITIONS)],
      [[1], crash("'list' object has no attribute 'lower'"), typed(POSITIONS)],
      [{ a: 1 }, crash("'dict' object has no attribute 'lower'"), typed(POSITIONS)],
      ["5", badPosition, typed(POSITIONS)],
      [" 5 ", badPosition, typed(POSITIONS)],
      ["+5", badPosition, typed(POSITIONS)],
      ["5.0", badPosition, typed(POSITIONS)],
      ["1_000", badPosition, typed(POSITIONS)],
      ["\u0665", badPosition, typed(POSITIONS)],
      ["", same("after"), typed(POSITIONS)],
      ["abc", badPosition, typed(POSITIONS)],
      [2 ** 64, crash("'int' object has no attribute 'lower'"), typed(POSITIONS)],
    ],
  },
  occurrence: {
    action: "anchor",
    base: { anchor_str: "a", content: "X" },
    refs: [
      [
        1,
        'ok | [{"index":0,"action":"anchor","position":"after","anchor_line":1,"occurrence":1}] | +X | 01942e9935',
        'ok | [{"action":"anchor","position":"after","anchor_line":1,"occurrence":1}] | +X | 32fc727ff1',
      ],
      [
        2,
        'ok | [{"index":0,"action":"anchor","position":"after","anchor_line":2,"occurrence":2}] | +X | cd7c2190f4',
        'ok | [{"action":"anchor","position":"after","anchor_line":2,"occurrence":2}] | +X | 25479c0184',
      ],
      [
        5,
        failed("occurrence_out_of_range", "anchor: occurrence=5 out of range (1..2)"),
        "occurrence_out_of_range | anchor: occurrence=5 out of range (1..2)",
      ],
      [
        0,
        failed("occurrence_out_of_range", "anchor: occurrence=0 out of range (1..2)"),
        "occurrence_out_of_range | anchor: occurrence=0 out of range (1..2)",
      ],
    ],
    rows: [
      [
        3,
        failed("occurrence_out_of_range", "anchor: occurrence=3 out of range (1..2)"),
        "occurrence_out_of_range | anchor: occurrence=3 out of range (1..2)",
      ],
      [
        -1,
        'ok | [{"index":0,"action":"anchor","position":"after","anchor_line":2,"occurrence":-1}] | +X | eb846407ac',
        'ok | [{"action":"anchor","position":"after","anchor_line":2,"occurrence":-1}] | +X | 7a1850c2eb',
      ],
      [1.5, same(1), typed("an integer")],
      [true, same(1), typed("an integer")],
      [false, same(0), typed("an integer")],
      [null, intArgument("NoneType"), typed("an integer")],
      [[1], intArgument("list"), typed("an integer")],
      [{ a: 1 }, intArgument("dict"), typed("an integer")],
      ["5", same(5), same(5)],
      [" 5 ", same(5), same(5)],
      ["+5", same(5), same(5)],
      ["5.0", invalidLiteral("5.0"), same(5)],
      [
        "1_000",
        failed("occurrence_out_of_range", "anchor: occurrence=1000 out of range (1..2)"),
        typed("an integer"),
      ],
      ["\u0665", same(5), typed("an integer")],
      ["", invalidLiteral(""), typed("an integer")],
      ["abc", invalidLiteral("abc"), typed("an integer")],
      [
        2 ** 64,
        failed("occurrence_out_of_range", "anchor: occurrence=18446744073709552000 out of range (1..2)"),
        typed("an integer"),
      ],
    ],
  },
  indent_delta: {
    action: "indent",
    base: { start_line: 1, end_line: 2 },
    refs: [
      [
        2,
        'ok | [{"index":0,"action":"indent","lines_changed":2,"delta":2}] | -a -a +  a +  a | 1eab3e174c',
        'ok | [{"action":"indent","lines_changed":2,"delta":2}] | -a -a +  a +  a | 956c48b00a',
      ],
      [
        5,
        'ok | [{"index":0,"action":"indent","lines_changed":2,"delta":5}] | -a -a +     a +     a | e71cf39249',
        'ok | [{"action":"indent","lines_changed":2,"delta":5}] | -a -a +     a +     a | 091c33161e',
      ],
      [
        0,
        'ok | [{"index":0,"action":"indent","lines_changed":0,"delta":0}] |  | 89712b116a',
        'ok | [{"action":"indent","lines_changed":0,"delta":0}] |  | c4870a98c6',
      ],
      [
        -1,
        failed(
          "indent_underflow",
          "indent: line 1 has 0 leading spaces, can't dedent by 1 (would corrupt structure)",
        ),
        "indent_underflow | indent: line 1 has 0 leading spaces, can't dedent by 1 (would corrupt structure)",
      ],
    ],
    rows: [
      [
        4,
        'ok | [{"index":0,"action":"indent","lines_changed":2,"delta":4}] | -a -a +    a +    a | 90af4b8afb',
        'ok | [{"action":"indent","lines_changed":2,"delta":4}] | -a -a +    a +    a | 88e3090509',
      ],
      [
        1.5,
        'ok | [{"index":0,"action":"indent","lines_changed":2,"delta":1}] | -a -a + a + a | ed26018b79',
        typed("an integer"),
      ],
      [
        true,
        'ok | [{"index":0,"action":"indent","lines_changed":2,"delta":1}] | -a -a + a + a | ed26018b79',
        typed("an integer"),
      ],
      [false, same(0), typed("an integer")],
      [null, intArgument("NoneType"), typed("an integer")],
      [[1], intArgument("list"), typed("an integer")],
      [{ a: 1 }, intArgument("dict"), typed("an integer")],
      ["5", same(5), same(5)],
      [" 5 ", same(5), same(5)],
      ["+5", same(5), same(5)],
      ["5.0", invalidLiteral("5.0"), same(5)],
      [
        "1_000",
        'ok | [{"index":0,"action":"indent","lines_changed":2,"delta":1000}] | -a -a +                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        a +                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        a | c9c00635a6',
        typed("an integer"),
      ],
      ["\u0665", same(5), typed("an integer")],
      ["", invalidLiteral(""), typed("an integer")],
      ["abc", invalidLiteral("abc"), typed("an integer")],
      [2 ** 64, crash("Invalid string length"), typed("an integer")],
    ],
  },
  before_context: {
    action: "str_replace_ctx",
    base: { old_str: "a", new_str: "A" },
    refs: [
      [
        ["a"],
        'ok | [{"index":0,"action":"str_replace_ctx","replacements":1,"match_offset":2,"match_line":2}] | -a +A | a632f30cf1',
        'ok | [{"action":"str_replace_ctx","replacements":1,"match_offset":2,"match_line":2}] | -a +A | 5dc55d8c5f',
      ],
      [
        [],
        failed(
          "context_required",
          "str_replace_ctx: provide at least one of before_context or after_context (otherwise just use str_replace)",
        ),
        "context_required | str_replace_ctx: provide at least one of before_context or after_context (otherwise just use str_replace)",
      ],
    ],
    rows: [
      [
        ["a", "b"],
        failed(
          "context_no_match",
          "str_replace_ctx: no match with provided context (target alone has 2 occurrence(s) — verify before_context/after_context lines exactly)",
        ),
        "context_no_match | str_replace_ctx: no match with provided context (target alone has 2 occurrence(s) — verify before_context/after_context lines exactly)",
      ],
      [[1], crash("s.replace is not a function"), typed("text", 0)],
      [[null], crash("Cannot read properties of null (reading 'replace')"), typed("text", 0)],
      [
        ["x"],
        failed(
          "context_no_match",
          "str_replace_ctx: no match with provided context (target alone has 2 occurrence(s) — verify before_context/after_context lines exactly)",
        ),
        "context_no_match | str_replace_ctx: no match with provided context (target alone has 2 occurrence(s) — verify before_context/after_context lines exactly)",
      ],
      [5, same([]), typed("a list")],
      [-1, same([]), typed("a list")],
      [0, same([]), typed("a list")],
      [1.5, same([]), typed("a list")],
      [true, same([]), typed("a list")],
      [false, same([]), typed("a list")],
      [null, same([]), typed("a list")],
      [{ a: 1 }, same([]), typed("a list")],
      ["5", crash("avant.map is not a function"), typed("a list")],
      [" 5 ", crash("avant.map is not a function"), typed("a list")],
      ["+5", crash("avant.map is not a function"), typed("a list")],
      ["5.0", crash("avant.map is not a function"), typed("a list")],
      ["1_000", crash("avant.map is not a function"), typed("a list")],
      ["\u0665", crash("avant.map is not a function"), typed("a list")],
      ["", same([]), typed("a list")],
      ["abc", crash("avant.map is not a function"), typed("a list")],
      [2 ** 64, same([]), typed("a list")],
    ],
  },
  after_context: {
    action: "str_replace_ctx",
    base: { old_str: "a", new_str: "A" },
    refs: [
      [
        ["b"],
        'ok | [{"index":0,"action":"str_replace_ctx","replacements":1,"match_offset":2,"match_line":2}] | -a +A | a632f30cf1',
        'ok | [{"action":"str_replace_ctx","replacements":1,"match_offset":2,"match_line":2}] | -a +A | 5dc55d8c5f',
      ],
      [
        [],
        failed(
          "context_required",
          "str_replace_ctx: provide at least one of before_context or after_context (otherwise just use str_replace)",
        ),
        "context_required | str_replace_ctx: provide at least one of before_context or after_context (otherwise just use str_replace)",
      ],
    ],
    rows: [
      [[1], crash("s.replace is not a function"), typed("text", 0)],
      [[null], crash("Cannot read properties of null (reading 'replace')"), typed("text", 0)],
      [
        ["x"],
        failed(
          "context_no_match",
          "str_replace_ctx: no match with provided context (target alone has 2 occurrence(s) — verify before_context/after_context lines exactly)",
        ),
        "context_no_match | str_replace_ctx: no match with provided context (target alone has 2 occurrence(s) — verify before_context/after_context lines exactly)",
      ],
      [5, same([]), typed("a list")],
      [-1, same([]), typed("a list")],
      [0, same([]), typed("a list")],
      [1.5, same([]), typed("a list")],
      [true, same([]), typed("a list")],
      [false, same([]), typed("a list")],
      [null, same([]), typed("a list")],
      [{ a: 1 }, same([]), typed("a list")],
      ["5", crash("apres.map is not a function"), typed("a list")],
      [" 5 ", crash("apres.map is not a function"), typed("a list")],
      ["+5", crash("apres.map is not a function"), typed("a list")],
      ["5.0", crash("apres.map is not a function"), typed("a list")],
      ["1_000", crash("apres.map is not a function"), typed("a list")],
      ["\u0665", crash("apres.map is not a function"), typed("a list")],
      ["", same([]), typed("a list")],
      ["abc", crash("apres.map is not a function"), typed("a list")],
      [2 ** 64, same([]), typed("a list")],
    ],
  },
};

const MARKER = contenuElide("x".repeat(400));
const protoKey = JSON.parse('{"__proto__": {"count": 9}}') as Dict;

/** label, file, edits, outcome. */
const BATCHES: readonly (readonly [string, string, readonly unknown[], string])[] = [
  [
    "a CRLF file: the text fields of each item are read with LF line ends",
    "w.txt",
    [
      { action: "str_replace", old_str: "b\r\n", new_str: "B\r\n" },
      { action: "insert", start_line: 1, content: "X\r\n" },
    ],
    'ok | [{"index":1,"action":"insert","at":1},{"index":0,"action":"str_replace","replacements":1}] | +X -b +B | 67a6f57a68',
  ],
  [
    "a CRLF file: context lines are read with LF line ends",
    "w.txt",
    [{ action: "str_replace_ctx", old_str: "a", new_str: "A", before_context: ["a\r\n"] }],
    'ok | [{"index":0,"action":"str_replace_ctx","replacements":1,"match_offset":2,"match_line":2}] | -a +A | 6ef90f7543',
  ],
  [
    "line edits run bottom-up on the file as read, then the others in order; an insert without start_line appends",
    "e.txt",
    [
      { action: "insert", start_line: 1, content: "X" },
      { action: "delete", start_line: 3 },
      { action: "str_replace", old_str: "a", new_str: "A", count: -1 },
      { action: "insert", content: "END" },
    ],
    'ok | [{"index":3,"action":"insert","at":-1},{"index":1,"action":"delete","lines_removed":1},{"index":0,"action":"insert","at":1},{"index":2,"action":"str_replace","replacements":2}] | -a -a -b +X +A +A +END | d2f01fd16f',
  ],
  [
    "two line ranges that overlap",
    "e.txt",
    [
      { action: "delete", start_line: 2, end_line: 4 },
      { action: "delete", start_line: 4, end_line: 5 },
    ],
    "edits_overlap | multi: edits 0 and 1 overlap (lines 2-4 and 4-5) | fix: Line numbers in one batch refer to the file as read; make the line ranges disjoint.",
  ],
  [
    "an insert inside a line range",
    "e.txt",
    [
      { action: "insert", start_line: 3, content: "I" },
      { action: "delete", start_line: 2, end_line: 4 },
    ],
    "edits_overlap | multi: edits 1 and 0 overlap (insert inside a range) | fix: Line numbers in one batch refer to the file as read; make the line ranges disjoint.",
  ],
  [
    "an insert whose action has surrounding white space, at the first line of a range",
    "e.txt",
    [
      { action: " insert", start_line: 2, content: "X" },
      { action: "delete", start_line: 2, end_line: 4 },
    ],
    "edits_overlap | multi: edits 0 and 1 overlap (lines 2-2 and 2-4) | fix: Line numbers in one batch refer to the file as read; make the line ranges disjoint.",
  ],
  [
    "an insert at the first line of a range",
    "e.txt",
    [
      { action: "insert", start_line: 2, content: "X" },
      { action: "delete", start_line: 2, end_line: 4 },
    ],
    'ok | [{"index":1,"action":"delete","lines_removed":3},{"index":0,"action":"insert","at":2}] | -a -b -c +X | 7fa24de6b0',
  ],
  [
    "an insert whose action has surrounding white space, inside a range",
    "e.txt",
    [
      { action: " insert", start_line: 3, content: "X" },
      { action: "delete", start_line: 2, end_line: 4 },
    ],
    "edits_overlap | multi: edits 1 and 0 overlap (lines 2-4 and 3-3) | fix: Line numbers in one batch refer to the file as read; make the line ranges disjoint.",
  ],
  [
    "insert: no content, new_str is the inserted text",
    "e.txt",
    [{ action: "insert", start_line: 1, new_str: "N" }],
    'ok | [{"index":0,"action":"insert","at":1}] | +N | 2490d112f6',
  ],
  [
    "insert: an empty content is not replaced by new_str",
    "e.txt",
    [{ action: "insert", start_line: 1, content: "", new_str: "N" }],
    'content_required | edit #1 (index 0) failed: insert: content required | fix: All edits aborted; file unchanged. Fix the failing edit and retry. | {"failed_index":0,"applied_so_far":[]}',
  ],
  [
    "keys an edit does not read are ignored, own __proto__ and constructor keys included",
    "e.txt",
    [
      {
        action: "str_replace",
        old_str: "b",
        new_str: "B",
        path: "other.txt",
        foo: 1,
        constructor: "x",
        ...protoKey,
      },
    ],
    'ok | [{"index":0,"action":"str_replace","replacements":1}] | -b +B | 1990f15375',
  ],
  [
    "a wrong field in the third item: the first two are applied, then the batch is refused",
    "e.txt",
    [
      { action: "insert", start_line: 1, content: "X" },
      { action: "str_replace", old_str: "b", new_str: "B" },
      { action: "str_replace", old_str: "c", new_str: "C", count: "abc" },
    ],
    'invalid_integer | edit #3 (index 2) failed: invalid literal for int() with base 10: \'abc\' | fix: All edits aborted; file unchanged. Fix the failing edit and retry. | {"failed_index":2,"applied_so_far":[{"index":0,"action":"insert","at":1},{"index":1,"action":"str_replace","replacements":1}]}',
  ],
  [
    "two items with wrong fields",
    "e.txt",
    [{ action: 5 }, { action: "insert", start_line: "x", content: "y" }],
    "unexpected | unexpected: 'int' object has no attribute 'strip'",
  ],
  [
    "a malformed field the item's action does not read",
    "e.txt",
    [{ action: "str_replace", old_str: "b", new_str: "B", start_line: "x" }],
    'ok | [{"index":0,"action":"str_replace","replacements":1}] | -b +B | 1990f15375',
  ],
  [
    "the elided-content marker in an item key edit_file does not read (b64)",
    "e.txt",
    [{ action: "str_replace", old_str: "b", new_str: "B", b64: MARKER }],
    'elided_content | this text is a placeholder from an elided earlier write, not real file content | fix: re-read the file with read_file before writing | {"path":"/work/e.txt","field":"edits[0].b64"}',
  ],
  [
    "the elided-content marker in an item's new_str",
    "e.txt",
    [{ action: "str_replace", old_str: "b", new_str: MARKER }],
    'elided_content | this text is a placeholder from an elided earlier write, not real file content | fix: re-read the file with read_file before writing | {"path":"/work/e.txt","field":"edits[0].new_str"}',
  ],
  [
    "an item that is not an object",
    "e.txt",
    ["a"],
    'invalid_argument | edit_file: edits.0: expected an object, got "a" | fix: Call edit_file again with these arguments corrected.',
  ],
  [
    "regex: a negative count replaces every match",
    "e.txt",
    [{ action: "regex", pattern: "a", replacement: "Z", count: -3 }],
    'ok | [{"index":0,"action":"regex","replacements":2}] | -a -a +Z +Z | 396e3f190f',
  ],
  [
    "insert without start_line",
    "e.txt",
    [{ action: "insert", content: "X" }],
    'ok | [{"index":0,"action":"insert","at":-1}] | +X | 43ca996e5b',
  ],
  [
    "delete without end_line",
    "e.txt",
    [{ action: "delete", start_line: 3 }],
    'ok | [{"index":0,"action":"delete","lines_removed":1}] | -b | 5f068c6936',
  ],
  [
    "anchor without position or occurrence",
    "e.txt",
    [{ action: "anchor", anchor_str: "b", content: "X" }],
    'ok | [{"index":0,"action":"anchor","position":"after","anchor_line":3,"occurrence":1}] | +X | 55ae845970',
  ],
  [
    "str_replace_ctx without context lines",
    "e.txt",
    [{ action: "str_replace_ctx", old_str: "a", new_str: "A" }],
    'context_required | edit #1 (index 0) failed: str_replace_ctx: provide at least one of before_context or after_context (otherwise just use str_replace) | fix: All edits aborted; file unchanged. Fix the failing edit and retry. | {"failed_index":0,"applied_so_far":[]}',
  ],
  [
    'replace with end_line given as the text "0"',
    "e.txt",
    [{ action: "replace", start_line: 2, end_line: "0", content: "X" }],
    'ok | [{"index":0,"action":"replace","lines_replaced":-1}] | +X | e43eed4e3f',
  ],
  [
    "a wrong field in the second item of two line edits",
    "e.txt",
    [
      { action: "delete", start_line: 4 },
      { action: "delete", start_line: 2, end_line: "y" },
    ],
    'invalid_integer | edit #2 (index 1) failed: invalid literal for int() with base 10: \'y\' | fix: All edits aborted; file unchanged. Fix the failing edit and retry. | {"failed_index":1,"applied_so_far":[{"index":0,"action":"delete","lines_removed":1}]}',
  ],
  [
    "regex flags in upper case",
    "e.txt",
    [{ action: "regex", pattern: "A", replacement: "Z", flags: "I" }],
    'ok | [{"index":0,"action":"regex","replacements":2}] | -a -a +Z +Z | 396e3f190f',
  ],
];

describe.skipIf(!PYTHON)(
  "edit_file: each field of an edit, in an item of `edits` and as a single edit",
  () => {
    for (const [field, c] of Object.entries(FIELDS))
      it(`${field}: form → what the model reads`, async () => {
        for (const [value, item, single] of c.refs)
          expect(await both(field, c, value), `${field} = ${JSON.stringify(value)}`).toEqual([item, single]);
        for (const [form, item, single] of c.rows)
          expect(await both(field, c, form), `${field} = ${JSON.stringify(form)}`).toEqual([
            resolve(field, c, form, 1, item),
            resolve(field, c, form, 2, single),
          ]);
      });
  },
);

describe.skipIf(!PYTHON)("edit_file: whole batches", () => {
  it.each(BATCHES)("%s", async (_label, file, edits, expected) => {
    expect(await outcome({ path: file, action: "multi", edits })).toBe(expected);
  });
});
