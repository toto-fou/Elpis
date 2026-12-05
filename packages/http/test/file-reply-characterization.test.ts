// SPDX-License-Identifier: MIT
/** packages/http/test/file-reply-characterization.test.ts — Range header pieces and Content-Disposition names of a file reply, form by form. */
import { describe, expect, it } from "vitest";

import { contentDisposition, parseRangeHeader, PlageInsatisfiable, PlageMalformee } from "../src";

function ranges(header: string, size: number): unknown {
  try {
    return parseRangeHeader(header, size);
  } catch (e) {
    if (e instanceof PlageMalformee) return `malformed: ${e.contenu}`;
    if (e instanceof PlageInsatisfiable) return `unsatisfiable: ${e.taille}`;
    throw e;
  }
}

describe("Range header: forms of the numbers", () => {
  const rows: readonly (readonly [string, number, unknown])[] = [
    ["bytes=00-01", 10, [[0, 2]]],
    ["bytes=0-3\u0085", 10, [[0, 4]]],
    ["bytes=+1-2", 10, [[1, 3]]],
    ["bytes=0-+3", 10, [[0, 4]]],
    ["bytes=-+2", 10, [[8, 10]]],
    ["bytes=--5", 10, "unsatisfiable: 10"],
    ["bytes=1_0-20", 100, [[10, 21]]],
    ["bytes=1_0-", 100, [[10, 100]]],
    ["bytes=0-1_0", 100, [[0, 11]]],
    ["bytes=٣-٥", 10, [[3, 6]]],
    ["bytes=-٢", 10, [[8, 10]]],
  ];
  it.each(rows)("%j of %i bytes", (header, size, expected) => {
    expect(ranges(header, size)).toEqual(expected);
  });
});

describe("Content-Disposition: a name kept as is or percent-encoded", () => {
  const rows: readonly (readonly [string, string])[] = [
    ["~tilde", 'attachment; filename="~tilde"'],
    ["a/b", 'attachment; filename="a/b"'],
    ["a(1).txt", "attachment; filename*=utf-8''a%281%29.txt"],
    ["it's.txt", "attachment; filename*=utf-8''it%27s.txt"],
    ["x*y", "attachment; filename*=utf-8''x%2Ay"],
    ["hi!", "attachment; filename*=utf-8''hi%21"],
    ["a+b", "attachment; filename*=utf-8''a%2Bb"],
    ["a%b", "attachment; filename*=utf-8''a%25b"],
    ["a%2Fb", "attachment; filename*=utf-8''a%252Fb"],
  ];
  it.each(rows)("%j", (name, header) => {
    expect(contentDisposition(name)).toBe(header);
  });

  it("a name holding a lone surrogate throws", () => {
    expect(() => contentDisposition("x\ud800")).toThrow(
      new RangeError("'utf-8' codec can't encode character: surrogates not allowed"),
    );
  });
});
