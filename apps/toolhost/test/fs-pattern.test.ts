// SPDX-License-Identifier: MIT
/** apps/toolhost/test/fs-pattern.test.ts — model-supplied patterns: JavaScript Unicode regex, Python spellings, Unicode word classes, flags, replacement templates, refusals, and the thread guard on a pathological pattern. */
import { describe, expect, it } from "vitest";

import { avecFilCalcul, installerDelaiRegex, REGEX_LENTE } from "../src/files/calcul-execution";
import { traiter } from "../src/files/calcul-fil";
import {
  compilePattern,
  escapeLiteral,
  matcher,
  matches,
  parseTemplate,
  PatternError,
  substitute,
  toRegExp,
} from "../src/mcp/fs/pattern";
import type { ModelPattern, PatternOptions } from "../src/mcp/fs/pattern";
import { verifierRegexSure } from "../src/mcp/fs/edition";

/** First match at or after `from`. */
function first(p: ModelPattern, text: string, from = 0): RegExpExecArray | null {
  const re = toRegExp(p);
  re.lastIndex = from;
  return re.exec(text);
}

function all(pattern: string, text: string, options?: PatternOptions): string[] {
  return [...text.matchAll(toRegExp(compilePattern(pattern, options)))].map((m) => m[0]);
}

function sub(pattern: string, repl: string, text: string, options?: PatternOptions): [string, number] {
  const p = compilePattern(pattern, options);
  return substitute(p, parseTemplate(repl, p), text);
}

function refused(pattern: string): PatternError {
  try {
    compilePattern(pattern);
  } catch (e) {
    expect(e).toBeInstanceOf(PatternError);
    return e as PatternError;
  }
  throw new Error(`pattern accepted: ${pattern}`);
}

describe("Python spellings", () => {
  it("(?P<name>…) and (?P=name)", () => {
    const p = compilePattern("(?P<q>['\"]).*?(?P=q)");
    expect(first(p, `say "hi" now`)?.[0]).toBe('"hi"');
    expect(p.names).toEqual(["q"]);
    expect(first(compilePattern("(?<x>a)\\k<x>"), "aa")?.[0]).toBe("aa");
  });

  it("\\A and \\Z are the whole text, whatever the multiline flag", () => {
    const text = "one\ntwo\nthree";
    expect(all("^\\w+", text, { multiline: true })).toEqual(["one", "two", "three"]);
    expect(all("\\A\\w+", text, { multiline: true })).toEqual(["one"]);
    expect(all("\\w+\\Z", text, { multiline: true })).toEqual(["three"]);
    expect(all("\\w+\\z", text, { multiline: true })).toEqual(["three"]);
    expect(first(compilePattern("\\Atwo"), text)).toBeNull();
    expect(first(compilePattern("one\\Z"), "one\n")).toBeNull();
  });

  it("an escaped backslash followed by A is a literal backslash and A", () => {
    expect(first(compilePattern("\\\\A"), "x\\A")?.[0]).toBe("\\A");
    expect(first(compilePattern("\\\\A"), "A")).toBeNull();
  });

  it("a leading inline flag group becomes flags, alone or combined", () => {
    expect(first(compilePattern("(?i)abc"), "xABC")?.[0]).toBe("ABC");
    expect(compilePattern("(?m)^b").flags).toContain("m");
    expect(first(compilePattern("(?s)a.b"), "a\nb")?.[0]).toBe("a\nb");
    const p = compilePattern("(?ims)^A.B$");
    expect(p.flags).toBe("imsu");
    expect(first(p, "x\na\nB\ny")?.[0]).toBe("a\nB");
    expect(first(compilePattern("(?i)(?s)a.b"), "A\nB")?.[0]).toBe("A\nB");
  });

  it("options and inline flags add up; scoped flags go to the engine", () => {
    expect(compilePattern("(?m)a", { ignoreCase: true }).flags).toBe("imu");
    expect(first(compilePattern("(?i:a)b"), "Ab")?.[0]).toBe("Ab");
    expect(first(compilePattern("(?i:a)b"), "AB")).toBeNull();
  });

  it("Python identity escapes of punctuation, literal braces and {,n} are accepted", () => {
    expect(first(compilePattern('a\\-b\\#c\\"d'), 'a-b#c"d')?.[0]).toBe('a-b#c"d');
    expect(first(compilePattern("f{x}"), "f{x}")?.[0]).toBe("f{x}");
    expect(first(compilePattern("a{,2}b"), "aaab")?.[0]).toBe("aab");
  });

  it("a Python spelling inside a character class is left alone", () => {
    expect(first(compilePattern("[(?P<]+"), "x(?P<y")?.[0]).toBe("(?P<");
  });

  it("native JavaScript syntax passes through, including names the engine accepts", () => {
    expect(first(compilePattern("(?<=\\$)\\d+"), "cost $42")?.[0]).toBe("42");
    expect(first(compilePattern("\\p{Lu}\\p{Ll}+"), "été Élan")?.[0]).toBe("Élan");
    const p = compilePattern("(?<été>a)(?<$x>b)");
    expect([p.groups, p.names]).toEqual([2, ["été", "$x"]]);
    expect(sub("(?<été>a)b", "[\\g<été>]", "ab")).toEqual(["[a]", 1]);
    expect(compilePattern("(?<n>a)|(?<n>b)").names).toEqual(["n"]);
    expect(sub("(?<n>a)|(?<n>b)", "[\\g<n>]", "ab")).toEqual(["[a][b]", 2]);
  });

  it("groups are counted by the engine", () => {
    expect(compilePattern("(a)(?:b)(?<c>d)(?=e)([f])\\(").groups).toBe(3);
    expect(compilePattern("[(]x\\(").groups).toBe(0);
  });
});

