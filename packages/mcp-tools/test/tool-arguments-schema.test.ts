// SPDX-License-Identifier: MIT
/** packages/mcp-tools/test/tool-arguments-schema.test.ts — the tool-argument boundary: form tables per constructor, the correction envelope, a seeded proof over 10,000 values, the agreement check, and the typed path of the tool server. */
import { isDeepStrictEqual } from "node:util";

import type { Dict } from "@elpis/common";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { typedToolFromGolden } from "../src/goldens";
import type { Golden } from "../src/goldens";
import { ResultatBrut, ServeurOutils } from "../src/serveur";
import type { ContexteAppel } from "../src/contexte";
import {
  argumentNamesDisagreements,
  boolean,
  choice,
  forwarded,
  integer,
  invalidArguments,
  list,
  map,
  number,
  parseToolArguments,
  readToolArguments,
  text,
} from "../src/tool-arguments-schema";
import type { ArgumentSchema } from "../src/tool-arguments-schema";
import { argumentsDisagreements } from "./tool-arguments-agreement";

/** The float wrapper of the "valeurs" decoding is a number object; `Object(n)` builds one without the decoder. */
const float = (n: number): unknown => Object(n);

/** What one argument read by `schema` gives: its value, or `!` followed by what was expected. */
function read(schema: ArgumentSchema<unknown>, value: unknown): unknown {
  const r = readToolArguments(z.strictObject({ a: schema }), { a: value });
  if (r.ok) return r.value["a"];
  return r.issues.map((i) =>
    i.problem === "mismatch" ? `!${i.path.join(".")}: ${i.expected}` : `!${i.path.join(".")}: ${i.problem}`,
  );
}

type Table = readonly (readonly [unknown, unknown])[];

function expectTable(schema: ArgumentSchema<unknown>, table: Table): void {
  for (const [form, expected] of table) expect(read(schema, form), String(form)).toStrictEqual(expected);
}

