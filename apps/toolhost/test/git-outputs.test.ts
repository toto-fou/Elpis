// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-outputs.test.ts — the readers of git output: the real forms, the lines that are skipped, and a proof over arbitrary text (never a throw, every number a safe integer). */
import { describe, expect, it } from "vitest";

import {
  inConflict,
  outputLines,
  readCommitInfo,
  readLog,
  readNameStatus,
  readNumstat,
  readShortLog,
  readRepoStatus,
  splitWords,
} from "../src/git/outputs";
import { pick, seeded } from "./seeded";

describe("git output readers", () => {
  it("outputLines splits on \\n, \\r\\n and \\r and drops the empty piece after the last break", () => {
    expect(outputLines("")).toEqual([]);
    expect(outputLines("\n")).toEqual([""]);
    expect(outputLines("a\nb\n")).toEqual(["a", "b"]);
    expect(outputLines("a\r\nb\rc")).toEqual(["a", "b", "c"]);
    expect(outputLines("a\n\nb")).toEqual(["a", "", "b"]);
    expect(outputLines("a\u2028b\u0085c\u000bd\u001ce")).toEqual(["a\u2028b\u0085c\u000bd\u001ce"]);
  });

  it("splitWords splits on white space", () => {
    expect(splitWords(" a\tb \n c\u2028d ")).toEqual(["a", "b", "c", "d"]);
    expect(splitWords("")).toEqual([]);
  });

  it("readNumstat keeps the files with readable counts under their new name, and counts a binary file as 0", () => {
    const entries = [
      "1\t2\ta b",
      "-\t-\tb",
      "3\t0\t",
      "old\tname",
      "new name",
      "x\t1\te",
      "cut",
      "1\t1\tf\tg",
      "4\t4\t",
    ];
    expect(readNumstat(entries.map((e) => `${e}\0`).join(""))).toEqual([
      { path: "a b", add: 1, del: 2 },
      { path: "b", add: 0, del: 0 },
      { path: "new name", add: 3, del: 0 },
      { path: "f\tg", add: 1, del: 1 },
    ]);
    expect(readNumstat("")).toEqual([]);
  });

  it("inConflict knows the seven conflict codes and nothing else", () => {
    const codes = ["UU", "AA", "DD", "AU", "UA", "DU", "UD"];
    for (const code of codes)
      expect(inConflict({ index: code[0] ?? "", worktree: code[1] ?? "", path: "p" }), code).toBe(true);
    for (const code of ["M ", " M", "??", "A ", "D ", "R "])
      expect(inConflict({ index: code[0] ?? "", worktree: code[1] ?? "", path: "p" }), code).toBe(false);
  });

  it("readLog keeps the commits with six fields and a readable date; the message keeps its separators", () => {
    expect(
      readLog(
        "h\u0000s\u0000A | B\u0000a@x\u00001700000000\u0000a | b\tc\nh\u0000s\u0000An\u0000a@x\u0000-5\u0000\nshort\u0000x\nh\u0000s\u0000An\u0000a@x\u0000x\u0000m\nh\u0000s\u0000An\u0000a@x\u00001_0\u0000m\n",
      ),
    ).toEqual([
      { hash: "h", short: "s", author: "A | B", email: "a@x", timestamp: 1700000000, message: "a | b\tc" },
      { hash: "h", short: "s", author: "An", email: "a@x", timestamp: -5, message: "" },
    ]);
  });

  it("readCommitInfo reads message, author and date, or nothing", () => {
    expect(readCommitInfo("msg | x\u0000bob\u00001700000001")).toEqual({
      message: "msg | x",
      author: "bob",
      timestamp: 1700000001,
    });
    expect(readCommitInfo("a\u0000b\u0000c\u00001")).toBeNull();
    expect(readCommitInfo("m\u0000b")).toBeNull();
    expect(readCommitInfo("m\u0000b\u0000x")).toBeNull();
  });

  it("readShortLog and readNameStatus keep the lines with all their fields", () => {
    expect(readShortLog("abc\u0000msg\u0000bob\nseul\nd\u0000a | x\u0000b | c\n")).toEqual([
      { short: "abc", message: "msg", author: "bob" },
      { short: "d", message: "a | x", author: "b | c" },
    ]);
    expect(readNameStatus("A\0a b.txt\0M\0x\ty\0alone\0")).toEqual([
      { status: "A", path: "a b.txt" },
      { status: "M", path: "x\ty" },
    ]);
  });

  it("proof: arbitrary text never throws and every number read is a safe integer", () => {
    const random = seeded(2811);
    const alphabet = [
      "0",
      "1",
      "9",
      "-",
      "+",
      "_",
      "|",
      "\u0000",
      "\t",
      "\n",
      "\r",
      " ",
      "a",
      "U",
      "A",
      "M",
      "?",
      "\u2028",
      "٣",
      "é",
      ".",
    ];
    for (let i = 0; i < 10_000; i++) {
      const text = Array.from({ length: Math.floor(random() * 40) }, () => pick(random, alphabet)).join("");
      const counts = [
        ...readNumstat(text).flatMap((f) => [f.add, f.del]),
        ...readLog(text).map((c) => c.timestamp),
      ];
      for (const n of counts) expect(Number.isSafeInteger(n), text).toBe(true);
      readRepoStatus(text).files.forEach((l) => inConflict(l));
      readCommitInfo(text);
      readShortLog(text);
      readNameStatus(text);
    }
  });
});

describe("readRepoStatus", () => {
  const oid = "a".repeat(40);
  const entries = (...list: string[]): string => list.map((e) => `${e}\0`).join("");

  it("branch, upstream, counts, and every kind of entry with its path as it is", () => {
    const output = entries(
      `# branch.oid ${oid}`,
      "# branch.head feat/x",
      "# branch.upstream origin/feat/x",
      "# branch.ab +2 -13",
      `1 .M N... 100644 100644 100644 ${oid} ${oid} a b "é".txt`,
      `2 R. N... 100644 100644 100644 ${oid} ${oid} R100 new name`,
      "? old name",
      `u UU N... 100644 100644 100644 100644 ${oid} ${oid} ${oid} in conflict`,
      "? not\ntracked",
    );
    expect(readRepoStatus(output)).toEqual({
      ...{ branch: "feat/x", upstream: "origin/feat/x", ahead: 2, behind: 13 },
      files: [
        { index: " ", worktree: "M", path: 'a b "é".txt' },
        { index: "R", worktree: " ", path: "new name" },
        { index: "U", worktree: "U", path: "in conflict" },
        { index: "?", worktree: "?", path: "not\ntracked" },
      ],
    });
  });

  it("no upstream, one that is gone, a detached HEAD, an entry cut by the output limit", () => {
    const none = { ahead: null, behind: null, files: [] };
    expect(readRepoStatus(entries("# branch.oid (initial)", "# branch.head main"))).toEqual({
      ...{ branch: "main", upstream: null },
      ...none,
    });
    const gone = entries("# branch.head x", "# branch.upstream origin/x");
    expect(readRepoStatus(gone)).toEqual({ branch: "x", upstream: "origin/x", ...none });
    expect(readRepoStatus(`${entries("# branch.head (detached)")}1 .M N... 1006`)).toEqual({
      ...{ branch: "", upstream: null },
      ...none,
    });
  });
});