describe("word classes count letters and digits of any script", () => {
  it("\\b and \\B", () => {
    expect(all("\\bpar\\b", "séparé par")).toEqual(["par"]);
    expect(all("\\Bpar\\B", "séparé par")).toEqual(["par"]);
    expect(all("\\bnaïve\\b", "a naïve plan, naïveté")).toEqual(["naïve"]);
  });

  it("\\w and \\W outside a class", () => {
    expect(all("\\w+", "réservé 日本語_1 x")).toEqual(["réservé", "日本語_1", "x"]);
    expect(all("\\W+", "ab, cd")).toEqual([", "]);
  });

  it("\\w inside a class, and \\d stays ASCII", () => {
    expect(all("[\\w-]+", "réservé-x y")).toEqual(["réservé-x", "y"]);
    expect(all("\\d+", "12 ٣٤")).toEqual(["12"]);
    expect(() => compilePattern("[\\w-z]")).toThrow(PatternError);
  });

  it("\\W inside a class is refused with the advice", () => {
    expect(refused("[\\W]").message).toContain("[^\\p{L}\\p{N}_]");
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
    const message = refused(pattern).message;
    expect(message).toContain(`unsupported construct: ${construct}`);
    expect(message).toContain(token);
    expect(message).toContain("JavaScript regular expression");
  });

  it("lazy quantifiers are not possessive", () => {
    expect(first(compilePattern("a+?b*?"), "aaa")?.[0]).toBe("a");
    expect(first(compilePattern("a??b"), "ab")?.[0]).toBe("ab");
  });

  it("character classes the engine cannot read are refused, not reinterpreted", () => {
    for (const p of ["[]a]", "[^]]", "[[:alpha:]]", "[a-z&&[^b]]", "a]"])
      expect(() => compilePattern(p)).toThrow(PatternError);
  });

  it("an invalid pattern gives the engine message without the translated source", () => {
    const message = refused("(?P<n>a").message;
    expect(message).toBe("Invalid regular expression: Unterminated group");
    expect(refused("[b-a]").message).not.toContain("/");
    expect(() => compilePattern("\\1")).toThrow(PatternError);
    expect(refused("(?P<1x>a)").message).toContain("Invalid capture group name");
  });
});

