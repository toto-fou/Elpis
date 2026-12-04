// SPDX-License-Identifier: MIT
/** packages/common/test/paths.test.ts — realpathLenient on a temporary tree (links, loops, a missing tail, `..` after a link, NUL, lone surrogates) and the wildcard dialect of matchesWildcard. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { matchesWildcard, realpathLenient, UnresolvablePathError } from "../src";

/** Temporary root, written `{T}` in the rows: `d/e`, file `d/f`, `rel` → d/e, `abs` → {T}/d, `d/e/up` → ../d, `loopa` ↔ `loopb`, `dangling` → nowhere, `d/tofile` → f. */
let T = "";

beforeAll(() => {
  T = realpathSync.native(mkdtempSync(path.join(tmpdir(), "elpis-paths-")));
  mkdirSync(path.join(T, "d", "e"), { recursive: true });
  writeFileSync(path.join(T, "d", "f"), "");
  symlinkSync("d/e", path.join(T, "rel"));
  symlinkSync(path.join(T, "d"), path.join(T, "abs"));
  symlinkSync("../d", path.join(T, "d", "e", "up"));
  symlinkSync("loopb", path.join(T, "loopa"));
  symlinkSync("loopa", path.join(T, "loopb"));
  symlinkSync("nowhere", path.join(T, "dangling"));
  symlinkSync("f", path.join(T, "d", "tofile"));
});

afterAll(() => {
  rmSync(T, { recursive: true, force: true });
});

describe("realpathLenient", () => {
  const rows: [string, string][] = [
    ["{T}/d/e", "{T}/d/e"],
    ["{T}/rel", "{T}/d/e"],
    ["{T}/abs/e", "{T}/d/e"],
    ["{T}/rel/up", "{T}/d/d"],
    ["{T}/rel/..", "{T}/d"],
    ["{T}/rel/../tofile", "{T}/d/f"],
    ["{T}/absent/x/y", "{T}/absent/x/y"],
    ["{T}/absent/../d", "{T}/d"],
    ["{T}/dangling", "{T}/nowhere"],
    ["{T}/dangling/x", "{T}/nowhere/x"],
    ["{T}/loopa", "{T}/loopa"],
    ["{T}/loopa/../d", "{T}/d"],
    ["{T}/d/f/x", "{T}/d/f/x"],
    ["{T}//d/./e/", "{T}/d/e"],
    ["/{T}/d", "{T}/d"],
    ["/", "/"],
  ];
  it.each(rows)("%j → %j", (given, expected) => {
    expect(realpathLenient(given.replaceAll("{T}", T)).replaceAll(T, "{T}")).toBe(expected);
  });

  it("a relative path starts from the working folder", () => {
    expect(realpathLenient("")).toBe(process.cwd());
  });

  it("NUL or a lone surrogate: UnresolvablePathError, the surrogate's position counted in code points", () => {
    expect(() => realpathLenient(`${T}/a\0b`)).toThrow(UnresolvablePathError);
    expect(() => realpathLenient(`${T}/a\0b`)).toThrow("lstat: embedded null character in path");
    expect(() => realpathLenient("/\ud800")).toThrow(
      "'utf-8' codec can't encode character '\\ud800' in position 1: surrogates not allowed",
    );
    expect(() => realpathLenient("/\u{1F600}/\udfff")).toThrow(
      "'utf-8' codec can't encode character '\\udfff' in position 3: surrogates not allowed",
    );
  });

  it("the physical path whenever realpathSync.native resolves (seeded paths on the tree)", () => {
    const NAMES = ["d", "e", "f", "rel", "abs", "up", "loopa", "dangling", "tofile", "absent", "..", ".", ""];
    let seed = 7;
    const next = (): number => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    let resolved = 0;
    for (let i = 0; i < 2000; i++) {
      const parts = Array.from(
        { length: 1 + Math.floor(next() * 4) },
        () => NAMES[Math.floor(next() * NAMES.length)],
      );
      const p = `${T}/${parts.join("/")}`;
      let native: string;
      try {
        native = realpathSync.native(p);
      } catch (e) {
        if (!(e instanceof Error && "code" in e)) throw e;
        continue;
      }
      resolved++;
      expect(realpathLenient(p), p).toBe(native);
    }
    expect(resolved).toBeGreaterThan(100);
  });
});

describe("matchesWildcard: name, pattern → match (rows checked against CPython's fnmatchcase)", () => {
  const rows: [string, string, boolean][] = [
    ["release/a/b", "release/*", true],
    ["feature/x/y", "feature/*", true],
    ["dir/x.py", "*.py", true],
    ["a/b", "a?b", true],
    ["main", "ma*", true],
    [".env", "*", true],
    [".env", "*.env", true],
    ["{a,b}", "{a,b}", true],
    ["a", "{a,b}", false],
    ["a\\b", "a\\b", true],
    ["ab", "a\\b", false],
    ["abc/def", "**", true],
    ["a", "[!a]", false],
    ["b", "[!a]", true],
    ["b", "[a-c]", true],
    ["d", "[a-c]", false],
    ["]", "[]a]", true],
    ["a", "[]a]", true],
    ["!", "[!]", false],
    ["[!]", "[!]", true],
    ["a", "[z-a]", false],
    ["[", "[", true],
    ["[a", "[a", true],
    ["^", "[^]", true],
    ["&", "[&&]", true],
    ["a-b", "a[!-]b", false],
    ["", "", true],
    ["a", "", false],
    ["", "*", true],
    ["a\nb", "a?b", true],
    ["é", "?", true],
    ["\u{1F600}", "?", true],
    ["ABC", "abc", false],
    ["aaaaaaaaaaaaaaaaaaaaaaaaaaaaab", "*a*a*a*a*a*a*a*a*c", false],
    // Classes, ranges, `\` and a lone `[`: read from the fnmatch source of the sandbox image (Python 3.11).
    ["]", "[!]a]", false],
    ["b", "[!]a]", true],
    ["-", "[a-]", true],
    ["-", "[-a]", true],
    ["b", "[!a-c]", false],
    ["d", "[!a-c]", true],
    ["z", "[z-a0-9]", false],
    ["5", "[z-a0-9]", true],
    ["-", "[a-c-e]", true],
    ["d", "[a-c-e]", false],
    ["\\", "[\\]", true],
    ["\\", "[\\-a]", true],
    ["]", "[\\-a]", true],
    ["a[b", "a[b", true],
    ["[]", "[]", true],
    ["]", "[]]", true],
    ["a", "[!]]", true],
    ["]", "[!]]", false],
    ["a/b/c", "a*c", true],
    ["x/y", "*/*", true],
    ["a\\xyz", "a\\*", true],
    ["a*", "a\\*", false],
    ["/", "?", true],
    ["é", "[a-z]", false],
    ["é", "[!a-z]", true],
  ];
  it.each(rows)("%j, %j → %j", (name, pattern, expected) => {
    expect(matchesWildcard(name, pattern)).toBe(expected);
  });
});