describe("constructors: form → value, or what was expected", () => {
  it("integer: JSON whole numbers, integral floats, ASCII digit text with sign, `.0` and white space", () => {
    const no = ["!a: an integer"];
    expectTable(integer(), [
      [5, 5],
      [-3, -3],
      [-0, 0],
      [float(5), 5],
      [float(-0), 0],
      ["5", 5],
      [" 5 ", 5],
      ["+5", 5],
      ["05", 5],
      ["5.0", 5],
      ["5.00", 5],
      ["-0", 0],
      [" 5　", 5],
      [5.5, no],
      [float(5.5), no],
      [1e300, no],
      [2 ** 53, no],
      [12345678901234567890n, no],
      ["9007199254740993", no],
      ["\uFEFF5", no],
      ["5.", no],
      ["5.5", no],
      ["1_000", no],
      ["٥", no],
      ["0x10", no],
      ["1e3", no],
      ["", no],
      ["abc", no],
      [true, no],
      [false, no],
      [null, no],
      [[5], no],
      [{}, no],
      [NaN, no],
      [Infinity, no],
    ]);
    expectTable(integer({ min: 30 }), [
      [30, 30],
      ["120", 120],
      [29, ["!a: an integer of at least 30"]],
    ]);
    expectTable(integer({ min: 1, max: 200 }), [
      [200, 200],
      [0, ["!a: an integer from 1 to 200"]],
      [201, ["!a: an integer from 1 to 200"]],
    ]);
    expectTable(integer({ max: 4 }), [[5, ["!a: an integer of at most 4"]]]);
  });

  it("number: finite JSON numbers and decimal text; no booleans, nan, inf or underscores", () => {
    const no = ["!a: a number"];
    expectTable(number(), [
      [5, 5],
      [2.5, 2.5],
      [float(5), 5],
      ["2.5", 2.5],
      [" 2.5 ", 2.5],
      ["1e3", 1000],
      [".5", 0.5],
      ["5.", 5],
      ["+1.5", 1.5],
      ["nan", no],
      ["inf", no],
      ["Infinity", no],
      ["1_0.5", no],
      ["", no],
      ["abc", no],
      [true, no],
      [null, no],
      [[1], no],
      [NaN, no],
      [Infinity, no],
      [10n, 10],
    ]);
  });

  it("boolean: JSON booleans, 0 and 1, the words 1 t y on yes true / 0 f n no off false in any case", () => {
    const no = ["!a: true or false"];
    expectTable(boolean(), [
      [true, true],
      [false, false],
      [1, true],
      [0, false],
      [float(1), true],
      ["true", true],
      ["FALSE", false],
      ["Yes", true],
      ["no", false],
      ["y", true],
      ["n", false],
      ["t", true],
      ["f", false],
      ["oN", true],
      ["off", false],
      ["1", true],
      ["0", false],
      [2, no],
      [0.5, no],
      [" true ", no],
      ["oui", no],
      ["", no],
      [null, no],
      [[], no],
      [{}, no],
    ]);
  });

  it("text and choice: text as written; a choice exactly", () => {
    expectTable(text(), [
      ["a", "a"],
      ["", ""],
      [" a ", " a "],
      [5, ["!a: text"]],
      [true, ["!a: text"]],
      [null, ["!a: text"]],
      [["a"], ["!a: text"]],
      [{}, ["!a: text"]],
    ]);
    const no = ['!a: one of "", "json", "yaml"'];
    expectTable(choice("", "json", "yaml"), [
      ["json", "json"],
      ["", ""],
      ["JSON", no],
      [" json", no],
      [null, no],
      [1, no],
    ]);
  });

  it("forwarded: any value as decoded (number objects read as numbers, long integers as their nearest number)", () => {
    expectTable(forwarded(), [
      [5, 5],
      ["x", "x"],
      [null, null],
      [
        [1, float(2)],
        [1, 2],
      ],
      [{ a: 1 }, { a: 1 }],
      [10n, 10],
      [[{ end_line: 12345678901234567890n }], [{ end_line: Number(12345678901234567890n) }]],
    ]);
  });

  it("list: a JSON array, each item read; with `fromText` and `single`, a JSON array written as text and a single value", () => {
    expectTable(list(text()), [
      [
        ["a", "b"],
        ["a", "b"],
      ],
      [[], []],
      ["a", ["!a: a list"]],
      ['["a"]', ["!a: a list"]],
      [null, ["!a: a list"]],
      [
        [1, "b", 2],
        ["!a.0: text", "!a.2: text"],
      ],
    ]);
    expectTable(list(list(integer())), [
      [[[1, "2"]], [[1, 2]]],
      [[[1, "x"]], ["!a.0.1: an integer"]],
      [[1], ["!a.0: a list"]],
    ]);
    expectTable(list(forwarded(), { fromText: true, single: true }), [
      ['["a", 1]', ["a", 1]],
      [' ["a"] ', ["a"]],
      ["a", ["a"]],
      ["  ", []],
      ["[bad", ["[bad"]],
      ['{"q": 1}', ['{"q": 1}']],
      [{ q: 1 }, [{ q: 1 }]],
      [5, [5]],
      [null, ["!a: a list"]],
    ]);
  });

  it("map: a JSON object with any keys, each value read; an own `__proto__` key stays a plain key", () => {
    expectTable(map(text()), [
      [{ A: "1" }, { A: "1" }],
      [{}, {}],
      [{ A: 1 }, ["!a.A: text"]],
      ['{"A": "1"}', ["!a: an object"]],
      [[], ["!a: an object"]],
      [null, ["!a: an object"]],
    ]);
    expectTable(map(number()), [
      [
        { x: "1", y: 2.5 },
        { x: 1, y: 2.5 },
      ],
    ]);
    const own = read(map(text()), JSON.parse('{"__proto__": "x"}'));
    expect(Object.getPrototypeOf(own)).toBe(Object.prototype);
    expect(Object.entries(own as object)).toStrictEqual([["__proto__", "x"]]);
  });

  it("native modifiers: a default for an absent argument (null refused), `null` where declared", () => {
    const args = z.strictObject({
      n: integer().default(5),
      cwd: text().nullable().default(null),
      flag: boolean()
        .nullish()
        .transform((v) => v ?? false),
      paths: list(text()).default(() => []),
    });
    const ok = (v: unknown): unknown => {
      const r = readToolArguments(args, v);
      return r.ok ? r.value : r.issues;
    };
    expect(ok({})).toStrictEqual({ n: 5, cwd: null, flag: false, paths: [] });
    expect(ok({ cwd: null, flag: null, paths: ["a"] })).toStrictEqual({
      n: 5,
      cwd: null,
      flag: false,
      paths: ["a"],
    });
    expect(ok({ n: null })).toStrictEqual([
      { path: ["n"], problem: "mismatch", expected: "an integer", received: null },
    ]);
    const first = readToolArguments(args, {});
    const second = readToolArguments(args, {});
    expect(first.ok && second.ok && first.value.paths !== second.value.paths).toBe(true);
  });
});

