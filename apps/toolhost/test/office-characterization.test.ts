// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office-characterization.test.ts — how the editor's Office preview reads what it is given: the file's state from the agent, the `office_preview` settings of config.json and the preview manifest kept in the cache. Each field takes every form it can hold; outcomes are grouped. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import type { AgentClient } from "@elpis/fichiers";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  limit,
  maxBytes,
  openSource,
  payload,
  readManifest,
  sheetChunk,
  sheetIsBuilt,
} from "../src/office/apercu";
import { intCfg, isolationMode } from "../src/office/conversion";
import { splitRef, formatValue, Format } from "../src/office/xlsx";

const KEY = "a".repeat(40);
let tmp = "";
let restaurer: () => void = () => undefined;

beforeAll(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "elpis-office-car-"));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
beforeEach(() => {
  vi.stubEnv("APP_OFFICE_CACHE_DIR", path.join(tmp, "cache"));
  restaurer = surchargerConfig({ CONFIG_JSON_PATH: path.join(tmp, "config.json") });
});
afterEach(() => {
  restaurer();
  vi.unstubAllEnvs();
});

const GROUPS: Record<string, Record<string, string[]>> = {};
/** Rows `label → outcome`, grouped by outcome and compared with `EXPECTED[name]`. */
async function table(name: string, rows: readonly (readonly [string, () => unknown])[]): Promise<void> {
  const groups: Record<string, string[]> = {};
  for (const [label, f] of rows) {
    let out: string;
    try {
      out = JSON.stringify(await f(), (_k, v: unknown) => (typeof v === "bigint" ? `${v}n` : v));
    } catch (e) {
      out = `throws ${(e as Error).name}: ${(e as Error).message}`;
    }
    (groups[out ?? "undefined"] ??= []).push(label);
  }
  GROUPS[name] = groups;
  if (!process.env["RECORD_OUT"]) expect(groups, name).toEqual(EXPECTED[name]);
}
afterEach(async () => {
  if (process.env["RECORD_OUT"])
    (await import("node:fs")).writeFileSync(process.env["RECORD_OUT"], JSON.stringify(GROUPS, null, 1));
});

function config(office: unknown): void {
  writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ office_preview: office }));
  invalidateConfigCache();
}

/** A form of a setting: `undefined` leaves the key out. */
const FORMS: readonly [string, unknown][] = [
  ["absent", undefined],
  ["null", null],
  ["integer", 7],
  ["zero", 0],
  ["negative", -4],
  ["float", 7.9],
  ["whole float", 8.0],
  ["numeric text", "9"],
  ["padded text", " 10 "],
  ["blank text", ""],
  ["word", "ten"],
  ["true", true],
  ["false", false],
  ["array", [1]],
  ["object", { a: 1 }],
  ["huge", 1e30],
];
const withKey = (key: string, v: unknown): unknown => (v === undefined ? {} : { [key]: v });

describe("office_preview settings", () => {
  it("an integer limit and a clamped slot count, over every form", async () => {
    await table(
      "limit max_pages",
      FORMS.map(([label, v]) => [
        label,
        () => {
          config(withKey("max_pages", v));
          return limit("max_pages");
        },
      ]),
    );
    await table(
      "intCfg slots 1..16",
      FORMS.map(([label, v]) => [
        label,
        () => {
          config(withKey("slots", v));
          return intCfg("slots", 1, 16);
        },
      ]),
    );
    await table(
      "intCfg max_pdf_mb 1..4096",
      FORMS.map(([label, v]) => [
        label,
        () => {
          config(withKey("max_pdf_mb", v));
          return intCfg("max_pdf_mb", 1, 4096);
        },
      ]),
    );
  });

  it("the size ceiling per format, over every form of the table and of an entry", async () => {
    const tables: [string, unknown][] = [
      ["absent", undefined],
      ["null", null],
      ["empty", {}],
      ["entry integer", { docx: 5 }],
      ["entry float", { docx: 0.5 }],
      ["entry text", { docx: "6" }],
      ["entry word", { docx: "six" }],
      ["entry null", { docx: null }],
      ["entry true", { docx: true }],
      ["entry array", { docx: [1] }],
      ["entry nan text", { docx: "nan" }],
      ["entry inf text", { docx: "inf" }],
      ["other kind only", { xlsx: 3 }],
      ["not a table: text", "50"],
      ["not a table: array", [1]],
      ["not a table: number", 5],
    ];
    await table(
      "maxBytes docx",
      tables.map(([label, v]) => [
        label,
        () => {
          config(withKey("max_mb", v));
          return [maxBytes("docx"), maxBytes("xlsx")];
        },
      ]),
    );
  });

  it("isolation: only the word none switches the jail off", async () => {
    const forms: [string, unknown][] = [
      ["absent", undefined],
      ["none", "none"],
      ["None padded", " None\n"],
      ["auto", "auto"],
      ["bwrap", "bwrap"],
      ["null", null],
      ["blank", ""],
      ["zero", 0],
      ["false", false],
      ["number", 5],
      ["array", ["none"]],
      ["object", { v: "none" }],
    ];
    await table(
      "isolation",
      forms.map(([label, v]) => [
        label,
        async () => {
          config(withKey("isolation", v));
          try {
            return (await isolationMode()) === "none" ? "none" : "jail";
          } catch (e) {
            return `jail unavailable ${(e as { status?: number }).status}`;
          }
        },
      ]),
    );
  });
});

