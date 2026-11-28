// SPDX-License-Identifier: MIT
/** apps/toolhost/test/error-outcomes-tools.test.ts — what the model reads when a fs, code, git or browser tool meets a refused path, a malformed edit, a Python-source error or a git guard: the exact tool result text and status. Real agent without a container, fake browser service. */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { AgentClient, AgentError } from "../src/files";
import { ouvrirEnMemoire, ServeurOutils } from "@elpis/mcp-tools";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BacTest, dossierTemporaire, PYTHON } from "./files/aides";
import { Espace, installerFabriqueEspace } from "../src/mcp/espace";
import { outilsFs } from "../src/mcp/fs/famille";
import {
  cheminSur,
  depotSur,
  executer,
  fichierDuDepot,
  politique,
  refSure,
  rejeter,
} from "../src/mcp/git/commun";
import type { CompteGit } from "../src/mcp/git/commun";
import { ToolRefusal } from "../src/tool-refusal";
import { familleGit } from "../src/mcp/git/famille";
import { octetsSous } from "../src/mcp/git/requete";

const META = { username: "alice", user_id: "7" };

let root = "";
let cleanup: () => void = () => undefined;
let sandbox: BacTest;

beforeEach(() => {
  [root, cleanup] = dossierTemporaire("elpis-errors-tools-");
  sandbox = new BacTest(root, "alice");
  vi.stubEnv("APP_FILE_HISTORY_DIR", path.join(root, "fh"));
  vi.stubEnv("FSTOOLS_FLOCK", "0");
  installerFabriqueEspace(async () => new Espace(sandbox.sandboxPath, 7, new AgentClient(sandbox)));
});

afterEach(async () => {
  installerFabriqueEspace(null);
  vi.unstubAllEnvs();
  await sandbox.arreter();
  cleanup();
});

interface Outcome {
  readonly error: boolean;
  readonly text: string;
}

async function session(famille: "fs" | "git"): Promise<{
  call: (tool: string, args: Dict) => Promise<Outcome>;
  close: () => Promise<void>;
}> {
  const server = new ServeurOutils({ limiteDebit: null, limiteConcurrence: null });
  if (famille === "fs") server.enregistrerFamille("fs", outilsFs());
  else {
    const family = familleGit({});
    server.enregistrerFamille(family.famille, family.outils);
  }
  const connection = await ouvrirEnMemoire(server, { famille });
  const c = new Client({ name: "test", version: "1" });
  await c.connect(connection.transport);
  return {
    async call(tool, args) {
      const rep = (await c.callTool({ name: tool, arguments: args, _meta: META })) as Dict;
      return {
        error: rep["isError"] === true,
        text: ((rep["content"] as Dict[])[0]?.["text"] as string | undefined) ?? "",
      };
    },
    close: () => connection.fermer(),
  };
}

const work = (rel: string): string => path.join(sandbox.sandboxPath, rel);
const INVALID_PATH_FIX = "Pass a non-empty path without control characters or NUL.";