const READ_FILE = z.strictObject({
  path: text().default(""),
  max_chars: integer().default(20_000),
  line_ranges: list(list(integer())).default(() => []),
});
const fix = (tool: string): string => `Call ${tool} again with these arguments corrected.`;
const refusal = (tool: string, message: string): Dict => ({
  ok: false,
  error: "invalid_argument",
  message: `${tool}: ${message}`,
  fix: fix(tool),
});

describe("parseToolArguments and the correction envelope", () => {
  it("one envelope per call: issues in declared order, then unknown arguments with the accepted names", () => {
    const table: readonly (readonly [unknown, unknown])[] = [
      [{ max_chars: "abc" }, refusal("read_file", 'max_chars: expected an integer, got "abc"')],
      [{ line_ranges: [[1, "x"]] }, refusal("read_file", 'line_ranges.0.1: expected an integer, got "x"')],
      [
        { foo: 1, path: 5, max_chars: true, bar: [1] },
        refusal(
          "read_file",
          "path: expected text, got 5; max_chars: expected an integer, got true; " +
            "foo: unknown argument; bar: unknown argument (accepted: path, max_chars, line_ranges)",
        ),
      ],
      [
        { max_chars: 12345678901234567890n },
        refusal("read_file", "max_chars: expected an integer, got 12345678901234567000"),
      ],
      [{ max_chars: NaN }, refusal("read_file", "max_chars: expected an integer, got NaN")],
      [
        { max_chars: "é".repeat(60) },
        refusal("read_file", `max_chars: expected an integer, got "${"é".repeat(48)}…`),
      ],
      [{ path: { a: "\n" } }, refusal("read_file", 'path: expected text, got {"a":"\\n"}')],
      [[1], refusal("read_file", "arguments: expected an object, got [1]")],
      [null, refusal("read_file", "arguments: expected an object, got null")],
    ];
    for (const [decoded, expected] of table)
      expect(
        parseToolArguments("read_file", READ_FILE, decoded),
        JSON.stringify(String(decoded)),
      ).toStrictEqual({
        ok: false,
        refusal: expected,
      });
    const shell = z.strictObject({ command: text(), env: map(text()).default(() => ({})) });
    expect(parseToolArguments("execute_shell", shell, { env: { A: 1 } })).toStrictEqual({
      ok: false,
      refusal: refusal("execute_shell", "command: required; env.A: expected text, got 1"),
    });
    expect(parseToolArguments("read_file", READ_FILE, { max_chars: float(5) })).toStrictEqual({
      ok: true,
      value: { path: "", max_chars: 5, line_ranges: [] },
    });
  });

  it("arguments ignored rather than refused when the tool's object is not strict; a forwarded argument is never echoed", () => {
    const loose = z.object({ prompt: text().default("") });
    expect(parseToolArguments("generate_image", loose, { prompt: "x", extra: 1 })).toStrictEqual({
      ok: true,
      value: { prompt: "x" },
    });
    expect(parseToolArguments("docx_create", z.strictObject({ path: forwarded() }), {})).toStrictEqual({
      ok: false,
      refusal: refusal("docx_create", "path: required"),
    });
  });

  it("the envelope builder alone, for a refusal decided before any schema (argument text that is no object)", () => {
    expect(
      invalidArguments("t", [{ path: [], problem: "mismatch", expected: "an object", received: "x" }]),
    ).toStrictEqual(refusal("t", 'arguments: expected an object, got "x"'));
  });
});

