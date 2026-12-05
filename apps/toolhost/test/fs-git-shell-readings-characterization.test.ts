// SPDX-License-Identifier: MIT
/** apps/toolhost/test/fs-git-shell-readings-characterization.test.ts — how the fs, git and shell tools read text, agent entries and command outputs: line breaks of a file, the `since` filter, git outputs, the branch policy file, a detached launch, stat entries; one row per form, values recorded from the code of 05/12. */
import { describe, expect, it } from "vitest";

import type { ContexteAppel } from "@elpis/mcp-tools";

import { AgentError, GitResult } from "../src/files";
import type { AgentClient, StatEntry } from "../src/files";
import { Espace } from "../src/mcp/espace";
import { statEntree } from "../src/mcp/fs/acces";
import { outline, trouverReferences } from "../src/mcp/fs/code";
import { trouverAvecContexte } from "../src/mcp/fs/edition";
import { parseSince } from "../src/mcp/fs/liste";
import { faireDiff, statsDiff } from "../src/mcp/fs/texte";
import { brancheValide, CompteGit, ligneEchec, politique } from "../src/mcp/git/commun";
import { gitQuery } from "../src/mcp/git/requete";
import type { ArgsRequete } from "../src/mcp/git/requete";
import { gitInspect } from "../src/mcp/git/travail";
import { clipMarked, executeShell } from "../src/mcp/shell/outil";
import type { AppuisShell } from "../src/mcp/shell/outil";
import type { ExecuteShellArguments } from "../src/mcp/shell/shell-arguments-schema";

/** A folder entry as the sandbox agent sends it. */
const folder = (p: string) =>
  ({ path: p, kind: "dir", link: false, size: 0, mtime_ns: 0, mode: 0o755, ino: 1, dev: 1 }) as const;

/** A `/work` whose agent answers from a script: git replies by joined arguments, files by path, every other path a folder. */
class ScriptedSpace extends Espace {
  private readonly gits: Readonly<Record<string, { rc?: number; out?: string; err?: string }>>;
  private readonly files: Readonly<Record<string, string | Buffer | AgentError>>;

  constructor(
    gits: Readonly<Record<string, { rc?: number; out?: string; err?: string }>>,
    files: Readonly<Record<string, string | Buffer | AgentError>> = {},
  ) {
    super("/sb/alice/work", 7, {} as AgentClient);
    this.gits = gits;
    this.files = files;
  }

  override async stats(rels: Iterable<string>) {
    return [...rels].map((p) =>
      p in this.files ? { ...folder(p), kind: "file" as const, size: 10 } : folder(p),
    );
  }

  override async git(_rel: string, args: Iterable<string>) {
    const s = this.gits[[...args].join(" ")] ?? {};
    return new GitResult({ returncode: s.rc ?? 0, stdout: s.out ?? "", stderr: s.err ?? "" });
  }

  override async lire(rel: string) {
    const f = this.files[rel] ?? new AgentError("not_found", "absent");
    if (f instanceof AgentError) throw f;
    const data = typeof f === "string" ? Buffer.from(f, "utf8") : f;
    return { data, stat: { size: data.length, mtime_ns: 0, ino: 1, dev: 1, mode: 0o644 } };
  }
}

const account = (s: Espace): CompteGit =>
  new CompteGit("alice", s, {
    gitCredential: async () => null,
    connectorHosts: async () => [],
    connectorScopes: async () => [],
  });

/** Characters Python's `str.splitlines` ends a line on; U+001F is not one. */
const BREAKS = ["\n", "\r\n", "\r", "\v", "\f", "\x1c", "\x1d", "\x1e", "\x85", " ", " "];

