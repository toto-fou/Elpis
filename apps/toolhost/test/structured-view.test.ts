// SPDX-License-Identifier: MIT
/** apps/toolhost/test/structured-view.test.ts — read_file json/yaml views: pretty only when faithful, raw text with a note otherwise. */
import { describe, expect, it } from "vitest";

import { outline } from "../src/mcp/fs/code";
import { jsonView, yamlView } from "../src/mcp/fs/structured-view";

const pretty = (v: ReturnType<typeof jsonView>): string => {
  if (v.kind !== "pretty") throw new Error(`expected a pretty view, got: ${v.note}`);
  return v.content;
};

describe("jsonView: faithful files give the output Python's json.dumps(indent=2, ensure_ascii=False) gave", () => {
  const cases: readonly [string, string, string][] = [
    [
      "nested and indented",
      '{"a":{"b":[1,2,{"c":null}]},"d":true}',
      '{\n  "a": {\n    "b": [\n      1,\n      2,\n      {\n        "c": null\n      }\n    ]\n  },\n  "d": true\n}',
    ],
    [
      "empty containers",
      '{"a":[],"b":{},"c":[[],{}]}',
      '{\n  "a": [],\n  "b": {},\n  "c": [\n    [],\n    {}\n  ]\n}',
    ],
    ["non-ASCII kept as is", '{"é":"日本語 \\u00e9 \\ud83d\\ude00"}', '{\n  "é": "日本語 é 😀"\n}'],
    [
      "control characters and quotes escaped",
      '{"t":"a\\tb\\n\\u0001\\"\\\\/"}',
      '{\n  "t": "a\\tb\\n\\u0001\\"\\\\/"\n}',
    ],
    ["key order kept", '{"b":1,"a":2,"B":3}', '{\n  "b": 1,\n  "a": 2,\n  "B": 3\n}'],
    [
      "decimals, negatives and big-but-safe integers",
      "[2.5,-1,0,0.1,9007199254740991]",
      "[\n  2.5,\n  -1,\n  0,\n  0.1,\n  9007199254740991\n]",
    ],
    ["scalar document", '"x"', '"x"'],
    ["single integer-like key", '{"1":"a"}', '{\n  "1": "a"\n}'],
  ];
  it.each(cases)("%s", (_name, text, expected) => {
    expect(pretty(jsonView(text))).toBe(expected);
  });
});

describe("jsonView: anything that would not read back as written gives the raw text and a note", () => {
  const unfaithful: readonly [string, string, RegExp][] = [
    ["float written with .0", '{"v": 1.0}', /number 1\.0/u],
    ["exponent", "[1e3]", /number 1e3/u],
    ["integer above 2^53", '{"id": 9007199254740993}', /number 9007199254740993/u],
    ["negative zero", "[-0]", /number -0/u],
    ["overflow to infinity", "[1e400]", /number 1e400/u],
    ["trailing zero decimals", "[1.50]", /number 1\.50/u],
    ["integer-like keys that JS would reorder", '{"b":1,"2":2,"1":3}', /reordered/u],
  ];
  it.each(unfaithful)("%s", (_name, text, note) => {
    const v = jsonView(text);
    expect(v).toMatchObject({ kind: "raw", valid: true });
    if (v.kind === "raw") expect(v.note).toMatch(note);
  });

  it.each([
    ["NaN literal", "[NaN]"],
    ["trailing comma", "[1,]"],
    ["empty text", ""],
    ["single quotes", "{'a': 1}"],
  ])("not valid JSON: %s", (_name, text) => {
    const v = jsonView(text);
    expect(v).toMatchObject({ kind: "raw", valid: false });
    if (v.kind === "raw") expect(v.note).toMatch(/^Not valid JSON: /u);
  });
});

/** Classic alias bomb: 9 levels of 9 aliases each (9^9 values once expanded). */
const ALIAS_BOMB = ['a: &a0 ["x","x","x","x","x","x","x","x","x"]']
  .concat(Array.from({ length: 9 }, (_, i) => `a${i + 1}: &a${i + 1} [${Array(9).fill(`*a${i}`).join(",")}]`))
  .join("\n");