/** Deterministic generator (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TEXTS = [
  "",
  " ",
  "5",
  " 5 ",
  "+5",
  "5.0",
  "1_000",
  "٥",
  "nan",
  "inf",
  "true",
  "TRUE",
  "no",
  " yes ",
  "json",
  '["a", 2]',
  "[bad",
  "é".repeat(70),
  "\uFEFF1",
  "a",
];
const KEYS = ["n", "x", "flag", "s", "c", "l", "loose", "m", "f", "__proto__", "constructor", "extra"];

function value(r: () => number, depth: number): unknown {
  const k = Math.floor(r() * (depth > 2 ? 9 : 12));
  const n = [0, 1, -1, 5, 5.5, -0, 2 ** 53, 1e300, NaN, Infinity][Math.floor(r() * 10)] ?? 0;
  switch (k) {
    case 0:
      return n;
    case 1:
      return float(n);
    case 2:
      return BigInt(Math.floor(r() * 1000)) * 10n ** 18n;
    case 3:
    case 4:
      return TEXTS[Math.floor(r() * TEXTS.length)];
    case 5:
      return r() < 0.5;
    case 6:
      return null;
    case 7:
    case 8:
      return String(Math.floor(r() * 300));
    case 9:
      return Array.from({ length: Math.floor(r() * 4) }, () => value(r, depth + 1));
    default:
      return object(r, depth + 1);
  }
}

function object(r: () => number, depth: number): Dict {
  const o: Dict = {};
  for (let i = Math.floor(r() * 5); i > 0; i--) {
    const key = KEYS[Math.floor(r() * KEYS.length)] ?? "x";
    Object.defineProperty(o, key, {
      value: value(r, depth),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return o;
}

describe("proof: 10,000 seeded calls", () => {
  it("each gives a typed value or the correction envelope, never throws, never changes its input", () => {
    const schema = z.strictObject({
      n: integer({ min: 0 }).default(1),
      x: number().nullable().default(null),
      flag: boolean().default(false),
      s: text().default(""),
      c: choice("a", "b").default("a"),
      l: list(text()).default(() => []),
      loose: list(forwarded(), { fromText: true, single: true }).default(() => []),
      m: map(text()).default(() => ({})),
      f: forwarded().default(null),
    });
    const r = seeded(44);
    let accepted = 0;
    for (let i = 0; i < 10_000; i++) {
      const input = r() < 0.9 ? object(r, 0) : value(r, 0);
      const before = structuredClone(input);
      const out = parseToolArguments("t", schema, input);
      expect(isDeepStrictEqual(input, before)).toBe(true);
      if (!out.ok) {
        expect(Object.keys(out.refusal)).toStrictEqual(["ok", "error", "message", "fix"]);
        expect(out.refusal["error"]).toBe("invalid_argument");
        expect(String(out.refusal["message"])).toMatch(/^t: [^\n]+$/u);
        continue;
      }
      accepted++;
      const v = out.value;
      expect(Number.isSafeInteger(v.n) && v.n >= 0).toBe(true);
      expect(v.x === null || Number.isFinite(v.x)).toBe(true);
      expect([typeof v.flag, typeof v.s, ["a", "b"].includes(v.c)]).toStrictEqual([
        "boolean",
        "string",
        true,
      ]);
      expect(v.l.every((e) => typeof e === "string") && Array.isArray(v.loose)).toBe(true);
      expect(Object.values(v.m).every((e) => typeof e === "string")).toBe(true);
    }
    expect(accepted).toBeGreaterThan(1000);
  });
});

const PUBLISHED: Dict = {
  type: "object",
  additionalProperties: false,
  required: ["path"],
  properties: {
    path: { type: "string" },
    max_chars: { type: "integer", default: 20000 },
    ignore_case: { type: "boolean", default: true },
    format: { type: "string", enum: ["", "json", "yaml"], default: "" },
    paths: { type: "array", items: { type: "string" }, default: [] },
    cwd: { anyOf: [{ type: "string" }, { type: "null" }], default: null },
  },
};
const AGREEING = {
  path: text(),
  max_chars: integer().default(20_000),
  ignore_case: boolean().default(true),
  format: choice("", "json", "yaml").default(""),
  paths: list(text()).default(() => []),
  cwd: text().nullable().default(null),
};

describe("agreement of a schema with the JSON Schema published to the model", () => {
  it("none for a schema that reads what is published", () => {
    expect(argumentsDisagreements(PUBLISHED, z.strictObject(AGREEING))).toStrictEqual([]);
  });

  it("each kind of disagreement is named", () => {
    const { cwd: _cwd, ...withoutCwd } = AGREEING;
    const table: readonly (readonly [z.ZodRawShape, readonly string[]])[] = [
      [
        { ...withoutCwd, foo: text().default("") },
        ["cwd: published, not in the schema", "foo: in the schema, not published"],
      ],
      [
        { ...AGREEING, max_chars: integer().default(100) },
        ["max_chars: absent gives 100, published default 20000"],
      ],
      [
        { ...AGREEING, max_chars: text().default("") },
        [
          'max_chars: absent gives "", published default 20000',
          "max_chars: published value 20000 refused",
          'max_chars: "__probe__" accepted, not published',
        ],
      ],
      [
        { ...AGREEING, format: choice("json", "yaml").default("json") },
        [
          'format: absent gives "json", published default ""',
          'format: published value "" refused',
          'format: schema values ["json","yaml"], published ["","json","yaml"]',
        ],
      ],
      [{ ...AGREEING, path: text().default("") }, ["path: published as required, accepted when absent"]],
      [
        { ...AGREEING, cwd: text().default("") },
        ['cwd: absent gives "", published default null', "cwd: published value null refused"],
      ],
    ];
    for (const [shape, expected] of table) {
      const schema = z.strictObject(shape);
      expect(argumentsDisagreements(PUBLISHED, schema), expected.join(" | ")).toStrictEqual(expected);
    }
    expect(argumentsDisagreements(PUBLISHED, z.object(AGREEING))).toStrictEqual([
      "unknown arguments: published as refused, accepted",
    ]);
    expect(
      argumentsDisagreements({ ...PUBLISHED, additionalProperties: true }, z.strictObject(AGREEING)),
    ).toStrictEqual(["unknown arguments: published as allowed, refused"]);
  });
});

describe("tool server: a tool with an argument schema", () => {
  const GOLDEN: Golden = {
    source: "test",
    famille: "todo",
    outils: [{ name: "read_notes", description: "d", inputSchema: PUBLISHED }],
    fonctions: {},
  };
  const quiet = async (): Promise<void> => undefined;
  const context: ContexteAppel = {
    nomOutil: "read_notes",
    meta: null,
    famille: null,
    signal: new AbortController().signal,
    log: quiet,
    debug: quiet,
    info: quiet,
    warning: quiet,
    error: quiet,
    reportProgress: quiet,
  };

  it("hands the parsed value to its handler, gives the envelope back as the tool error, agrees with its definition", async () => {
    const seen: unknown[] = [];
    const tool = typedToolFromGolden(GOLDEN, "read_notes", {
      arguments: z.strictObject(AGREEING),
      traiter: (args, _ctx, raw) => {
        seen.push([args.max_chars + 1, args.cwd, raw]);
        return new ResultatBrut([{ type: "text", text: "ok" }]);
      },
    });
    const server = new ServeurOutils({ version: "0", limiteDebit: null, limiteConcurrence: null });
    server.enregistrerFamille("todo", [tool]);
    const call = (args: Dict): Promise<Dict> =>
      server.appeler("read_notes", args, { jeton: null, famille: null }, () => context);
    expect(await call({ path: "a", max_chars: "7" })).toStrictEqual({
      content: [{ type: "text", text: "ok" }],
      isError: false,
    });
    expect(seen).toStrictEqual([[8, null, { path: "a", max_chars: "7" }]]);
    const refused = await call({ max_chars: "x" });
    expect(refused["isError"]).toBe(true);
    expect(JSON.parse(String(((refused["content"] as Dict[])[0] as Dict)["text"]))).toStrictEqual(
      refusal("read_notes", 'path: required; max_chars: expected an integer, got "x"'),
    );
    expect(seen).toHaveLength(1);
    expect(argumentsDisagreements(tool.definition["inputSchema"], tool.arguments)).toStrictEqual([]);
  });
});

describe("bounds of one correction", () => {
  const strict = (shape: z.ZodRawShape): z.ZodObject<z.ZodRawShape, z.core.$strict> => z.strictObject(shape);
  const message = (r: ReturnType<typeof parseToolArguments>): string =>
    r.ok ? "accepted" : String(r.refusal["message"]);
  /** `run()` and how long it took (ms). */
  const timed = <T>(run: () => T): [T, number] => {
    const t0 = performance.now();
    const out = run();
    return [out, performance.now() - t0];
  };

  it("a list of a million refused items: three named, the rest not read", () => {
    const paths = Array.from({ length: 1_000_000 }, (_, i) => i);
    const [r, ms] = timed(() => parseToolArguments("read_file", strict({ paths: list(text()) }), { paths }));
    expect(message(r)).toBe(
      "read_file: paths.0: expected text, got 0; paths.1: expected text, got 1; paths.2: expected text, got 2; " +
        "paths: the items after these were not read",
    );
    expect(ms).toBeLessThan(1500);
  });

  it("a map stops after three refused values; nested unknown keys are named", () => {
    const env = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`K${i}`, i]));
    expect(message(parseToolArguments("t", strict({ env: map(text()) }), { env }))).toBe(
      "t: env.K0: expected text, got 0; env.K1: expected text, got 1; env.K2: expected text, got 2; " +
        "env: the items after these were not read",
    );
    const items = list(z.strictObject({ a: text() }));
    expect(message(parseToolArguments("t", strict({ l: items }), { l: [{ a: "x", b: 1 }] }))).toBe(
      "t: l.0.b: unknown argument",
    );
  });

  it("a hundred thousand unknown arguments: twenty named, the accepted names once, the others counted", () => {
    const decoded = Object.fromEntries(Array.from({ length: 100_000 }, (_, i) => [`k${i}`, i]));
    const [r, ms] = timed(() => parseToolArguments("t", strict({ a: text().default("") }), decoded));
    const named = Array.from({ length: 20 }, (_, i) => `k${i}: unknown argument`);
    expect(message(r)).toBe(`t: ${named.join("; ")} (accepted: a); … and 99980 more`);
    expect(ms).toBeLessThan(1500);
    const issues = Array.from({ length: 25 }, (_, i) => ({ path: [`p${i}`], problem: "required" as const }));
    expect(String(invalidArguments("t", issues)["message"])).toMatch(/; p19: required; … and 5 more$/u);
  });

  it("a very large text or list is cut before it is written: the echo reads no more than it shows", () => {
    const big = "é".repeat(20_000_000);
    const [r, ms] = timed(() => parseToolArguments("t", strict({ n: integer() }), { n: big }));
    expect(message(r)).toBe(`t: n: expected an integer, got "${"é".repeat(48)}…`);
    expect(ms).toBeLessThan(500);
    const many = Array.from({ length: 1_000_000 }, () => "abc");
    const [l, msList] = timed(() => parseToolArguments("t", strict({ n: integer() }), { n: many }));
    expect(message(l)).toBe(
      `t: n: expected an integer, got ${JSON.stringify(many.slice(0, 9)).slice(0, 49)}…`,
    );
    expect(msList).toBeLessThan(1500);
    const deep = { a: { b: [1, { c: "x".repeat(100) }] } };
    expect(message(parseToolArguments("t", strict({ n: integer() }), { n: deep }))).toBe(
      `t: n: expected an integer, got ${JSON.stringify(deep).slice(0, 49)}…`,
    );
  });

  it("an item of a list written as text is echoed as read from the text", () => {
    const q = list(text(), { fromText: true });
    expect(message(parseToolArguments("t", strict({ q }), { q: '["a", 5]' }))).toBe(
      "t: q.1: expected text, got 5",
    );
  });
});