describe("line breaks of a file's text (read, edit, diff, code)", () => {
  it.each(BREAKS)("break %j: lines numbered as separate lines", (b) => {
    expect(statsDiff(`a${b}b${b}c`, `a${b}B${b}c`)).toEqual([1, 1]);
    expect(faireDiff(`a${b}b${b}c\n`, `a${b}B${b}c\n`, "f")).toBe(
      `--- a/f\n+++ b/f\n@@ -1,3 +1,3 @@\n a${b}-b${b}+B${b} c\n`,
    );
    expect(outline(`# A${b}text${b}## B\n`, "markdown")).toEqual([
      { kind: "h1", name: "A", line: 1, children: [{ kind: "h2", name: "B", line: 3 }] },
    ]);
    expect(outline(`*** Keywords ***${b}My Kw${b}    Log    x\n`, "robot")).toEqual([
      {
        kind: "section",
        name: "keywords",
        line: 1,
        children: [{ kind: "keyword", name: "My Kw", line: 2, end_line: 3 }],
      },
    ]);
    expect(trouverReferences(`let a = 1;${b}foo(a);${b}const b = foo;\n`, "javascript", "foo")).toEqual([
      { line: 2, text: "foo(a);" },
      { line: 3, text: "const b = foo;" },
    ]);
    expect(trouverAvecContexte(`a${b}x${b}b\nc\nx\nd\n`, "x", ["a"], ["b"])).toEqual([1 + b.length]);
  });

  it("U+001F stays inside its line", () => {
    const b = "\x1f";
    expect(statsDiff(`a${b}b${b}c`, `a${b}B${b}c`)).toEqual([1, 1]);
    expect(faireDiff(`a${b}b${b}c\n`, `a${b}B${b}c\n`, "f")).toBe(
      `--- a/f\n+++ b/f\n@@ -1 +1 @@\n-a${b}b${b}c\n+a${b}B${b}c\n`,
    );
    expect(outline(`# A${b}text${b}## B\n`, "markdown")).toEqual([
      { kind: "h1", name: `A${b}text${b}## B`, line: 1 },
    ]);
    expect(outline(`*** Keywords ***${b}My Kw${b}    Log    x\n`, "robot")).toEqual([
      { kind: "section", name: "keywords", line: 1, children: [] },
    ]);
    expect(trouverReferences(`let a = 1;${b}foo(a);${b}const b = foo;\n`, "javascript", "foo")).toEqual([
      { line: 1, text: `let a = 1;${b}foo(a);${b}const b = foo;` },
    ]);
    expect(trouverAvecContexte(`a${b}x${b}b\nc\nx\nd\n`, "x", ["a"], ["b"])).toEqual([]);
  });

  // Python references: line numbers from the tokenizer, text from the file's lines.
  const PYTHON_REFERENCES: readonly [string, unknown][] = [
    [
      "\n",
      [
        { line: 2, text: "foo(x)" },
        { line: 3, text: "y = foo" },
      ],
    ],
    [
      "\r\n",
      [
        { line: 2, text: "foo(x)" },
        { line: 3, text: "y = foo" },
      ],
    ],
    [
      "\r",
      [
        { line: 2, text: "foo(x)" },
        { line: 3, text: "y = foo" },
      ],
    ],
    ["\v", [{ line: 1, text: "x = 1" }]],
    ["\f", [{ line: 1, text: "x = 1" }]],
    ["\x1c", [{ line: 1, text: "x = 1" }]],
    ["\x1d", [{ line: 1, text: "x = 1" }]],
    ["\x1e", [{ line: 1, text: "x = 1" }]],
    ["\x1f", [{ line: 1, text: "x = 1\x1ffoo(x)\x1fy = foo" }]],
    [
      "\x85",
      [
        { line: 2, text: "foo(x)" },
        { line: 3, text: "y = foo" },
      ],
    ],
    [
      " ",
      [
        { line: 2, text: "foo(x)" },
        { line: 3, text: "y = foo" },
      ],
    ],
    [
      " ",
      [
        { line: 2, text: "foo(x)" },
        { line: 3, text: "y = foo" },
      ],
    ],
  ];
  it.each(PYTHON_REFERENCES)("python references across %j", (b, expected) => {
    expect(trouverReferences(`x = 1${b}foo(x)${b}y = foo\n`, "python", "foo")).toEqual(expected);
  });

  // Symbol names the references search accepts (`_`, `-` and spaces aside, letters and digits only).
  const NAMES: readonly [string, number][] = [
    ["foo", 1],
    ["a_b", 1],
    ["a-b", 1],
    ["a b", 0],
    ["", 0],
    ["_", 0],
    ["-", 0],
    ["a.b", 0],
    ["été", 1],
    ["Ᲊx", 0],
    ["x١", 1],
    ["a$b", 0],
    ["²", 1],
  ];
  it.each(NAMES)("references of %j: %i hit", (name, hits) => {
    const text = "foo a_b a-b ab été Ᲊx x١ a$b ²\n";
    expect(trouverReferences(text, "javascript", name)).toHaveLength(hits);
  });
});

