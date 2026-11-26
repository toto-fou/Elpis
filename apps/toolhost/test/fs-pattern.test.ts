// SPDX-License-Identifier: MIT
/** apps/toolhost/test/fs-pattern.test.ts — model-supplied patterns: JavaScript Unicode regex, Python spellings, flags, replacement templates, refusals, and the thread guard on a pathological pattern. */
import { describe, expect, it } from "vitest";

import { avecFilCalcul, installerDelaiRegex, REGEX_LENTE } from "../src/files/calcul-execution";
import {
  compilePattern,
  escapeLiteral,
  findAll,
  matcher,
  parseTemplate,
  PatternError,
  search,
  substitute,
  wholeWordPattern,
} from "../src/mcp/fs/pattern";
import type { PatternOptions } from "../src/mcp/fs/pattern";
import { verifierRegexSure } from "../src/mcp/fs/edition";

function sub(pattern: string, repl: string, text: string, options?: PatternOptions): [string, number] {
  const p = compilePattern(pattern, options);
  return substitute(p, parseTemplate(repl, p), text);
}

describe("Python spellings", () => {
  it("(?P<name>…) and (?P=name)", () => {
    const p = compilePattern("(?P<q>['\"]).*?(?P=q)");
    expect(search(p, `say "hi" now`)?.[0]).toBe('"hi"');
    expect(p.names.get("q")).toBe(1);
    expect(search(compilePattern("(?<x>a)\\k<x>"), "aa")?.[0]).toBe("aa");
  });

  it("\\A and \\Z are the whole text, whatever the multiline flag", () => {
    const text = "one\ntwo\nthree";
    expect([...findAll(compilePattern("^\\w+", { multiline: true }), text)].map((m) => m[0])).toEqual([
      "one",
      "two",
      "three",
    ]);
    expect([...findAll(compilePattern("\\A\\w+", { multiline: true }), text)].map((m) => m[0])).toEqual([
      "one",
    ]);
    expect([...findAll(compilePattern("\\w+\\Z", { multiline: true }), text)].map((m) => m[0])).toEqual([
      "three",
    ]);
    expect(search(compilePattern("\\Atwo"), text)).toBeNull();
    expect(search(compilePattern("one\\Z"), "one\n")).toBeNull();
  });

  it("a leading inline flag group becomes flags, alone or combined", () => {
    expect(search(compilePattern("(?i)abc"), "xABC")?.[0]).toBe("ABC");
    expect(compilePattern("(?m)^b").flags).toContain("m");
    expect(search(compilePattern("(?s)a.b"), "a\nb")?.[0]).toBe("a\nb");
    const p = compilePattern("(?ims)^A.B$");
    expect(p.flags).toBe("imsu");
    expect(search(p, "x\na\nB\ny")?.[0]).toBe("a\nB");
    expect(search(compilePattern("(?i)(?s)a.b"), "A\nB")?.[0]).toBe("A\nB");
  });

  it("options and inline flags add up; scoped flags go to the engine", () => {
    expect(compilePattern("(?m)a", { ignoreCase: true }).flags).toBe("imu");
    expect(search(compilePattern("(?i:a)b"), "Ab")?.[0]).toBe("Ab");
    expect(search(compilePattern("(?i:a)b"), "AB")).toBeNull();
  });

  it("Python identity escapes of punctuation, and literal braces are accepted", () => {
    expect(search(compilePattern('a\\-b\\#c\\"d'), 'a-b#c"d')?.[0]).toBe('a-b#c"d');
    expect(search(compilePattern("f{x}"), "f{x}")?.[0]).toBe("f{x}");
  });

  it("native JavaScript syntax passes through", () => {
    expect(search(compilePattern("(?<=\\$)\\d+"), "cost $42")?.[0]).toBe("42");
    expect(search(compilePattern("\\p{Lu}\\p{Ll}+"), "été Élan")?.[0]).toBe("Élan");
    expect(search(compilePattern("(?<year>\\d{4})-(?<m>\\d\\d)"), "on 2026-11")?.[0]).toBe("2026-11");
  });
});