describe("argument names and required ones, checked when a tool is built", () => {
  const golden = (inputSchema: Dict): Golden => ({
    source: "test",
    famille: "todo",
    outils: [{ name: "read_notes", description: "d", inputSchema }],
    fonctions: {},
  });
  const build = (inputSchema: Dict, shape: z.ZodRawShape): unknown =>
    typedToolFromGolden(golden(inputSchema), "read_notes", {
      arguments: z.strictObject(shape),
      traiter: () => new ResultatBrut([]),
    });

  it("the same names and required ones build; any other set throws, naming each difference", () => {
    expect(() => build(PUBLISHED, AGREEING)).not.toThrow();
    const { cwd: _cwd, ...withoutCwd } = AGREEING;
    expect(() => build(PUBLISHED, { ...withoutCwd, foo: text() })).toThrow(
      "read_notes: argument schema differs from its published definition: cwd: published, not in the schema; " +
        "foo: in the schema, not published",
    );
    expect(() => build(PUBLISHED, { ...AGREEING, path: text().default("") })).toThrow(
      "path: optional in the schema, published required",
    );
    expect(() => build(PUBLISHED, { ...AGREEING, max_chars: integer() })).toThrow(
      "max_chars: required in the schema, published optional",
    );
  });

  it("an argument published as required may be declared as read when absent", () => {
    const schema = z.strictObject({ ...AGREEING, path: text().default("") });
    expect(argumentNamesDisagreements(PUBLISHED, schema, ["path"])).toStrictEqual([]);
    expect(argumentNamesDisagreements(PUBLISHED, z.strictObject(AGREEING), ["path"])).toStrictEqual([
      "path: required in the schema, published optional",
    ]);
  });
});