describe("list_files since=", () => {
  const NOW = 1_800_000_000;
  const SINCE: readonly [string, number | null][] = [
    ["", null],
    ["1700000000", 1_700_000_000],
    [" 1700000000.5 ", 1_700_000_000.5],
    ["1e9", 1_000_000_000],
    ["+5", 5],
    ["-5", -5],
    ["1_000", 1000],
    ["nan", Number.NaN],
    ["NaN", Number.NaN],
    ["inf", Infinity],
    ["-inf", -Infinity],
    ["Infinity", Infinity],
    ["١٢٣", 123],
    ["1h", NOW - 3600],
    ["7d", NOW - 7 * 86400],
    ["30m", NOW - 1800],
    ["2w", NOW - 14 * 86400],
    ["5s", NOW - 5],
    ["1 h", NOW - 3600],
    ["1H", NOW - 3600],
    ["1 h", NOW - 3600],
    [" 1h", NOW - 3600],
    ["١h", NOW - 3600],
    ["１h", NOW - 3600],
    ["abc", null],
    ["0x10", null],
    ["12abc", null],
    ["2025-02-30", null],
  ];
  it.each(SINCE)("%j → %d", (text, expected) => {
    expect(Object.is(parseSince(text, NOW), expected)).toBe(true);
  });

  it("dates are local times", () => {
    const local = (y: number, mo: number, d: number, h = 0, mi = 0): number =>
      new Date(y, mo - 1, d, h, mi).getTime() / 1000;
    expect(parseSince("2025-01-01", NOW)).toBe(local(2025, 1, 1));
    expect(parseSince("2025-1-1", NOW)).toBe(local(2025, 1, 1));
    expect(parseSince("2025-01-01T12:30:00", NOW)).toBe(local(2025, 1, 1, 12, 30));
    expect(parseSince("2025-01-01 12:30:00", NOW)).toBe(local(2025, 1, 1, 12, 30));
  });
});