describe.skipIf(!PYTHON)("fs tools: refused paths", () => {
  it("an empty, NUL or control-character path is refused with invalid_path and the refusal text", async () => {
    writeFileSync(work("t.txt"), "abc\n");
    const s = await session("fs");
    try {
      for (const [given, message] of [
        ["", "path required"],
        ["a\0b", "null byte in path"],
        ["a\u0001b", "control character in path"],
      ] as const) {
        const r = await s.call("write_file", { path: given, content: "x" });
        expect([given, r]).toEqual([
          given,
          {
            error: true,
            text: `{"ok": false, "error": "invalid_path", "message": "${message}", "fix": "${INVALID_PATH_FIX}"}`,
          },
        ]);
      }
      expect((await s.call("list_files", { path: "a\0b" })).text).toContain('"message": "null byte in path"');
      expect((await s.call("manage_files", { action: "delete", path: "a\0b" })).text).toContain(
        '"message": "null byte in path"',
      );
      expect((await s.call("manage_files", { action: "copy", path: "t.txt", dest: "a\0b" })).text).toContain(
        '"error": "invalid_path", "message": "null byte in path"',
      );
      expect((await s.call("manage_files", { action: "batch_delete", paths: ["a\0b"] })).text).toContain(
        '"message": "bad_path \'a\\u0000b\': null byte in path"',
      );
      expect((await s.call("read_file", { path: "" })).text).toContain('"error": "path_required"');
    } finally {
      await s.close();
    }
  });

  it("a refused path inside a batch read or batch outline fails that entry only", async () => {
    writeFileSync(work("t.txt"), "abc\n");
    const s = await session("fs");
    try {
      const batchRead = JSON.parse(
        (await s.call("read_file", { paths: ["t.txt", "a\0b", ""] })).text,
      ) as Dict;
      expect([batchRead["count"], batchRead["succeeded"], batchRead["failed"]]).toEqual([3, 1, 2]);
      const files = batchRead["files"] as Record<string, Dict>;
      expect(files["a\0b"]).toMatchObject({ ok: false, error: "invalid_path", message: "null byte in path" });
      expect(files[""]).toMatchObject({ ok: false, error: "bad_path" });
      const batchOutline = (await s.call("code", { action: "outline", paths: ["a\0b"] })).text;
      expect(JSON.parse(batchOutline)).toEqual({
        ok: true,
        action: "batch_outline",
        count: 1,
        succeeded: 0,
        failed: 1,
        files: {
          "a\0b": {
            ok: false,
            error: "invalid_path",
            message: "null byte in path",
            path: "a\0b",
            fix: INVALID_PATH_FIX,
          },
        },
      });
    } finally {
      await s.close();
    }
  });
});

describe.skipIf(!PYTHON)("edit_file multi: malformed edits of the batch", () => {
  it("what the model reads for each malformed field of an edit", async () => {
    writeFileSync(work("a.txt"), "one\ntwo\nthree\n");
    const s = await session("fs");
    try {
      const multi = async (edit: Dict): Promise<string> => {
        const r = await s.call("edit_file", { path: "a.txt", action: "multi", edits: [edit] });
        expect(r.error).toBe(true);
        return r.text;
      };
      const refusal = (message: string): Dict => ({
        ok: false,
        error: "invalid_argument",
        message: `edit_file: ${message}`,
        fix: "Call edit_file again with these arguments corrected.",
      });
      const ACTIONS =
        'one of "str_replace", "str_replace_ctx", "regex", "insert", "delete", "replace", "anchor", "indent"';
      expect(JSON.parse(await multi({ action: 5 }))).toEqual(
        refusal(`edits.0.action: expected ${ACTIONS}, got 5`),
      );
      expect(JSON.parse(await multi({ action: "str_replace", old_str: 5, new_str: "x" }))).toEqual(
        refusal("edits.0.old_str: expected text, got 5"),
      );
      expect(JSON.parse(await multi({ action: "regex", pattern: "t", flags: 7 }))).toEqual(
        refusal("edits.0.flags: expected text, got 7"),
      );
      expect(
        JSON.parse(await multi({ action: "anchor", anchor_str: "one", position: 3, content: "z" })),
      ).toEqual(refusal('edits.0.position: expected one of "before", "after", got 3'));
      expect(
        JSON.parse(await multi({ action: "replace", start_line: "abc", end_line: 2, content: "x" })),
      ).toEqual(refusal('edits.0.start_line: expected an integer, got "abc"'));
      expect(
        JSON.parse(await multi({ action: "replace", start_line: 1, end_line: "zz", content: "x" })),
      ).toEqual(refusal('edits.0.end_line: expected an integer, got "zz"'));
    } finally {
      await s.close();
    }
  });

  it("an item that is not an object never reaches the engine: the argument envelope refuses it", async () => {
    writeFileSync(work("a.txt"), "one\n");
    const s = await session("fs");
    try {
      const r = await s.call("edit_file", { path: "a.txt", action: "multi", edits: [5] });
      expect(JSON.parse(r.text)).toEqual({
        ok: false,
        error: "invalid_argument",
        message: "edit_file: edits.0: expected an object, got 5",
        fix: "Call edit_file again with these arguments corrected.",
      });
    } finally {
      await s.close();
    }
  });

  it("a bad pattern or replacement is a bad_regex refusal with the engine's text", async () => {
    writeFileSync(work("t.txt"), "abc\n");
    const s = await session("fs");
    try {
      const bad = async (pattern: string, replacement: string): Promise<Dict> =>
        JSON.parse(
          (await s.call("edit_file", { path: "t.txt", action: "regex", pattern, replacement })).text,
        ) as Dict;
      expect(await bad("(", "x")).toMatchObject({
        error: "bad_regex",
        message: "regex: bad pattern (Invalid regular expression: Unterminated group)",
      });
      expect(await bad("a", "\\9")).toMatchObject({
        error: "bad_regex",
        message: "regex: bad replacement (invalid group reference 9 at position 1)",
      });
    } finally {
      await s.close();
    }
  });
});