type Entry = Record<string, unknown>;
const fileEntry = (over: Entry = {}): Entry => ({
  path: "docs/a.docx",
  kind: "file",
  link: false,
  size: 1200,
  mtime_ns: 1764000000123456789n,
  mode: 0o644,
  ino: 9007199254740993n,
  dev: 66306,
  ...over,
});
const agentOf = (entries: Entry[]): AgentClient => ({ stat: async () => entries }) as unknown as AgentClient;

describe("the state of the source file, from the agent's stat", () => {
  it("every kind an entry can have, and the fields of a file", async () => {
    const racine = path.join(tmp, "w", "work");
    const open = async (e: Entry[], p = "docs/a.docx"): Promise<unknown> => {
      try {
        const s = await openSource(agentOf(e), racine, p);
        return {
          size: s.st.size,
          ns: `${s.st.mtimeNs}`,
          mtime: s.st.mtime,
          dev: `${s.st.dev}`,
          ino: `${s.st.ino}`,
          kind: s.kind,
        };
      } catch (e2) {
        return `${(e2 as Error).name} ${(e2 as { code?: string }).code ?? ""} ${(e2 as { status?: number }).status ?? ""}`;
      }
    };
    config({});
    await table("openSource", [
      ["a file", () => open([fileEntry()])],
      ["a file of 0 bytes", () => open([fileEntry({ size: 0 })])],
      ["a file dated at the epoch", () => open([fileEntry({ mtime_ns: 0 })])],
      ["a file with inode 0", () => open([fileEntry({ ino: 0 })])],
      ["a file with a safe integer date", () => open([fileEntry({ mtime_ns: 1_700_000_000_000 })])],
      ["a file too heavy", () => open([fileEntry({ size: 101 * 1024 * 1024 })])],
      ["a folder", () => open([fileEntry({ kind: "dir" })])],
      ["something else", () => open([fileEntry({ kind: "other" })])],
      ["missing", () => open([{ path: "docs/a.docx", kind: "missing" }])],
      ["an error", () => open([{ path: "docs/a.docx", kind: "error", error: "denied", message: "no" }])],
      [
        "a broken or outside link",
        () => open([{ path: "docs/a.docx", kind: "link", link: true, target: "x" }]),
      ],
      ["no entry", () => open([])],
      ["two entries", () => open([fileEntry(), fileEntry()])],
      ["a format that is not supported", () => open([fileEntry()], "docs/a.txt")],
    ]);
  });
});

/** The preview manifest, as a file of the cache. */
function writeManifest(raw: string | object): string {
  const d = path.join(tmp, "cache", "u", "hugo", KEY);
  mkdirSync(d, { recursive: true, mode: 0o700 });
  writeFileSync(path.join(d, "manifest.json"), typeof raw === "string" ? raw : JSON.stringify(raw));
  return d;
}
const base = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  v: 1,
  key: KEY,
  rel: "docs/Rapport final.docx",
  kind: "docx",
  size: 1200,
  mtime: 1.5,
  created: 2.5,
  ...over,
});
const sheet = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: "S",
  hidden: false,
  rows: 10,
  cols: 3,
  chunks: 1,
  complete: true,
  truncated: false,
  widths: [6],
  ...over,
});
const grid = (sheets: unknown): Record<string, unknown> => ({ chunk: 200, sheets, truncated: false });