describe("yamlView", () => {
  it("an alias bomb is refused quickly: raw text and a note", () => {
    const t0 = performance.now();
    const v = yamlView(ALIAS_BOMB);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(v).toMatchObject({ kind: "raw", valid: true });
    if (v.kind === "raw") expect(v.note).toMatch(/Excessive alias count/u);
  });

  it("dumps in the file's key order, yes/no stay text (YAML 1.2)", () => {
    const text = "# comment\nzeta: 1\nalpha:\n  - x\n  - yes\n  - 1.5\nnested: {b: null, a: off}\n";
    expect(pretty(yamlView(text))).toBe(
      "zeta: 1\nalpha:\n  - x\n  - yes\n  - 1.5\nnested:\n  b: null\n  a: off\n",
    );
  });

  it("keeps on: as a key and true as a boolean", () => {
    expect(pretty(yamlView("on: yes\nb: true\n"))).toBe("on: yes\nb: true\n");
  });

  it("keeps big integers and non-string keys", () => {
    const text = "big: 123456789012345678901\nbase: {x: 1}\n1: one\n";
    expect(pretty(yamlView(text))).toBe("big: 123456789012345678901\nbase:\n  x: 1\n1: one\n");
  });

  it("keeps a shared list shared (anchor and alias)", () => {
    expect(pretty(yamlView("a: &x [1, 2]\nb: *x\n"))).toBe("a: &a1\n  - 1\n  - 2\nb: *a1\n");
  });

  const raw: readonly [string, string, boolean, RegExp][] = [
    ["parse error", "a: [1, 2\n", false, /^Not valid YAML: /u],
    ["duplicate keys", "a: 1\na: 2\n", false, /must be unique/u],
    ["several documents", "a: 1\n---\nb: 2\n", true, /several YAML documents/u],
    ["unresolved tag", "x: !vault |\n  secret\n", true, /Unresolved tag/u],
    ["empty file", "# only a comment\n", true, /no YAML document/u],
    ["float written like an integer", "version: 1.0\n", true, /would not read back/u],
    ["exponent float", "n: 1e3\n", true, /would not read back/u],
  ];
  it.each(raw)("raw text and a note: %s", (_name, text, valid, note) => {
    const v = yamlView(text);
    expect(v).toMatchObject({ kind: "raw", valid });
    if (v.kind === "raw") expect(v.note).toMatch(note);
  });

  it("dump then re-parse gives the same value for every pretty result", () => {
    for (const text of ["a: 2001-12-14\n", "[1, [2, {k: v}]]\n", "'x y': |\n  l1\n  l2\n", "k: ~\n"]) {
      const first = yamlView(text);
      expect(first.kind, text).toBe("pretty");
      const again = yamlView(pretty(first));
      expect(pretty(again), text).toBe(pretty(first));
    }
  });
});

describe("code tool outline of a YAML file", () => {
  const names = (text: string): unknown[] =>
    outline(text, "yaml").map((i) => [i["kind"], i["name"], i["line"]]);

  it("keys keep their real names: on, yes, numbers, null", () => {
    expect(names("on:\n  push: {}\nyes: 1\n1: one\ntrue: t\n~: n\n")).toEqual([
      ["section", "on", 1],
      ["key", "yes", 3],
      ["key", "1", 4],
      ["key", "true", 5],
      ["key", "null", 6],
    ]);
  });

  it("an unknown tag is a yaml_error element, not a crash", () => {
    expect(names("x: !vault |\n  s\n")).toEqual([["error", "yaml_error", 1]]);
  });

  it("an alias bomb is refused quickly with a yaml_error element", () => {
    const t0 = performance.now();
    const items = outline(ALIAS_BOMB, "yaml");
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(items).toMatchObject([{ kind: "error", name: "yaml_error" }]);
  });
});