describe.skipIf(!PYTHON)("fs tools: codecs and the since filter", () => {
  it("an unknown encoding on read is decode_failed, on write encoding_mismatch; a lone surrogate is refused", async () => {
    writeFileSync(work("t.txt"), "abc\n");
    const s = await session("fs");
    try {
      const readOne = JSON.parse(
        (await s.call("read_file", { path: "t.txt", encoding: "nope" })).text,
      ) as Dict;
      expect([readOne["error"], readOne["message"], readOne["fix"]]).toEqual([
        "decode_failed",
        "decode_failed: unknown encoding: nope",
        "Try as_base64=True, or specify encoding=...",
      ]);
      const written = async (content: string, encoding: string): Promise<Dict> =>
        JSON.parse((await s.call("write_file", { path: "o.txt", content, encoding })).text) as Dict;
      expect(await written("é€", "ascii")).toMatchObject({
        error: "encoding_mismatch",
        message: "The file does not match the requested encoding; nothing was written.",
        fix: "The content contains characters not representable in 'ascii' (position 0). Use encoding='utf-8' (default) or mode='b64' for binary.",
      });
      expect(await written("x", "nope")).toMatchObject({
        error: "encoding_mismatch",
        fix: "The content contains characters not representable in 'nope'. Use encoding='utf-8' (default) or mode='b64' for binary.",
      });
      expect(await written("\ud800", "utf-8")).toMatchObject({
        error: "encoding_mismatch",
        fix: "The content contains characters not representable in 'utf-8' (position 0). Use encoding='utf-8' (default) or mode='b64' for binary.",
      });
    } finally {
      await s.close();
    }
  });

  it("invalid UTF-8 bytes are read with replacement, not refused", async () => {
    writeFileSync(work("bin.dat"), Buffer.from([0x61, 0xff, 0x62]));
    const s = await session("fs");
    try {
      const r = JSON.parse((await s.call("read_file", { path: "bin.dat", encoding: "utf-8" })).text) as Dict;
      expect([r["ok"], r["encoding"], r["lossy"]]).toEqual([
        true,
        "utf-8 (invalid bytes, decoded with replacement)",
        true,
      ]);
    } finally {
      await s.close();
    }
  });

  it("an unreadable since value is ignored with a warning, a duration sets a cutoff", async () => {
    writeFileSync(work("a.txt"), "x\n");
    const s = await session("fs");
    try {
      const ignored = JSON.parse((await s.call("list_files", { path: ".", since: "hier" })).text) as Dict;
      expect(ignored["warning"]).toBe(
        'since="hier" was not understood and the time filter was ignored. Accepted: a relative duration (30m, 1h, 7d, 2w), a date (2025-01-01 or 2025-01-01 12:30:00) or an epoch in seconds.',
      );
      expect("since_cutoff" in ignored).toBe(false);
      const duration = JSON.parse((await s.call("list_files", { path: ".", since: "2h" })).text) as Dict;
      expect(typeof duration["since_cutoff"]).toBe("number");
      expect("warning" in duration).toBe(false);
    } finally {
      await s.close();
    }
  });

  it("a cutoff on a whole second, as the result text writes it", async () => {
    writeFileSync(work("a.txt"), "x\n");
    const s = await session("fs");
    try {
      const text = (await s.call("list_files", { path: ".", since: "1735689600" })).text;
      expect(text).toMatch(/"since_cutoff": ?1735689600[,}]/u);
    } finally {
      await s.close();
    }
  });
});

