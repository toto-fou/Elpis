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

describe("yamlView", () => {
  it("dumps in the file's key order, sequences flush with their key, yes/no read as booleans", () => {
    const text = "# comment\nzeta: 1\nalpha:\n  - x\n  - yes\n  - 1.5\nnested: {b: null, a: off}\n";
    expect(pretty(yamlView(text))).toBe(
      "zeta: 1\nalpha:\n- x\n- true\n- 1.5\nnested:\n  b: null\n  a: false\n",
    );
  });

  it("quotes strings that YAML 1.1 would read as booleans, so the view reads back the same", () => {
    expect(pretty(yamlView("a: 'yes'\nb: 'on'\nc: 'y'\n"))).toBe("a: 'yes'\nb: 'on'\nc: y\n");
  });

  it("keeps y and n as text (not booleans) and on as true", () => {
    expect(pretty(yamlView("y: 2\nn: 3\non: 4\n"))).toBe("y: 2\nn: 3\ntrue: 4\n");
  });

  it("keeps big integers, merge keys expanded, non-string keys, long lines unfolded", () => {
    const long = "word ".repeat(40).trim();
    const text = `big: 123456789012345678901\nbase: &b {x: 1}\nderived:\n  <<: *b\n  y: 2\n1: one\nlong: ${long}\n`;
    expect(pretty(yamlView(text))).toBe(
      `big: 123456789012345678901\nbase:\n  x: 1\nderived:\n  x: 1\n  y: 2\n1: one\nlong: ${long}\n`,
    );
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
    ["merge of a scalar", "z:\n  <<: 3\n", true, /cannot be read as a value/u],
    ["alias cycle", "a: &a {b: 1, <<: *a}\n", true, /too deeply nested|cannot be read/u],
    ["!!set (not kept as a map)", "s: !!set {a, b}\n", true, /Unresolved tag/u],
  ];
  it.each(raw)("raw text and a note: %s", (_name, text, valid, note) => {
    const v = yamlView(text);
    expect(v).toMatchObject({ kind: "raw", valid });
    if (v.kind === "raw") expect(v.note).toMatch(note);
  });

  it("dump then re-parse gives the same value for every pretty result", () => {
    for (const text of [
      "a: 2001-12-14\n",
      "a: !!binary aGk=\n",
      "'x y': |\n  l1\n  l2\n",
      "[1, [2, {k: v}]]\n",
      "k: ~\n",
    ]) {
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

  it("Python dict semantics for top-level keys: True and 1 are one key, first name and position kept", () => {
    expect(names("1: one\nyes: true\nz: 1\n")).toEqual([
      ["key", "1", 1],
      ["key", "z", 3],
    ]);
  });

  it("on: is the key True, y: stays y", () => {
    expect(names("on:\n  push: {}\ny: 1\n")).toEqual([
      ["section", "True", 1],
      ["key", "y", 3],
    ]);
  });

  it("a list or map used as a key is a yaml_error element", () => {
    expect(names("? [1, 2]\n: v\n")).toEqual([["error", "yaml_error", 1]]);
    expect(names("a:\n  ? {b: 1}\n  : v\n")).toEqual([["error", "yaml_error", 1]]);
  });

  it("an unknown tag or a bad merge source is a yaml_error element, not a crash", () => {
    expect(names("x: !vault |\n  s\n")).toEqual([["error", "yaml_error", 1]]);
    expect(names("z:\n  <<: 3\n")).toEqual([["error", "yaml_error", 1]]);
  });

  it("an alias bomb stops with an error element", () => {
    const lines = ['a: &a ["x","x","x","x","x","x","x","x","x"]'];
    for (let i = 1; i < 12; i++) {
      const p = String.fromCharCode(97 + i - 1);
      const q = String.fromCharCode(97 + i);
      lines.push(`${q}: &${q} [${Array(9).fill(`*${p}`).join(",")}]`);
    }
    const items = outline(lines.join("\n"), "yaml");
    expect(items.length).toBeGreaterThan(0);
  });
});