describe("the preview manifest", () => {
  it("its version", async () => {
    const forms: [string, string][] = [
      ["1", '{"v":1}'],
      ["1.0", '{"v":1.0}'],
      ["true", '{"v":true}'],
      ["text 1", '{"v":"1"}'],
      ["2", '{"v":2}'],
      ["null", '{"v":null}'],
      ["absent", "{}"],
      ["an array", "[1]"],
      ["a number", "1"],
      ["null document", "null"],
      ["not json", "{pas du json"],
      ["empty file", ""],
    ];
    await table(
      "manifest version",
      forms.map(([label, text]) => [
        label,
        async () => {
          const d = writeManifest(text);
          return (await readManifest(d)) !== null;
        },
      ]),
    );
  });

  it("the page block as the front receives it", async () => {
    const pages: [string, unknown][] = [
      ["absent", undefined],
      ["null", null],
      ["empty", {}],
      ["complete", { count: 3, truncated: false, partial: false, rev: 0 }],
      ["revision 2", { count: 3, truncated: false, partial: false, rev: 2 }],
      ["revision text", { count: 3, rev: "2" }],
      ["revision float", { count: 3, rev: 1.5 }],
      ["revision true", { count: 3, rev: true }],
      ["revision null", { count: 3, rev: null }],
      ["revision array", { count: 3, rev: [1] }],
      ["no count", { truncated: true }],
      ["count null", { count: null, truncated: false }],
      ["count text", { count: "3" }],
      ["truncated text", { count: 3, truncated: "false", partial: "no" }],
      ["truncated numbers", { count: 3, truncated: 1, partial: 0 }],
      ["not an object: array", [1]],
      ["not an object: text", "x"],
      ["not an object: number", 5],
    ];
    await table(
      "payload pages",
      pages.map(([label, p]) => [
        label,
        async () => {
          const m = base(p === undefined ? {} : { pages: p });
          const r = payload(m, "pages") as Record<string, unknown>;
          return [r["pages"], r["has"], r["key"], r["rel"], r["size"], r["kind"]];
        },
      ]),
    );
    await table(
      "payload name",
      [
        ["plain", "docs/Rapport final.docx"],
        ["no extension", "docs/notes"],
        ["only an extension", ".docx"],
        ["folder only", "docs/"],
        ["empty", ""],
        ["not text", 5],
        ["null", null],
        ["absent", undefined],
      ].map(([label, rel]) => [
        label as string,
        async () => {
          const m = base({ pages: { count: 1, rev: 0 } });
          if (rel === undefined) delete m["rel"];
          else m["rel"] = rel;
          return (payload(m, "pages") as { pages: { url: string } }).pages.url;
        },
      ]),
    );
  });

  it("the grid block: built or not, in every shape a sheet can have", async () => {
    const sheets: [string, unknown, number][] = [
      ["complete", [sheet()], 0],
      ["not complete", [sheet({ complete: false })], 0],
      ["complete 1", [sheet({ complete: 1 })], 0],
      ["complete text", [sheet({ complete: "false" })], 0],
      ["complete null", [sheet({ complete: null })], 0],
      ["complete absent", [sheet({ complete: undefined })], 0],
      ["second sheet", [sheet({ complete: false }), sheet()], 1],
      ["index out of range", [sheet()], 1],
      ["negative index", [sheet({ complete: false }), sheet()], -1],
      ["item null", [null], 0],
      ["item number", [3], 0],
      ["item array", [[1]], 0],
      ["item text", ["x"], 0],
      ["no sheets", [], 0],
      ["sheets not a list: object", { a: 1 }, 0],
      ["sheets not a list: text", "x", 0],
      ["sheets null", null, 0],
    ];
    await table(
      "sheetIsBuilt",
      sheets.map(([label, s, i]) => [label, () => sheetIsBuilt(base({ grid: grid(s) }), i)]),
    );
    await table(
      "sheetIsBuilt grid forms",
      [
        ["no grid", undefined],
        ["grid null", null],
        ["grid empty", {}],
        ["grid array", [1]],
        ["grid text", "x"],
        ["grid number", 4],
        ["grid with no sheets key", { chunk: 200 }],
      ].map(([label, g]) => [
        label as string,
        () => sheetIsBuilt(base(g === undefined ? {} : { grid: g }), 0),
      ]),
    );
  });

  it("the size of a sheet that goes out with a chunk", async () => {
    const cases: [string, Record<string, unknown>][] = [
      ["integers", sheet()],
      ["rows float", sheet({ rows: 10.0 })],
      ["rows text", sheet({ rows: "7" })],
      ["rows null", sheet({ rows: null })],
      ["rows absent", sheet({ rows: undefined })],
      ["rows zero", sheet({ rows: 0 })],
      ["cols text", sheet({ cols: "x" })],
      ["cols absent", sheet({ cols: undefined })],
      ["complete text", sheet({ complete: "yes" })],
      ["complete absent", sheet({ complete: undefined })],
      ["complete 0", sheet({ complete: 0 })],
    ];
    await table(
      "sheetChunk size",
      cases.map(([label, s]) => [
        label,
        async () => {
          const d = writeManifest(base({ grid: grid([s]), pages: undefined }));
          mkdirSync(path.join(d, "grid", "s0"), { recursive: true });
          writeFileSync(path.join(d, "grid", "s0", "c0.json"), "[]");
          const [f, taille] = await sheetChunk("hugo", KEY, 0, 0);
          return [f !== null, taille];
        },
      ]),
    );
  });
});