describe.skipIf(!PYTHON)("code outline: failures shown as an error element", () => {
  const outline = async (name: string, text: string): Promise<unknown> => {
    writeFileSync(work(name), text);
    const s = await session("fs");
    try {
      return (JSON.parse((await s.call("code", { action: "outline", path: name })).text) as Dict)["outline"];
    } finally {
      await s.close();
    }
  };

  it("a YAML task or play named by a number or a boolean shows that name as written, at its own line", async () => {
    expect(await outline("play.yml", "- name: 5\n  debug:\n    msg: x\n")).toEqual([
      { kind: "task", name: "5", line: 1 },
    ]);
    expect(await outline("flag.yml", "- name: true\n  debug:\n    msg: x\n")).toEqual([
      { kind: "task", name: "true", line: 1 },
    ]);
    const spellings = ["2.0", "1e3", "0x1F", ".inf", "0o17", "1_000", ".nan"];
    const text = spellings.map((n) => `- name: ${n}\n  debug: x\n`).join("");
    expect(await outline("forms.yml", text)).toEqual(
      spellings.map((n, i) => ({ kind: "task", name: n, line: 2 * i + 1 })),
    );
    expect(await outline("hosts.yml", "- hosts: 5\n  name: 7\n  tasks: []\n")).toEqual([
      {
        kind: "play",
        name: "7",
        line: 2,
        children: [{ kind: "section", name: "tasks", line: 3, children: [] }],
      },
    ]);
    expect(
      await outline("play2.yml", "- hosts: all\n  name: 7\n  tasks:\n    - name: 1.5\n      debug: x\n"),
    ).toEqual([
      {
        kind: "play",
        name: "7",
        line: 2,
        children: [
          { kind: "section", name: "tasks", line: 3, children: [{ kind: "task", name: "1.5", line: 4 }] },
        ],
      },
    ]);
  });

  it("a YAML task, play or module named by a list, a map or binary data is an outline failure", async () => {
    const failure = [
      { kind: "error", name: "outline_failed", line: 1, message: "TypeError: unsupported YAML name" },
    ];
    expect(await outline("list.yml", "- name: [a, b]\n  debug: x\n")).toEqual(failure);
    expect(await outline("map.yml", "- name: {a: 1}\n  debug: x\n")).toEqual(failure);
    expect(await outline("bin.yml", "- name: !!binary aGk=\n  debug: x\n")).toEqual(failure);
    expect(await outline("mod.yml", "- [a]: x\n")).toEqual(failure);
    expect(await outline("play.yml", "- hosts: all\n  handlers:\n    - name: [a]\n      debug: x\n")).toEqual(
      failure,
    );
  });

  it("a YAML key that is not a scalar carries a TypeError text; duplicate keys are a yaml_error", async () => {
    expect(await outline("k.yml", "? [1,2]\n: x\n")).toEqual([
      { kind: "error", name: "outline_failed", line: 1, message: "TypeError: unsupported YAML key" },
    ]);
    expect(await outline("dup.yml", "a: 1\na: 2\n")).toEqual([
      { kind: "error", name: "yaml_error", line: 2, message: "Map keys must be unique" },
    ]);
  });

  it("invalid JSON gives the Python decoder's text; Python sources give syntax_error with ast.parse's text and line", async () => {
    expect(await outline("bad.json", "{oops")).toEqual([
      {
        kind: "error",
        name: "json_error",
        line: 1,
        message: "Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
      },
    ]);
    expect(await outline("bad.py", "def f(:\n  pass\n")).toEqual([
      { kind: "error", name: "syntax_error", line: 1, message: "'(' was never closed (<unknown>, line 1)" },
    ]);
    expect(await outline("tab.py", "if 1:\n\tx = 1\n        y = 2\n")).toEqual([
      {
        kind: "error",
        name: "syntax_error",
        line: 3,
        message: "inconsistent use of tabs and spaces in indentation (<unknown>, line 3)",
      },
    ]);
    expect(await outline("indent.py", "  x = 1\n")).toEqual([
      { kind: "error", name: "syntax_error", line: 1, message: "unexpected indent (<unknown>, line 1)" },
    ]);
  });

  it("symbols and references of an unreadable Python file do not fail: no symbols, a line-by-line word search", async () => {
    writeFileSync(work("bad.py"), "def f(:\n  pass\n");
    const s = await session("fs");
    try {
      expect(JSON.parse((await s.call("code", { action: "symbols", path: "bad.py" })).text)).toMatchObject({
        ok: true,
        count: 0,
        matches: [],
      });
      const refs = JSON.parse(
        (await s.call("code", { action: "references", path: "bad.py", symbol: "f" })).text,
      ) as Dict;
      expect(refs["matches"]).toMatchObject([{ file: "bad.py", line: 1, text: "def f(:" }]);
    } finally {
      await s.close();
    }
  });

  it("a Python source holding a NUL byte gives the tokenizer text without a line suffix", async () => {
    expect(await outline("nul.py", "x = 1\0\n")).toEqual([
      {
        kind: "error",
        name: "syntax_error",
        line: 1,
        message: "source code string cannot contain null bytes",
      },
    ]);
  });
});