describe("git tools: outputs of git", () => {
  const AHEAD_BEHIND = "rev-list --left-right --count @{u}...HEAD";
  const COUNTS: readonly [string, number, number][] = [
    ["2\t3\n", 3, 2],
    [" 2 \t 3 \n", 3, 2],
    ["+2\t-0\n", -0, 2],
    ["1_0\t3\n", 3, 10],
    ["١\t3\n", 0, 0],
    ["2 3 4\n", 0, 0],
    ["\n", 0, 0],
    ["2 3\n", 3, 2],
    ["2\x1c3\n", 3, 2],
  ];
  it.each(COUNTS)("git_inspect ahead/behind of %j", async (out, ahead, behind) => {
    const r = await gitInspect(account(new ScriptedSpace({ [AHEAD_BEHIND]: { out } })), { repo: "p" });
    expect([r["ahead"], r["behind"]]).toEqual([ahead, behind]);
  });

  const LOG = "log -n 5 --pretty=format:%H%x7c%s%x7c%an%x7c%ar";
  const LOGS: readonly [string, unknown][] = [
    [
      "aaaaaaaaaa|subj|me|now\nbbbbbbbbbb|s|b|c\n",
      [
        { sha: "aaaaaaaa", subject: "subj", author: "me", when: "now" },
        { sha: "bbbbbbbb", subject: "s", author: "b", when: "c" },
      ],
    ],
    ["aaaaaaaaaa|a b|me|now\n", []],
    [
      "aaaaaaaaaa|a\rb|me|now\r\nbbbbbbbbbb|x|y|z\r\n",
      [{ sha: "bbbbbbbb", subject: "x", author: "y", when: "z" }],
    ],
    ["aaaaaaaaaa|p|q|r|s\n", [{ sha: "aaaaaaaa", subject: "p", author: "q", when: "r|s" }]],
  ];
  it.each(LOGS)("git_inspect recent commits of %j", async (out, expected) => {
    const r = await gitInspect(account(new ScriptedSpace({ [LOG]: { out } })), { repo: "p" });
    expect(r["recent_commits"]).toEqual(expected);
  });

  const STATUS: readonly [string, unknown][] = [
    [
      ' M a.txt\n?? b.txt\nA  "c d"\nR  x -> "y z"\n',
      {
        staged: 2,
        unstaged: 1,
        untracked: 1,
        files: [
          { xy: " M", path: "a.txt" },
          { xy: "??", path: "b.txt" },
          { xy: "A ", path: "c d" },
          { xy: "R ", path: "y z" },
        ],
      },
    ],
    [
      " M a b\n",
      {
        staged: 1,
        unstaged: 1,
        untracked: 0,
        files: [
          { xy: " M", path: "a" },
          { xy: "b", path: "" },
        ],
      },
    ],
    ["M  a\r\n", { staged: 1, unstaged: 0, untracked: 0, files: [{ xy: "M ", path: "a" }] }],
  ];
  it.each(STATUS)("git_inspect dirty state of %j", async (out, expected) => {
    const r = await gitInspect(account(new ScriptedSpace({ "status --porcelain=v1": { out } })), {
      repo: "p",
    });
    expect(r["dirty"]).toEqual(expected);
  });

  const REMOTES: readonly [string, unknown][] = [
    [
      "origin\thttps://h/r.git (fetch)\norigin\thttps://h/r.git (push)\nup  x (fetch)\n",
      [
        { name: "origin", url: "https://h/r.git" },
        { name: "up", url: "x" },
      ],
    ],
    ["o u\n", [{ name: "o", url: "u" }]],
    ["a\x1cb c\n", [{ name: "b", url: "c" }]],
  ];
  it.each(REMOTES)("git_inspect remotes of %j", async (out, expected) => {
    const r = await gitInspect(account(new ScriptedSpace({ "remote -v": { out } })), { repo: "p" });
    expect(r["remotes"]).toEqual(expected);
  });

  const query = (action: string, extra: Partial<ArgsRequete> = {}): ArgsRequete => ({
    repo: "p",
    action,
    target: "",
    target2: "",
    pattern: "",
    max_count: 50,
    ignore_case: false,
    start_line: 1,
    max_lines: 200,
    ...extra,
  });

  const FIND = "grep -n -I --max-count=50 -F -- foo";
  const FOUND: readonly [string, unknown][] = [
    [
      "a.py:12:foo()\nb.py:3:x = foo\n",
      [
        { file: "a.py", line: 12, text: "foo()" },
        { file: "b.py", line: 3, text: "x = foo" },
      ],
    ],
    [
      "a.py:+3:foo\na.py:1_0:foo\na.py:١:foo\na:b:c\nnocolon\n",
      [
        { file: "a.py", line: 3, text: "foo" },
        { file: "a.py", line: 10, text: "foo" },
      ],
    ],
    ["a.py:2:foo bar\n", [{ file: "a.py", line: 2, text: "foo" }]],
    [
      "a.py:2:foo\r\nb.py:4:foo\r\n",
      [
        { file: "a.py", line: 2, text: "foo" },
        { file: "b.py", line: 4, text: "foo" },
      ],
    ],
    ["a.py: 7 :foo\n", [{ file: "a.py", line: 7, text: "foo" }]],
  ];
  it.each(FOUND)("git_query find_text hits of %j", async (out, expected) => {
    const r = await gitQuery(
      account(new ScriptedSpace({ [FIND]: { out } })),
      query("find_text", { pattern: "foo" }),
    );
    expect(r["hits"]).toEqual(expected);
  });

  const CONFLICTS: readonly [string, string[]][] = [
    ["a\n\n b \nc", ["a", " b ", "c"]],
    ["x y\n", ["x", "y"]],
    ["", []],
  ];
  it.each(CONFLICTS)("git_query conflicts of %j", async (out, expected) => {
    const r = await gitQuery(
      account(new ScriptedSpace({ "diff --name-only --diff-filter=U": { out } })),
      query("conflicts"),
    );
    expect(r["files"]).toEqual(expected);
  });

  const READS: readonly [string, number, string][] = [
    ["a\nb\r\nc\rd\ve\ff\x1cg\x85h i j\x1fk\n", 10, "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\x1fk"],
    ["", 0, ""],
    ["\n\n", 2, "\n"],
    ["x", 1, "x"],
  ];
  it.each(READS)("git_query read numbers the lines of %j", async (text, total, content) => {
    const r = await gitQuery(
      account(new ScriptedSpace({}, { "p/f.txt": text })),
      query("read", { target: "f.txt", max_lines: 50 }),
    );
    expect([r["total_lines"], r["content"]]).toEqual([total, content]);
  });

  const FAILURES: readonly [Record<string, unknown>, string][] = [
    [
      {
        stderr: "Receiving objects: 50%\rReceiving objects: 100%\rfatal: bad thing\n",
        stdout: "",
        returncode: 128,
      },
      "fatal: bad thing",
    ],
    [{ stderr: "hint: a\r\nhint: b\r\nerror: oops\r\n", stdout: "", returncode: 1 }, "error: oops"],
    [{ stderr: "", stdout: "line one\nline two\n", returncode: 1 }, "line one"],
    [{ stderr: "   \n\n", stdout: "", returncode: 2 }, "exit code 2"],
    [{ stderr: "a fatal: x", stdout: "", returncode: 2 }, "fatal: x"],
    [{ stderr: "warn\fCONFLICT (content): x", stdout: "", returncode: 1 }, "CONFLICT (content): x"],
    [{ stderr: 5, stdout: null, returncode: 3 }, "exit code 3"],
  ];
  it.each(FAILURES)("failure line of %j", (r, expected) => {
    expect(ligneEchec(r)).toBe(expected);
  });

  const BRANCHES: readonly [string, boolean][] = [
    ["main", true],
    ["a b", false],
    ["a\tb", false],
    ["a\vb", false],
    ["a\x1cb", false],
    ["a\x1fb", false],
    ["a\x85b", false],
    ["a　b", false],
    ["a b", false],
    ["a﻿b", true],
    ["a\x00b", true],
    ["a\x7fb", true],
    ["a​b", true],
    ["-a", false],
    ["a..b", false],
    ["a~b", false],
    ["a:b", false],
    ["", false],
  ];
  it.each(BRANCHES)("branch name %j accepted: %s", (name, accepted) => {
    if (accepted) expect(brancheValide(name)).toBe(name);
    else expect(() => brancheValide(name)).toThrow(`Invalid branch name: ${JSON.stringify(name)}`);
  });
});

