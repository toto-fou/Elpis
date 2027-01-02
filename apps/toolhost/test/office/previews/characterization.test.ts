// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office/previews/characterization.test.ts — how the editor's Office preview reads what it is given: the file's state from the agent and the `office_preview` settings of config.json. Each field takes every form it can hold; outcomes are grouped. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { invalidateConfigCache, overrideConfig } from "@elpis/config";
import { AgentError } from "../../../src/files";
import type { AgentClient } from "../../../src/files";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { maxBytes, openSource } from "../../../src/office/previews/source";
import { splitRef, formatValue, Format } from "../../../src/office/xlsx";

let tmp = "";
let restore: () => void = () => undefined;

beforeAll(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "elpis-office-car-"));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
beforeEach(() => {
  vi.stubEnv("APP_OFFICE_CACHE_DIR", path.join(tmp, "cache"));
  restore = overrideConfig({ CONFIG_JSON_PATH: path.join(tmp, "config.json") });
});
afterEach(() => {
  restore();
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

const withKey = (key: string, v: unknown): unknown => (v === undefined ? {} : { [key]: v });

describe("office_preview settings", () => {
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
});

type Entry = Record<string, unknown>;
const fileEntry = (over: Entry = {}): Entry => ({
  path: "docs/a.docx",
  kind: "file",
  link: false,
  size: "1200",
  mtime_ns: "1764000000123456789",
  mode: 0o644,
  ino: "9007199254740993",
  dev: 66306,
  ...over,
});
const agentOf = (entries: Entry[], read = async (): Promise<unknown> => ({})): AgentClient =>
  ({ stat: async () => entries, read }) as unknown as AgentClient;

describe("the state of the source file, from the agent's stat", () => {
  it("a file the agent may not open is not found, a preview already made included", async () => {
    config({});
    const denied = agentOf([fileEntry()], async () => {
      throw new AgentError("denied", "permission denied");
    });
    const open = openSource(denied, path.join(tmp, "w", "work"), "docs/a.docx");
    await expect(open).rejects.toMatchObject({ code: "not_found", status: 404 });
  });

  it("every kind an entry can have, and the fields of a file", async () => {
    const root = path.join(tmp, "w", "work");
    const open = async (e: Entry[], p = "docs/a.docx"): Promise<unknown> => {
      try {
        const s = await openSource(agentOf(e), root, p);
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
      ["a file of 0 bytes", () => open([fileEntry({ size: "0" })])],
      ["a file dated at the epoch", () => open([fileEntry({ mtime_ns: "0" })])],
      ["a file with inode 0", () => open([fileEntry({ ino: "0" })])],
      ["a file with a safe integer date", () => open([fileEntry({ mtime_ns: "1700000000000" })])],
      ["a file too heavy", () => open([fileEntry({ size: String(101 * 1024 * 1024) })])],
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
  "maxBytes docx": {
    "[104857600,104857600]": [
      "absent",
      "null",
      "empty",
      "entry word",
      "entry null",
      "entry true",
      "entry array",
      "entry nan text",
      "entry inf text",
      "not a table: text",
      "not a table: array",
      "not a table: number",
    ],
    "[5242880,104857600]": ["entry integer"],
    "[1048576,104857600]": ["entry float"],
    "[6291456,104857600]": ["entry text"],
    "[104857600,3145728]": ["other kind only"],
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
    '"PreviewError too_large 413"': ["a file too heavy"],
    '"PreviewError not_found 404"': [
      "a folder",
      "something else",
      "missing",
      "an error",
      "a broken or outside link",
    ],
    '"Error  "': ["no entry", "two entries"],
    '"PreviewError unsupported 415"': ["a format that is not supported"],
  },
  "formatValue General": {
    '"12"': ['"12"', '" 12 "'],
    '"5"': ['"+5"', '"5."'],
    '"-0.5"': ['"-0.5"'],
    '"0.5"': ['".5"'],
    '"1000"': ['"1e3"'],
    '"0.01"': ['"1E-2"'],
    '"1_0"': ['"1_0"'],
    '"١٢"': ['"١٢"'],
    '"nan"': ['"nan"'],
    '"inf"': ['"inf"'],
    '"-Infinity"': ['"-Infinity"'],
    '"0x10"': ['"0x10"'],
    '"12abc"': ['"12abc"'],
    '""': ['""'],
    '" "': ['" "'],
    '"1,5"': ['"1,5"'],
    '"9999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999"':
      [
        '"9999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999"',
      ],
  },
  splitRef: {
    "[1,7]": ['"B7"', '"B07"', '"B 7"', '"B+7"'],
    "[26,10]": ['"AA10"'],
    "[1,0]": ['"B"', '"B7x"', '"B١٢"', '"B1_0"', '"B9007199254740993"'],
    "[0,7]": ['"7"'],
    "[1,-7]": ['"B-7"'],
    "[0,3]": ['"ΑΒ3"'],
    "[0,0]": ['""'],
  },
};