describe.skipIf(!PYTHON)("git tools: guard refusals", () => {
  const GUARDS: readonly (readonly [string, Dict, string, string])[] = [
    [
      "git_query",
      { repo: "", action: "status" },
      "repo_required",
      "repo required — pass repo='<path>' (relative to sandbox root, e.g. 'myproject' or 'code/web-app'). Use git_query(action='repos') to discover existing repos.",
    ],
    [
      "git_query",
      { repo: "/abs", action: "status" },
      "repo_not_relative",
      "repo must be a RELATIVE path, not absolute. Got: \"/abs\". Pass just the path within your sandbox, e.g. 'myproject' or 'code/web-app'.",
    ],
    [
      "git_query",
      { repo: "a/../b", action: "status" },
      "repo_traversal",
      "repo path may not contain '..' (path traversal). Got: \"a/../b\".",
    ],
    [
      "git_query",
      { repo: "nope", action: "status" },
      "repo_not_found",
      "Repo not found: nope. Use git_query(action='repos') to list discoverable repos in your sandbox. To create one: git_clone(url='https://...', into_path=\"nope\") or via git_action(action='init', repo=\"nope\").",
    ],
    [
      "git_query",
      { repo: "proj", action: "show", target: "-x" },
      "ref_cannot_start_with",
      "ref cannot start with '-'",
    ],
    ["git_query", { repo: "proj", action: "show", target: "a b" }, "invalid_ref", 'Invalid ref: "a b"'],
    ["git_query", { repo: "proj", action: "log", target: "a;b" }, "invalid_ref", 'Invalid ref: "a;b"'],
    [
      "git_query",
      { repo: "proj", action: "read", target: "../x" },
      "invalid_path",
      "Invalid path: \"../x\". '..' (path traversal) is blocked. Use only paths inside the repo root.",
    ],
    [
      "git_query",
      { repo: "proj", action: "read", target: "/etc/passwd" },
      "invalid_path",
      "Invalid path: \"/etc/passwd\". Use a path RELATIVE to the repo root, not absolute. Try path='etc/passwd' instead.",
    ],
    [
      "git_action",
      { repo: "proj", action: "switch", branch: "-x" },
      "invalid_branch_name",
      'Invalid branch name: "-x"',
    ],
    [
      "git_action",
      { repo: "proj", action: "stage", paths: ["~/x"] },
      "invalid_path",
      'Invalid path: "~/x". Tilde expansion is not performed; pass a path relative to the repo root.',
    ],
    [
      "git_action",
      { repo: "proj", action: "stage", paths: ["a:b"] },
      "invalid_path",
      'Invalid path: "a:b". Colons are not permitted in paths (possible scheme prefix or Windows drive).',
    ],
    [
      "git_action",
      { repo: "proj", action: "stage", paths: ["-x"] },
      "invalid_path",
      "Invalid path: \"-x\". Paths starting with '-' are blocked (could be misinterpreted as a CLI flag). Try './-x' if the file genuinely starts with a dash.",
    ],
    [
      "git_write",
      { repo: "proj", action: "write", path: "../x", content: "a" },
      "invalid_path",
      "Invalid path: \"../x\". '..' (path traversal) is blocked. Use only paths inside the repo root.",
    ],
    [
      "git_start_work",
      { repo: "proj", branch_intent: "" },
      "branch_intent_required",
      "branch_intent required — short kebab-case description of what you're about to do, e.g. 'fix-login-validation' or 'add-csv-export'. Must match: ^[a-z0-9][a-z0-9-]{2,40}$",
    ],
  ];

  it.each(GUARDS)("%s %j: error %s with the guard's text", async (tool, args, code, message) => {
    mkdirSync(work("proj/.git"), { recursive: true });
    const s = await session("git");
    try {
      const r = await s.call(tool, args);
      expect(r.error).toBe(true);
      expect(JSON.parse(r.text)).toEqual({ ok: false, error: code, message });
    } finally {
      await s.close();
    }
  });

  it("a repo or an into_path that starts with ~ is refused as a path that is not relative, whatever follows", async () => {
    const s = await session("git");
    try {
      for (const repo of [
        "~",
        "~/x",
        "~/../x",
        "~root",
        "~root/x",
        "~no_such_account_x",
        "~no_such_account_x/p",
        "~é",
      ]) {
        const r = await s.call("git_query", { repo, action: "status" });
        expect(r.error, repo).toBe(true);
        expect(JSON.parse(r.text), repo).toEqual({
          ok: false,
          error: "repo_not_relative",
          message: `repo must be a RELATIVE path, not absolute. Got: "${repo}". Pass just the path within your sandbox, e.g. 'myproject' or 'code/web-app'.`,
        });
      }
      for (const into of ["~", "~/x", "~root", "~no_such_account_x", "~é/x"]) {
        const r = await s.call("git_clone", { url: "https://example.invalid/r.git", into_path: into });
        expect(r.error, into).toBe(true);
        expect(JSON.parse(r.text), into).toEqual({
          ok: false,
          error: "bad_into_path",
          message: "bad_into_path",
          fix: "into_path must be relative + no '..'.",
        });
      }
      const inner = await s.call("git_query", { repo: "a/~b", action: "status" });
      expect(JSON.parse(inner.text)).toEqual({
        ok: false,
        error: "repo_not_found",
        message:
          "Repo not found: a/~b. Use git_query(action='repos') to list discoverable repos in your sandbox. To create one: git_clone(url='https://...', into_path=\"a/~b\") or via git_action(action='init', repo=\"a/~b\").",
      });
    } finally {
      await s.close();
    }
  });

  it("a commit with a refused path reports bad_path with the guard's text as the fix", async () => {
    mkdirSync(work("proj/.git"), { recursive: true });
    const s = await session("git");
    try {
      const r = await s.call("git_commit", { repo: "proj", message: "x", paths: ["../x"], scope: "paths" });
      expect(JSON.parse(r.text)).toEqual({
        ok: false,
        error: "bad_path",
        message: "bad_path",
        fix: "Invalid path: \"../x\". '..' (path traversal) is blocked. Use only paths inside the repo root.",
        path: "../x",
      });
    } finally {
      await s.close();
    }
  });

  it("reading a missing file or a folder through git_query is refused with the code, like git_write", async () => {
    mkdirSync(work("proj/.git"), { recursive: true });
    mkdirSync(work("proj/sub"), { recursive: true });
    const s = await session("git");
    try {
      const readBack = async (target: string): Promise<unknown> =>
        JSON.parse((await s.call("git_query", { repo: "proj", action: "read", target })).text);
      expect(await readBack("nofile.txt")).toEqual({
        ok: false,
        error: "not_found",
        message: "not_found",
      });
      expect(await readBack("sub")).toEqual({
        ok: false,
        error: "is_dir",
        message: "is_dir",
      });
      const writeOver = await s.call("git_write", {
        repo: "proj",
        action: "write",
        path: "sub",
        content: "a",
      });
      expect(JSON.parse(writeOver.text)).toEqual({ ok: false, error: "is_dir", message: "is_dir" });
    } finally {
      await s.close();
    }
  });

  it("git_write replace: a file that is not UTF-8 is refused as not_utf8, a replacement with a lone surrogate is refused with the encoder's text", async () => {
    mkdirSync(work("proj/.git"), { recursive: true });
    writeFileSync(work("proj/a.txt"), "x\n");
    writeFileSync(work("proj/bad.txt"), Buffer.from([0x78, 0xff, 0x79]));
    const s = await session("git");
    try {
      const refuse = async (args: Dict): Promise<unknown> =>
        JSON.parse((await s.call("git_write", { repo: "proj", action: "replace", ...args })).text);
      expect(await refuse({ path: "bad.txt", find: "x", replace: "z" })).toEqual({
        ok: false,
        error: "not_utf8",
        message:
          "not_utf8: this file is not UTF-8 text — rewriting it would corrupt it; use execute_shell (iconv, sed) instead",
      });
      expect(await refuse({ path: "a.txt", find: "x", replace: "\ud800", dry_run: true })).toEqual({
        ok: false,
        error: "invalid_text",
        message: "'utf-8' codec can't encode character '\\ud800' in position 0: surrogates not allowed",
      });
    } finally {
      await s.close();
    }
  });

  it("an empty git_query target is target_required, and an unknown action is the argument envelope", async () => {
    mkdirSync(work("proj/.git"), { recursive: true });
    const s = await session("git");
    try {
      expect(
        JSON.parse((await s.call("git_query", { repo: "proj", action: "show", target: "" })).text),
      ).toEqual({
        ok: false,
        error: "target_required",
        message: "target required",
        fix: "target=<ref> (commit SHA, tag, HEAD~1, ...)",
      });
      expect(
        JSON.parse((await s.call("git_query", { repo: "proj", action: "read", target: "" })).text),
      ).toEqual({
        ok: false,
        error: "target_required",
        message: "target=filepath required",
      });
      const unknown = JSON.parse(
        (await s.call("git_action", { repo: "proj", action: "bogus" })).text,
      ) as Dict;
      expect(unknown["error"]).toBe("invalid_argument");
    } finally {
      await s.close();
    }
  });
});