describe("what a cell of the document says", () => {
  it("numbers written as text in a cell, a row, a style", () => {
    const raws = [
      "12",
      " 12 ",
      "+5",
      "-0.5",
      ".5",
      "5.",
      "1e3",
      "1E-2",
      "1_0",
      "١٢",
      "nan",
      "inf",
      "-Infinity",
      "0x10",
      "12abc",
      "",
      " ",
      "1,5",
      "9".repeat(400),
    ];
    const shown = raws.map((r) => {
      try {
        return formatValue(r, null, new Format("General"));
      } catch (e) {
        return `throws ${(e as Error).name}`;
      }
    });
    const groups: Record<string, string[]> = {};
    raws.forEach((r, i) => (groups[JSON.stringify(shown[i])] ??= []).push(JSON.stringify(r)));
    GROUPS["formatValue General"] = groups;
    if (!process.env["RECORD_OUT"])
      expect(groups, "formatValue General").toEqual(EXPECTED["formatValue General"]);
  });

  it("the row part of a reference", () => {
    const refs = [
      "B7",
      "AA10",
      "B",
      "7",
      "B07",
      "B7x",
      "B 7",
      "B+7",
      "B-7",
      "B١٢",
      "B1_0",
      "B9007199254740993",
      "ΑΒ3",
      "",
    ];
    const groups: Record<string, string[]> = {};
    for (const r of refs) (groups[JSON.stringify(splitRef(r))] ??= []).push(JSON.stringify(r));
    GROUPS["splitRef"] = groups;
    if (!process.env["RECORD_OUT"]) expect(groups, "splitRef").toEqual(EXPECTED["splitRef"]);
  });
});