describe("git tools: the branch policy file .git-tool-policy.json", () => {
  const PROTECTED = [
    "main",
    "master",
    "develop",
    "dev",
    "trunk",
    "staging",
    "prod",
    "production",
    "release/*",
    "hotfix/*",
  ];
  const PREFIXES = ["agent/", "ai/", "claude/", "fix/agent-", "feature/agent-"];
  const POLICIES: readonly [string, string[], string[]][] = [
    [
      '{"protected_branches": ["keep"], "allowed_agent_prefixes": ["agent/"]}',
      [...PROTECTED, "keep"],
      ["agent/"],
    ],
    ['{"protected_branches": "keep"}', PROTECTED, PREFIXES],
    ['{"protected_branches": ["keep", 5]}', PROTECTED, PREFIXES],
    ['{"protected_branches": {"a": 1}, "allowed_agent_prefixes": "agent/"}', PROTECTED, PREFIXES],
    ['{"allowed_agent_prefixes": []}', PROTECTED, []],
    ['{"allowed_agent_prefixes": ["agent/", 7]}', PROTECTED, PREFIXES],
    [
      '{"allowed_agent_prefixes": ["agent/", "zzz/"], "protected_branches": ["", "keep/*"]}',
      [...PROTECTED, "", "keep/*"],
      ["agent/"],
    ],
    ['{"protected_branches": ["main", "keep", "keep"]}', [...PROTECTED, "keep", "keep"], PREFIXES],
    ['{"protected_branches": null, "allowed_agent_prefixes": null}', PROTECTED, PREFIXES],
    ['{"protected_branches": ["x"], "protected_branches": 3}', PROTECTED, PREFIXES],
    ['{"x": NaN, "protected_branches": ["keep"]}', [...PROTECTED, "keep"], PREFIXES],
    ['{"x": -Infinity, "allowed_agent_prefixes": ["ai/"]}', PROTECTED, ["ai/"]],
    ['﻿{"protected_branches": ["keep"]}', PROTECTED, PREFIXES],
    ['["keep"]', PROTECTED, PREFIXES],
    ["null", PROTECTED, PREFIXES],
    ["not json", PROTECTED, PREFIXES],
  ];
  it.each(POLICIES)("policy %j", async (text, protectedBranches, prefixes) => {
    const pol = await politique(account(new ScriptedSpace({}, { "./.git-tool-policy.json": text })), "");
    expect(pol).toEqual({ protected_branches: protectedBranches, allowed_agent_prefixes: prefixes });
  });

  it("bytes that are not UTF-8 read as the defaults", async () => {
    const bytes = Buffer.from([0xff, 0xfe, 0x7b]);
    const pol = await politique(account(new ScriptedSpace({}, { "./.git-tool-policy.json": bytes })), "");
    expect(pol).toEqual({ protected_branches: PROTECTED, allowed_agent_prefixes: PREFIXES });
  });

  it.each(["not_found", "is_dir", "not_file", "too_large", "denied", "outside_root"])(
    "agent refusal %s: the defaults",
    async (code) => {
      const failure = new AgentError(code, "x");
      const pol = await politique(account(new ScriptedSpace({}, { "./.git-tool-policy.json": failure })), "");
      expect(pol).toEqual({ protected_branches: PROTECTED, allowed_agent_prefixes: PREFIXES });
    },
  );

  it("any other agent failure refuses the call", async () => {
    const failure = new AgentError("timeout", "slow");
    await expect(
      politique(account(new ScriptedSpace({}, { "./.git-tool-policy.json": failure })), ""),
    ).rejects.toThrow("policy_unreadable: timeout");
  });
});