describe.skipIf(!PYTHON)("git guards called directly: the refusal text and its type of failure", () => {
  const refuse = (f: () => unknown): Error => {
    try {
      f();
    } catch (e) {
      expect(e).toBeInstanceOf(ToolRefusal);
      return e as Error;
    }
    throw new Error("not refused");
  };

  it("each guard refuses with a ToolRefusal and a text without data; the messages are what the tools above show", () => {
    expect(refuse(() => refSure("")).message).toBe("ref required");
    expect(refuse(() => refSure("-x")).message).toBe("ref cannot start with '-'");
    expect(refuse(() => cheminSur("")).message).toBe(
      "path required — pass a path RELATIVE to the repo root, e.g. path='src/main.py' or path='README.md'",
    );
    expect(refuse(() => fichierDuDepot("proj", "..")).message).toBe(
      "Invalid path: \"..\". '..' (path traversal) is blocked. Use only paths inside the repo root.",
    );
    expect(refuse(() => fichierDuDepot("", "a/../../b")).message).toBe(
      "Invalid path: \"a/../../b\". '..' (path traversal) is blocked. Use only paths inside the repo root.",
    );
    expect(refuse(() => fichierDuDepot("", ".")).message).toBe("path outside repo");
    expect(refuse(() => rejeter(["git", "a;b"])).message).toBe("Shell chars forbidden in git args");
  });

  it("a command that does not start with git is refused before anything runs", async () => {
    const e = await executer({} as unknown as CompteGit, "proj", ["ls"]).then(
      () => null,
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(ToolRefusal);
    expect((e as Error).message).toBe("git command expected");
  });

  it("an agent failure while reading the branch policy is a ToolRefusal policy_unreadable; a missing policy file gives the defaults", async () => {
    const space = new Espace(sandbox.sandboxPath, 7, new AgentClient(sandbox));
    const account = { esp: space } as unknown as CompteGit;
    const read = vi.spyOn(space, "lire").mockRejectedValue(new AgentError("agent_down", "x"));
    const e = await politique(account, "proj").then(
      () => null,
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(ToolRefusal);
    expect((e as Error).message).toBe(
      "policy_unreadable: agent_down — the branch policy of this repo could not be read; retry in a moment",
    );
    read.mockRejectedValue(new AgentError("not_found", "x"));
    expect((await politique(account, "proj")).protected_branches).toContain("main");
  });

  it("depotSur refuses a repo that starts with ~ with the not-relative refusal", async () => {
    const space = new Espace(sandbox.sandboxPath, 7, new AgentClient(sandbox));
    const stats = vi.spyOn(space, "stats");
    const e = await depotSur(space, "~no_such_account_x/p").then(
      () => null,
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(ToolRefusal);
    expect((e as Error).message).toBe(
      "repo must be a RELATIVE path, not absolute. Got: \"~no_such_account_x/p\". Pass just the path within your sandbox, e.g. 'myproject' or 'code/web-app'.",
    );
    expect(stats).not.toHaveBeenCalled();
  });

  it("an unreachable agent while locating the repo is repo_unavailable with its code", async () => {
    const space = new Espace(sandbox.sandboxPath, 7, new AgentClient(sandbox));
    vi.spyOn(space, "stats").mockRejectedValue(new AgentError("agent_down", "x"));
    const e = await depotSur(space, "proj").then(
      () => null,
      (x: unknown) => x as Error,
    );
    expect(e).toBeInstanceOf(ToolRefusal);
    expect(e?.message).toBe(
      "repo_unavailable: agent_down — the sandbox could not be reached; retry in a moment",
    );
  });

  it("reading a file of the sandbox: missing, folder and oversized are refusals with the code as text", async () => {
    mkdirSync(work("proj/sub"), { recursive: true });
    writeFileSync(work("proj/a.txt"), "12345");
    const space = new Espace(sandbox.sandboxPath, 7, new AgentClient(sandbox));
    const readBack = (rel: string, max: number): Promise<{ name: string; message: string } | Buffer> =>
      octetsSous(space, rel, max).catch((x: unknown) => ({
        name: (x as Error).name,
        message: (x as Error).message,
      }));
    expect(await readBack("proj/nofile", 10)).toEqual({ name: "ToolRefusal", message: "not_found" });
    expect(await readBack("proj/sub", 10)).toEqual({ name: "ToolRefusal", message: "is_dir" });
    expect(await readBack("proj/a.txt", 3)).toMatchObject({ message: "too_large: 5B" });
    expect(((await readBack("proj/a.txt", 10)) as Buffer).toString()).toBe("12345");
  });
});