const EXPECTED: Record<string, Record<string, string[]>> = {
  "limit max_pages": {
    "0": ["zero", "false"],
    "1": ["true"],
    "7": ["integer", "float"],
    "8": ["whole float"],
    "9": ["numeric text"],
    "10": ["padded text"],
    "300": ["absent", "null", "blank text", "word", "array", "object"],
    "-4": ["negative"],
    "1e+30": ["huge"],
  },
  "intCfg slots 1..16": {
    "1": ["zero", "negative", "true", "false"],
    "2": ["absent", "null", "blank text", "word", "array", "object"],
    "7": ["integer", "float"],
    "8": ["whole float"],
    "9": ["numeric text"],
    "10": ["padded text"],
    "16": ["huge"],
  },
  "intCfg max_pdf_mb 1..4096": {
    "1": ["zero", "negative", "true", "false"],
    "7": ["integer", "float"],
    "8": ["whole float"],
    "9": ["numeric text"],
    "10": ["padded text"],
    "300": ["absent", "null", "blank text", "word", "array", "object"],
    "4096": ["huge"],
  },
  "maxBytes docx": {
    "[104857600,104857600]": [
      "absent",
      "null",
      "empty",
      "entry word",
      "entry null",
      "entry array",
      "not a table: text",
      "not a table: array",
      "not a table: number",
    ],
    "[5242880,104857600]": ["entry integer"],
    "[1048576,104857600]": ["entry float", "entry true", "entry nan text"],
    "[6291456,104857600]": ["entry text"],
    "throws OverflowError: cannot convert float infinity to integer": ["entry inf text"],
    "[104857600,3145728]": ["other kind only"],
  },
  isolation: {
    '"jail"': ["absent", "auto", "bwrap", "null", "blank", "zero", "false", "number", "array", "object"],
    '"none"': ["none", "None padded"],
  },
  openSource: {
    '{"size":1200,"ns":"1764000000123456789","mtime":1764000000.1234567,"dev":"66306","ino":"9007199254740993","kind":"docx"}':
      ["a file"],
    '{"size":0,"ns":"1764000000123456789","mtime":1764000000.1234567,"dev":"66306","ino":"9007199254740993","kind":"docx"}':
      ["a file of 0 bytes"],
    '{"size":1200,"ns":"0","mtime":0,"dev":"66306","ino":"9007199254740993","kind":"docx"}': [
      "a file dated at the epoch",
    ],
    '{"size":1200,"ns":"1764000000123456789","mtime":1764000000.1234567,"dev":"66306","ino":"0","kind":"docx"}':
      ["a file with inode 0"],
    '{"size":1200,"ns":"1700000000000","mtime":1700,"dev":"66306","ino":"9007199254740993","kind":"docx"}': [
      "a file with a safe integer date",
    ],
    '"OfficeError too_large 413"': ["a file too heavy"],
    '"OfficeError not_found 404"': [
      "a folder",
      "something else",
      "missing",
      "an error",
      "a broken or outside link",
    ],
    '"Error  "': ["no entry", "two entries"],
    '"OfficeError unsupported 415"': ["a format that is not supported"],
  },
  "manifest version": {
    true: ["1", "1.0", "true"],
    false: [
      "text 1",
      "2",
      "null",
      "absent",
      "an array",
      "a number",
      "null document",
      "not json",
      "empty file",
    ],
  },
  "payload pages": {
    '[null,{"pages":false,"grid":false},"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","docs/Rapport final.docx",1200,"docx"]':
      ["absent", "null", "empty"],
    '[{"url":"/api/sandbox/office/pdf/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/Rapport%20final.pdf","count":3,"truncated":false,"partial":false},{"pages":true,"grid":false},"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","docs/Rapport final.docx",1200,"docx"]':
      ["complete", "revision null"],
    '[{"url":"/api/sandbox/office/pdf/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/Rapport%20final.pdf?r=2","count":3,"truncated":false,"partial":false},{"pages":true,"grid":false},"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","docs/Rapport final.docx",1200,"docx"]':
      ["revision 2", "revision text"],
    '[{"url":"/api/sandbox/office/pdf/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/Rapport%20final.pdf?r=1","count":3,"truncated":false,"partial":false},{"pages":true,"grid":false},"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","docs/Rapport final.docx",1200,"docx"]':
      ["revision float", "revision true"],
    "throws TypeError: int() argument must be a string, a bytes-like object or a real number, not 'list'": [
      "revision array",
    ],
    '[{"url":"/api/sandbox/office/pdf/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/Rapport%20final.pdf","count":null,"truncated":true,"partial":false},{"pages":true,"grid":false},"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","docs/Rapport final.docx",1200,"docx"]':
      ["no count"],
    '[{"url":"/api/sandbox/office/pdf/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/Rapport%20final.pdf","count":null,"truncated":false,"partial":false},{"pages":true,"grid":false},"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","docs/Rapport final.docx",1200,"docx"]':
      ["count null"],
    '[{"url":"/api/sandbox/office/pdf/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/Rapport%20final.pdf","count":"3","truncated":false,"partial":false},{"pages":true,"grid":false},"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","docs/Rapport final.docx",1200,"docx"]':
      ["count text"],
    '[{"url":"/api/sandbox/office/pdf/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/Rapport%20final.pdf","count":3,"truncated":true,"partial":true},{"pages":true,"grid":false},"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","docs/Rapport final.docx",1200,"docx"]':
      ["truncated text"],
    '[{"url":"/api/sandbox/office/pdf/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/Rapport%20final.pdf","count":3,"truncated":true,"partial":false},{"pages":true,"grid":false},"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","docs/Rapport final.docx",1200,"docx"]':
      ["truncated numbers"],
    "throws AttributeError: 'list' object has no attribute 'get'": ["not an object: array"],
    "throws AttributeError: 'str' object has no attribute 'get'": ["not an object: text"],
    "throws AttributeError: 'int' object has no attribute 'get'": ["not an object: number"],
  },
  "payload name": {
    '"/api/sandbox/office/pdf/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/Rapport%20final.pdf"': ["plain"],
    '"/api/sandbox/office/pdf/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/notes.pdf"': ["no extension"],
    '"/api/sandbox/office/pdf/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/.docx.pdf"': ["only an extension"],
    '"/api/sandbox/office/pdf/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/docs.pdf"': ["folder only"],
    '"/api/sandbox/office/pdf/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/document.pdf"': ["empty"],
    '"/api/sandbox/office/pdf/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/5.pdf"': ["not text"],
    '"/api/sandbox/office/pdf/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/None.pdf"': ["null", "absent"],
  },
  sheetIsBuilt: {
    true: ["complete", "complete 1", "complete text", "second sheet", "negative index"],
    false: [
      "not complete",
      "complete null",
      "complete absent",
      "index out of range",
      "item null",
      "item number",
      "item array",
      "item text",
      "no sheets",
      "sheets not a list: object",
      "sheets not a list: text",
      "sheets null",
    ],
  },
  "sheetIsBuilt grid forms": {
    false: [
      "no grid",
      "grid null",
      "grid empty",
      "grid array",
      "grid text",
      "grid number",
      "grid with no sheets key",
    ],
  },
  "sheetChunk size": {
    '[true,{"rows":10,"cols":3,"complete":true}]': ["integers", "rows float", "complete text"],
    '[true,{"rows":"7","cols":3,"complete":true}]': ["rows text"],
    '[true,{"rows":null,"cols":3,"complete":true}]': ["rows null"],
    '[true,{"rows":0,"cols":3,"complete":true}]': ["rows absent", "rows zero"],
    '[true,{"rows":10,"cols":"x","complete":true}]': ["cols text"],
    '[true,{"rows":10,"cols":0,"complete":true}]': ["cols absent"],
    '[true,{"rows":10,"cols":3,"complete":false}]': ["complete absent", "complete 0"],
  },
  "formatValue General": {
    '"12"': ['"12"', '" 12 "', '"١٢"'],
    '"5"': ['"+5"', '"5."'],
    '"-0.5"': ['"-0.5"'],
    '"0.5"': ['".5"'],
    '"1000"': ['"1e3"'],
    '"0.01"': ['"1E-2"'],
    '"10"': ['"1_0"'],
    '"throws ValueError"': ['"nan"'],
    '"throws OverflowError"': [
      '"inf"',
      '"-Infinity"',
      '"9999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999"',
    ],
    '"0x10"': ['"0x10"'],
    '"12abc"': ['"12abc"'],
    '""': ['""'],
    '" "': ['" "'],
    '"1,5"': ['"1,5"'],
  },
  splitRef: {
    "[1,7]": ['"B7"', '"B07"', '"B 7"', '"B+7"'],
    "[26,10]": ['"AA10"'],
    "[1,0]": ['"B"', '"B7x"'],
    "[0,7]": ['"7"'],
    "[1,-7]": ['"B-7"'],
    "[1,12]": ['"B١٢"'],
    "[1,10]": ['"B1_0"'],
    "[1,9007199254740992]": ['"B9007199254740993"'],
    "[0,3]": ['"ΑΒ3"'],
    "[0,0]": ['""'],
  },
};