describe("agreement: what the published schema does not allow is refused", () => {
  const caseFolding = z
    .preprocess((v) => (typeof v === "string" ? v.toLowerCase() : v), choice("", "json", "yaml"))
    .default("");
  const table: readonly (readonly [z.ZodRawShape, readonly string[]])[] = [
    [
      { ...AGREEING, ignore_case: boolean().nullable().default(true) },
      ["ignore_case: null accepted, not published"],
    ],
    [
      { ...AGREEING, format: choice("", "json", "yaml", "xml").default("") },
      ['format: schema values ["","json","yaml","xml"], published ["","json","yaml"]'],
    ],
    [
      { ...AGREEING, path: forwarded() },
      [
        "path: null accepted, not published",
        "path: 7 accepted, not published",
        "path: 1.5 accepted, not published",
        "path: true accepted, not published",
        "path: [] accepted, not published",
        "path: {} accepted, not published",
      ],
    ],
    [
      { ...AGREEING, max_chars: z.union([integer(), z.boolean()]).default(20_000) },
      ["max_chars: true accepted, not published"],
    ],
    [
      { ...AGREEING, format: caseFolding },
      ['format: "JSON" accepted, not published', 'format: "YAML" accepted, not published'],
    ],
    [
      { ...AGREEING, max_chars: z.number().int().default(20_000) },
      [
        'max_chars: lax form "20000" refused',
        'max_chars: lax form " 20000 " refused',
        'max_chars: lax form "20000.0" refused',
      ],
    ],
    [
      { ...AGREEING, paths: list(forwarded()).default(() => []) },
      [
        "paths: [7] accepted, not published",
        "paths: [1.5] accepted, not published",
        "paths: [true] accepted, not published",
        "paths: [[]] accepted, not published",
        "paths: [{}] accepted, not published",
      ],
    ],
  ];
  it.each(table)("%#", (shape, expected) => {
    expect(argumentsDisagreements(PUBLISHED, z.strictObject(shape))).toStrictEqual(expected);
  });

  it("numbers outside the published bounds", () => {
    const bounded: Dict = {
      type: "object",
      required: ["n"],
      properties: { n: { type: "integer", minimum: 1, maximum: 4 }, x: { type: "number", minimum: 0 } },
    };
    expect(
      argumentsDisagreements(bounded, z.object({ n: integer({ min: 1, max: 4 }), x: number().optional() })),
    ).toStrictEqual(["x: -0.5 accepted, not published"]);
    expect(argumentsDisagreements(bounded, z.object({ n: integer(), x: number().optional() }))).toStrictEqual(
      ["n: 0 accepted, not published", "n: 5 accepted, not published", "x: -0.5 accepted, not published"],
    );
  });
});