describe("Python-only constructs are refused by name", () => {
  it.each([
    ["(?x) a b", "inline flag", "(?x)"],
    ["a*+", "possessive quantifier", "*+"],
    ["a++", "possessive quantifier", "++"],
    ["x{2}+", "possessive quantifier", "}+"],
    ["(?>a)", "atomic group", "(?>"],
    ["(a)(?(1)b|c)", "conditional group", "(?("],
    ["a(?#note)", "comment group", "(?#"],
    ["a(?i)b", "inline flags", "(?i)"],
    ["\\N{EM DASH}", "named character escape", "\\N{…}"],
    ["(?P>a)", "group syntax", "(?P>"],
    ["(?a)x", "inline flag", "(?a)"],
  ])("%s", (pattern, construct, token) => {
    const e = (() => {
      try {
        compilePattern(pattern);
      } catch (x) {
        return x;
      }
      return null;
    })();
    expect(e).toBeInstanceOf(PatternError);
    const message = (e as PatternError).message;
    expect(message).toContain(`unsupported Python-only construct: ${construct}`);
    expect(message).toContain(token);
    expect(message).toContain("JavaScript regular expression (Unicode mode)");
  });

  it("lazy quantifiers are not possessive", () => {
    expect(search(compilePattern("a+?b*?"), "aaa")?.[0]).toBe("a");
    expect(search(compilePattern("a??b"), "ab")?.[0]).toBe("ab");
  });

  it("an invalid pattern gives the engine message, never a crash", () => {
    expect(() => compilePattern("(")).toThrow(PatternError);
    expect(() => compilePattern("(")).toThrow(/Invalid regular expression/u);
    expect(() => compilePattern("[b-a]")).toThrow(PatternError);
    expect(() => compilePattern("\\1")).toThrow(PatternError);
    expect(() => compilePattern("(?P<1x>a)")).toThrow(/invalid group name/u);
  });
});

describe("replacement templates", () => {
  it("\\1, \\g<name>, \\g<N>, \\g<0>", () => {
    expect(sub("(?P<a>\\d+)-(\\w+)", "\\2:\\1 \\g<a>/\\g<1>/\\g<0>", "12-ab")).toEqual([
      "ab:12 12/12/12-ab",
      1,
    ]);
  });

  it("$ stays a literal dollar, as do $1 and $&", () => {
    expect(sub("(\\d+)", "$1 $& $$ \\1", "7")).toEqual(["$1 $& $$ 7", 1]);
    expect(sub("x", "$", "axb")).toEqual(["a$b", 1]);
  });

  it("escapes: \\n \\t \\\\ and a kept backslash before punctuation", () => {
    expect(sub("x", "a\\nb\\tc\\\\d\\.e", "x")).toEqual(["a\nb\tc\\d\\.e", 1]);
    expect(sub("x", "\\012\\0", "x")).toEqual(["\n\0", 1]);
  });

  it("an unmatched group is empty", () => {
    expect(sub("(a)|(b)", "[\\2]", "a")).toEqual(["[]", 1]);
  });

  it("count limits the replacements; empty matches advance by a code point", () => {
    const p = compilePattern("a");
    expect(substitute(p, ["X"], "aaa", 2)).toEqual(["XXa", 2]);
    expect(sub("x*", "-", "a\u{1F600}")).toEqual(["-a-\u{1F600}-", 3]);
  });

  it.each([
    ["\\q", "bad escape \\q at position 0"],
    ["\\", "bad escape (end of pattern) at position 0"],
    ["\\9", "invalid group reference 9"],
    ["\\g<nope>", "unknown group name 'nope'"],
    ["\\g<a", "missing >"],
    ["\\g", "missing <"],
  ])("template %s is refused: %s", (repl, message) => {
    expect(() => parseTemplate(repl, compilePattern("(a)"))).toThrow(PatternError);
    expect(() => parseTemplate(repl, compilePattern("(a)"))).toThrow(message);
  });
});

describe("helpers", () => {
  it("escapeLiteral and wholeWordPattern are Unicode-aware", () => {
    expect(search(compilePattern(escapeLiteral("a.b(c)")), "xa.b(c)")?.[0]).toBe("a.b(c)");
    const trouve = matcher(wholeWordPattern("naïve"));
    expect(trouve("a naïve plan")).toBe(true);
    expect(trouve("naïveté")).toBe(false);
    expect(trouve("unnaïve")).toBe(false);
  });
});

describe("guards kept", () => {
  it("pattern size and nested quantifier are refused before compilation", () => {
    expect(() => verifierRegexSure("a".repeat(2001))).toThrow(/pattern too long/u);
    expect(() => verifierRegexSure("(a+)+")).toThrow(/catastrophic backtracking/u);
    expect(() => verifierRegexSure("(a+)+")).toThrow(PatternError);
  });

  it("a pathological pattern is stopped by the thread deadline, and the next search is refused", async () => {
    installerDelaiRegex(1000);
    try {
      await avecFilCalcul(async (fil) => {
        const lent = compilePattern("(a|a)*$");
        await expect(fil.present(lent, `${"a".repeat(30)}!`)).rejects.toThrow(REGEX_LENTE);
        await expect(fil.present(compilePattern("a"), "a")).rejects.toThrow(REGEX_LENTE);
      });
    } finally {
      installerDelaiRegex(null);
    }
  }, 30_000);
});