describe("replacement templates", () => {
  it("\\1, \\g<name>, \\g<N>, \\g<0>", () => {
    expect(sub("(?P<a>\\d+)-(\\w+)", "\\2:\\1 \\g<a>/\\g<1>/\\g<0>", "12-ab")).toEqual([
      "ab:12 12/12/12-ab",
      1,
    ]);
  });

  it("$ is always a literal dollar: $1, $$ and $& stay text", () => {
    expect(sub("(\\d+)", "$1 $& $$ \\1", "7")).toEqual(["$1 $& $$ 7", 1]);
    expect(sub("x", "$", "axb")).toEqual(["a$b", 1]);
  });

  it("\\n \\t \\r \\\\ are the only other escapes", () => {
    expect(sub("x", "a\\nb\\tc\\\\d\\re", "x")).toEqual(["a\nb\tc\\d\re", 1]);
    for (const bad of ["\\.", "\\a", "\\b", "\\f", "\\v", "\\$"])
      expect(() => parseTemplate(bad, compilePattern("x"))).toThrow(/bad escape/u);
  });

  it("\\0 is refused and points to \\g<0>", () => {
    expect(() => parseTemplate("\\0", compilePattern("x"))).toThrow(/\\g<0>/u);
    expect(() => parseTemplate("\\012", compilePattern("x"))).toThrow(PatternError);
  });

  it("an unmatched group is empty", () => {
    expect(sub("(a)|(b)", "[\\2]", "a")).toEqual(["[]", 1]);
  });

  it("count limits the replacements; empty matches advance by a code point", () => {
    const p = compilePattern("a");
    expect(substitute(p, ["X"], "aaa", 2)).toEqual(["XXa", 2]);
    expect(sub("x*", "-", "a\u{1F600}")).toEqual(["-a-\u{1F600}-", 3]);
  });

  it("an empty match never falls between the two halves of a surrogate pair", () => {
    expect(sub("\\B", ".", "x\u{1F600}y \u{1F600}")).toEqual(["x\u{1F600}y .\u{1F600}.", 2]);
    expect(sub("(?<![x])(?![x])", ".", "x\u{1F600}y")).toEqual(["x\u{1F600}.y.", 2]);
  });

  it("an empty match inside a surrogate pair is no match, in place and for the thread's lines and presence", async () => {
    const p = compilePattern("\\B");
    expect([matcher(p)("x\u{1F600}y"), matcher(p)("\u{1F600}")]).toEqual([false, true]);
    expect(
      await traiter({ id: 1, op: "regex", motif: p, action: { quoi: "present", texte: "x\u{1F600}y" } }),
    ).toEqual({
      id: 1,
      regex: false,
    });
    expect(
      await traiter({
        id: 2,
        op: "regex",
        motif: p,
        action: { quoi: "lignes", texte: "x\u{1F600}y\u{1F600}", longueurs: Uint32Array.from([4, 2]) },
      }),
    ).toEqual({ id: 2, regex: Uint32Array.from([1]) });
  });

  it("match positions never fall inside a surrogate pair, in place and as the thread reports them", async () => {
    const p = compilePattern("\\B");
    const text = "x\u{1F600}y \u{1F600}";
    expect([...matches(p, text)].map((m) => m.index)).toEqual([5, 7]);
    expect(
      await traiter({ id: 1, op: "regex", motif: p, action: { quoi: "occurrences", texte: text } }),
    ).toEqual({
      id: 1,
      regex: Uint32Array.from([5, 5, 7, 7]),
    });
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
  it("escapeLiteral escapes only syntax characters", () => {
    expect(first(compilePattern(escapeLiteral("a.b(c)")), "xa.b(c)")?.[0]).toBe("a.b(c)");
  });

  it("a search starts at lastIndex and every call gets a fresh RegExp", () => {
    const p = compilePattern("a");
    expect(first(p, "aXa", 1)?.index).toBe(2);
    expect(toRegExp(p)).not.toBe(toRegExp(p));
    expect(toRegExp(p).lastIndex).toBe(0);
    const trouve = matcher(p);
    expect([trouve("a"), trouve("a"), trouve("b")]).toEqual([true, true, false]);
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

describe("compiling never runs the model's pattern", () => {
  it("a heavily nested optional pattern compiles at once and keeps its group count", () => {
    const debut = performance.now();
    const p = compilePattern("(?:(?:(a?){100}){100}){100}");
    expect(performance.now() - debut).toBeLessThan(50);
    expect(p.groups).toBe(1);
  });
  it("a very deeply nested pattern compiles without being run", () => {
    const deep = `${"(?:".repeat(20000)}a${")".repeat(20000)}`;
    expect(compilePattern(deep).groups).toBe(0);
  });
});