describe("shell: a detached launch reads the pid bash prints", () => {
  const ctx = { meta: { username: "alice" } } as unknown as ContexteAppel;
  const args: ExecuteShellArguments = {
    command: "sleep 1",
    cwd: null,
    timeout_sec: null,
    stdin: "",
    stdin_b64: "",
    env: {},
    save_stdout: "",
    background: true,
    strict: false,
    on_timeout: "kill",
  };
  const LAUNCHES: readonly [string, number | string][] = [
    ["12345\n", 12345],
    ["noise\n678\n", 678],
    ["", "background_launch_failed"],
    ["١٢\n", 12],
    ["²\n", "invalid_literal_for_int_with_base_10"],
    [" 42 \n", 42],
    ["12\n34x\n", 12],
    ["1_0\n", "background_launch_failed"],
    ["+5\n", "background_launch_failed"],
  ];
  it.each(LAUNCHES)("stdout %j", async (stdout, expected) => {
    const a: AppuisShell = {
      racine: async () => "/sb/alice/work",
      stats: async () => [],
      userIdFor: async () => 7,
      releve: () => ({ debut: async () => undefined, fin: async () => undefined, attacher: (r) => r }),
      executer: async () => ({ ok: true, stdout, stderr: "" }),
      plancherDebord: () => 7920,
    };
    const r = await executeShell(args, ctx, a);
    expect(r["pid"] ?? r["error"]).toBe(expected);
  });

  const CLIPS: readonly [unknown, string][] = [
    [null, ""],
    [undefined, ""],
    ["", ""],
    ["abc", "abc"],
    [0, ""],
    [5, "5"],
    [true, "True"],
    [false, ""],
    [[], ""],
    [[1], "[1]"],
    [{}, ""],
    [{ a: 1 }, "{'a': 1}"],
  ];
  it.each(CLIPS)("diagnostic field %j", (v, expected) => {
    expect(clipMarked(v)).toBe(expected);
  });
});

describe("fs: a stat entry of the agent as the tools show it", () => {
  const STATS: readonly [StatEntry, Record<string, unknown>][] = [
    [
      {
        path: "a",
        kind: "file",
        link: false,
        size: 10,
        mtime_ns: 1_700_000_000_123_456_789n,
        mode: 0o100644,
        ino: 1,
        dev: 1,
      },
      { type: "file", size: 10, mtime: 1_700_000_000, mode: "0o644" },
    ],
    [
      {
        path: "a",
        kind: "file",
        link: false,
        size: 9_007_199_254_740_993n,
        mtime_ns: -1,
        mode: 0o4755,
        ino: 1,
        dev: 1,
      },
      { type: "file", size: 9_007_199_254_740_992, mtime: -1, mode: "0o755" },
    ],
    [
      { path: "d", kind: "dir", link: true, size: 0, mtime_ns: 0, mode: 0o755, ino: 1, dev: 1, target: "x" },
      { type: "dir", size: 0, mtime: 0, mode: "0o755" },
    ],
    [
      { path: "l", kind: "link", link: true, target: "/etc", outside: true },
      { type: "symlink", size: 0, mtime: 0, mode: "0o0" },
    ],
    [
      { path: "m", kind: "missing" },
      { type: "file", size: 0, mtime: 0, mode: "0o0" },
    ],
    [
      {
        path: "o",
        kind: "other",
        link: false,
        size: 0,
        mtime_ns: 5_000_000_000,
        mode: 0o644,
        ino: 1,
        dev: 1,
        special: "fifo",
      },
      { type: "fifo", size: 0, mtime: 5, mode: "0o644" },
    ],
  ];
  it.each(STATS)("entry %#", (entry, shown) => {
    const space = new ScriptedSpace({});
    expect(statEntree(space, "sub/a", entry)).toEqual({
      name: "a",
      path: "/work/sub/a",
      rel: "sub/a",
      ...shown,
    });
  });
});
