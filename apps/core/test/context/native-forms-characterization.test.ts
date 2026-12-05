// SPDX-License-Identifier: MIT
/** apps/core/test/context/native-forms-characterization.test.ts — how the context reads values of unknown shape: tool results shown to the model, call arguments of the compaction ledger, the sandbox prefix template, tool names and compaction thresholds, form by form. */
import "../moteur-environnement";

import { afterEach, describe, expect, it, vi } from "vitest";

import { buildActiveToolsManifest, buildRuntimeSandboxContext } from "../../src/context/assemblage";
import { extractTargetPath, parseLedgerLines } from "../../src/context/compression/serialiseur";
import { CTX } from "../../src/context/config-contexte";
import { emitCapTokens, prepareToolResultForModel } from "../../src/context/elagage";
import { clampMaxRounds, clampThresholdPct, clampThresholdTokens } from "../../src/context/porte-compaction";

const dump = (v: unknown): string => JSON.stringify(v) ?? "undefined";
const outcome = (f: () => unknown): string => {
  try {
    return dump(f());
  } catch (e) {
    return e instanceof Error ? `${e.name}: ${e.message}` : `throws ${String(e)}`;
  }
};
/** JSON values a tool result or a call argument can hold, labelled; `absent` leaves the key out. */
const FORMS: [string, unknown][] = [
  ["absent", undefined],
  ["null", null],
  ["true", true],
  ["false", false],
  ["0", 0],
  ["3", 3],
  ["1.5", 1.5],
  ['"4"', "4"],
  ['""', ""],
  ['"x"', "x"],
  ["[]", []],
  ['["a"]', ["a"]],
  ["{}", {}],
  ['{"k":1}', { k: 1 }],
];
const withKey = (base: Record<string, unknown>, key: string, v: unknown): Record<string, unknown> =>
  v === undefined ? base : { ...base, [key]: v };
const ownField = (v: unknown, key: string): unknown =>
  typeof v === "object" && v !== null ? Object.getOwnPropertyDescriptor(v, key)?.value : undefined;
/** One field of the JSON result the model is shown for `tool` (its item `index` for a list). */
const shown = (tool: string, content: Record<string, unknown>, field: string, index?: number): string =>
  outcome(() => {
    const text = prepareToolResultForModel(tool, JSON.stringify(content), 200_000);
    const value = ownField(typeof text === "string" ? JSON.parse(text) : text, field);
    return index === undefined || !Array.isArray(value) ? value : value[index];
  });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the edit result the model sees (diff removed)", () => {
  it("diff_stat from lines_added, then from lines_removed, in each form", () => {
    const rows = [
      ...FORMS.map(
        ([l, v]) =>
          `added=${l} -> ${shown("edit_file", withKey({ diff: "-a\n+b" }, "lines_added", v), "diff_stat")}`,
      ),
      ...FORMS.map(
        ([l, v]) =>
          `removed=${l} -> ${shown("edit_file", withKey({ diff: "-a", lines_added: 2 }, "lines_removed", v), "diff_stat")}`,
      ),
    ];
    expect(rows).toStrictEqual([
      'added=absent -> "2 diff lines"',
      'added=null -> "2 diff lines"',
      'added=true -> "+True/-0 lines"',
      'added=false -> "+0/-0 lines"',
      'added=0 -> "+0/-0 lines"',
      'added=3 -> "+3/-0 lines"',
      'added=1.5 -> "+1.5/-0 lines"',
      'added="4" -> "+4/-0 lines"',
      'added="" -> "+0/-0 lines"',
      'added="x" -> "+x/-0 lines"',
      'added=[] -> "+0/-0 lines"',
      'added=["a"] -> "+[\'a\']/-0 lines"',
      'added={} -> "+0/-0 lines"',
      'added={"k":1} -> "+{\'k\': 1}/-0 lines"',
      'removed=absent -> "+2/-0 lines"',
      'removed=null -> "+2/-0 lines"',
      'removed=true -> "+2/-True lines"',
      'removed=false -> "+2/-0 lines"',
      'removed=0 -> "+2/-0 lines"',
      'removed=3 -> "+2/-3 lines"',
      'removed=1.5 -> "+2/-1.5 lines"',
      'removed="4" -> "+2/-4 lines"',
      'removed="" -> "+2/-0 lines"',
      'removed="x" -> "+2/-x lines"',
      'removed=[] -> "+2/-0 lines"',
      'removed=["a"] -> "+2/-[\'a\'] lines"',
      'removed={} -> "+2/-0 lines"',
      'removed={"k":1} -> "+2/-{\'k\': 1} lines"',
    ]);
  });

  it("the diff counted in lines when no figure is given", () => {
    const diffs: [string, unknown][] = [
      ...FORMS.filter(([l]) => l !== "absent"),
      ["CRLF", "a\r\nb"],
      ["CR", "a\rb"],
      ["trailing LF", "a\nb\n"],
      ["VT", "a\u000bb"],
      ["FF", "a\u000cb"],
      ["FS", "a\u001cb"],
      ["RS", "a\u001eb"],
      ["US", "a\u001fb"],
      ["NEL", "a\u0085b"],
      ["LS", "a\u2028b"],
      ["PS", "a\u2029b"],
    ];
    const rows = diffs.map(([l, v]) => `diff=${l} -> ${shown("edit_file", { diff: v }, "diff_stat")}`);
    expect(rows).toStrictEqual([
      'diff=null -> "1 diff lines"',
      'diff=true -> "1 diff lines"',
      'diff=false -> "1 diff lines"',
      'diff=0 -> "1 diff lines"',
      'diff=3 -> "1 diff lines"',
      'diff=1.5 -> "1 diff lines"',
      'diff="4" -> "1 diff lines"',
      'diff="" -> "0 diff lines"',
      'diff="x" -> "1 diff lines"',
      'diff=[] -> "1 diff lines"',
      'diff=["a"] -> "1 diff lines"',
      'diff={} -> "1 diff lines"',
      'diff={"k":1} -> "1 diff lines"',
      'diff=CRLF -> "2 diff lines"',
      'diff=CR -> "2 diff lines"',
      'diff=trailing LF -> "2 diff lines"',
      'diff=VT -> "2 diff lines"',
      'diff=FF -> "2 diff lines"',
      'diff=FS -> "2 diff lines"',
      'diff=RS -> "2 diff lines"',
      'diff=US -> "1 diff lines"',
      'diff=NEL -> "2 diff lines"',
      'diff=LS -> "2 diff lines"',
      'diff=PS -> "2 diff lines"',
    ]);
  });
});

describe("files_changed of a result, one short line per file", () => {
  const line = (entry: Record<string, unknown>): string =>
    shown("execute_shell", { stdout: "ok", files_changed: [entry] }, "files_changed", 0);

  it("path, change and from in each form", () => {
    const rows = [
      ...FORMS.map(([l, v]) => `path=${l} -> ${line(withKey({ change: "added" }, "path", v))}`),
      ...FORMS.map(([l, v]) => `change=${l} -> ${line(withKey({ path: "p" }, "change", v))}`),
      ...FORMS.map(([l, v]) => `from=${l} -> ${line(withKey({ path: "p" }, "from", v))}`),
    ];
    expect(rows).toStrictEqual([
      "path=absent -> undefined",
      "path=null -> undefined",
      'path=true -> "True (added)"',
      "path=false -> undefined",
      "path=0 -> undefined",
      'path=3 -> "3 (added)"',
      'path=1.5 -> "1.5 (added)"',
      'path="4" -> "4 (added)"',
      'path="" -> undefined',
      'path="x" -> "x (added)"',
      "path=[] -> undefined",
      'path=["a"] -> "[\'a\'] (added)"',
      "path={} -> undefined",
      'path={"k":1} -> "{\'k\': 1} (added)"',
      'change=absent -> "p (modified)"',
      'change=null -> "p (modified)"',
      'change=true -> "p (True)"',
      'change=false -> "p (modified)"',
      'change=0 -> "p (modified)"',
      'change=3 -> "p (3)"',
      'change=1.5 -> "p (1.5)"',
      'change="4" -> "p (4)"',
      'change="" -> "p (modified)"',
      'change="x" -> "p (x)"',
      'change=[] -> "p (modified)"',
      'change=["a"] -> "p ([\'a\'])"',
      'change={} -> "p (modified)"',
      'change={"k":1} -> "p ({\'k\': 1})"',
      'from=absent -> "p (modified)"',
      'from=null -> "p (modified)"',
      'from=true -> "p (modified, from True)"',
      'from=false -> "p (modified)"',
      'from=0 -> "p (modified)"',
      'from=3 -> "p (modified, from 3)"',
      'from=1.5 -> "p (modified, from 1.5)"',
      'from="4" -> "p (modified, from 4)"',
      'from="" -> "p (modified)"',
      'from="x" -> "p (modified, from x)"',
      'from=[] -> "p (modified)"',
      'from=["a"] -> "p (modified, from [\'a\'])"',
      'from={} -> "p (modified)"',
      'from={"k":1} -> "p (modified, from {\'k\': 1})"',
    ]);
  });

  it("lines_added and lines_removed in each form", () => {
    const rows = [
      ...FORMS.map(
        ([l, v]) => `added=${l} -> ${line(withKey({ path: "p", lines_removed: 1 }, "lines_added", v))}`,
      ),
      ...FORMS.map(
        ([l, v]) => `removed=${l} -> ${line(withKey({ path: "p", lines_added: 2 }, "lines_removed", v))}`,
      ),
    ];
    expect(rows).toStrictEqual([
      'added=absent -> "p (modified)"',
      'added=null -> "p (modified)"',
      'added=true -> "p (modified, +True/-1)"',
      'added=false -> "p (modified, +False/-1)"',
      'added=0 -> "p (modified, +0/-1)"',
      'added=3 -> "p (modified, +3/-1)"',
      'added=1.5 -> "p (modified)"',
      'added="4" -> "p (modified)"',
      'added="" -> "p (modified)"',
      'added="x" -> "p (modified)"',
      'added=[] -> "p (modified)"',
      'added=["a"] -> "p (modified)"',
      'added={} -> "p (modified)"',
      'added={"k":1} -> "p (modified)"',
      'removed=absent -> "p (modified, +2/-0)"',
      'removed=null -> "p (modified, +2/-0)"',
      'removed=true -> "p (modified, +2/-True)"',
      'removed=false -> "p (modified, +2/-0)"',
      'removed=0 -> "p (modified, +2/-0)"',
      'removed=3 -> "p (modified, +2/-3)"',
      'removed=1.5 -> "p (modified, +2/-1.5)"',
      'removed="4" -> "p (modified, +2/-4)"',
      'removed="" -> "p (modified, +2/-0)"',
      'removed="x" -> "p (modified, +2/-x)"',
      'removed=[] -> "p (modified, +2/-0)"',
      'removed=["a"] -> "p (modified, +2/-[\'a\'])"',
      'removed={} -> "p (modified, +2/-0)"',
      'removed={"k":1} -> "p (modified, +2/-{\'k\': 1})"',
    ]);
  });
});

describe("a desktop perception reduced for the model", () => {
  it("an element keeps a key unless it holds null, empty text, an empty list or an empty object; states as text", () => {
    const element = (e: Record<string, unknown>): string =>
      shown("desktop_observe", { sig: "s", frame_token: "t", elements: [e] }, "elements", 0);
    const rows = [
      ...FORMS.map(([l, v]) => `value=${l} -> ${element(withKey({ id: 1 }, "value", v))}`),
      `states -> ${element({ id: 1, states: ["on", 5, true, null, 1.5, ["x"], { k: "v" }, "eighth"] })}`,
      `states text -> ${element({ id: 1, states: "on" })}`,
    ];
    expect(rows).toStrictEqual([
      'value=absent -> {"id":1}',
      'value=null -> {"id":1}',
      'value=true -> {"id":1,"value":true}',
      'value=false -> {"id":1,"value":false}',
      'value=0 -> {"id":1,"value":0}',
      'value=3 -> {"id":1,"value":3}',
      'value=1.5 -> {"id":1,"value":1.5}',
      'value="4" -> {"id":1,"value":"4"}',
      'value="" -> {"id":1}',
      'value="x" -> {"id":1,"value":"x"}',
      'value=[] -> {"id":1}',
      'value=["a"] -> {"id":1,"value":["a"]}',
      'value={} -> {"id":1}',
      'value={"k":1} -> {"id":1,"value":{"k":1}}',
      'states -> {"id":1,"states":["on","5","True","None","1.5","[\'x\']"]}',
      'states text -> {"id":1}',
    ]);
  });
});

describe("the emission cap of a result, from the context size", () => {
  it("each size", () => {
    const sizes = [null, 0, -5, 1, 8192, 123457.9, 1e6, 1e15, Number.NaN, Infinity];
    const rows = sizes.map((n) => `${String(n)} -> ${outcome(() => emitCapTokens(n))}`);
    expect(rows).toStrictEqual([
      "null -> 2400",
      "0 -> 2400",
      "-5 -> 2400",
      "1 -> 2400",
      "8192 -> 2400",
      "123457.9 -> 7407",
      "1000000 -> 25000",
      "1000000000000000 -> 25000",
      "NaN -> 2400",
      "Infinity -> OverflowError: cannot convert float infinity to integer",
    ]);
  });
});

describe("the target of a mutating call in the compaction ledger", () => {
  it("path, filename, paths, name and repo in each form; arguments as text", () => {
    const target = (a: unknown): string => outcome(() => extractTargetPath(a));
    const rows = [
      ...FORMS.map(([l, v]) => `path=${l} -> ${target(withKey({}, "path", v))}`),
      ...FORMS.map(([l, v]) => `filename=${l} -> ${target(withKey({ path: "" }, "filename", v))}`),
      ...FORMS.map(([l, v]) => `paths=[${l},"b"] -> ${target({ paths: [v ?? null, "b"] })}`),
      ...FORMS.map(([l, v]) => `name=${l} -> ${target(withKey({}, "name", v))}`),
      ...FORMS.map(([l, v]) => `repo=${l} -> ${target(withKey({ path: "f" }, "repo", v))}`),
      ...FORMS.map(([l, v]) => `repo=${l}, no path -> ${target(withKey({}, "repo", v))}`),
      `text -> ${target('{"path": "a/b", "repo": "r"}')}`,
      `text not JSON -> ${target("{path")}`,
      `list -> ${target(["a"])}`,
    ];
    expect(rows).toStrictEqual([
      'path=absent -> ""',
      'path=null -> ""',
      'path=true -> "True"',
      'path=false -> ""',
      'path=0 -> ""',
      'path=3 -> "3"',
      'path=1.5 -> "1.5"',
      'path="4" -> "4"',
      'path="" -> ""',
      'path="x" -> "x"',
      'path=[] -> ""',
      'path=["a"] -> "[\'a\']"',
      'path={} -> ""',
      'path={"k":1} -> "{\'k\': 1}"',
      'filename=absent -> ""',
      'filename=null -> ""',
      'filename=true -> "True"',
      'filename=false -> ""',
      'filename=0 -> ""',
      'filename=3 -> "3"',
      'filename=1.5 -> "1.5"',
      'filename="4" -> "4"',
      'filename="" -> ""',
      'filename="x" -> "x"',
      'filename=[] -> ""',
      'filename=["a"] -> "[\'a\']"',
      'filename={} -> ""',
      'filename={"k":1} -> "{\'k\': 1}"',
      'paths=[absent,"b"] -> " (+1)"',
      'paths=[null,"b"] -> " (+1)"',
      'paths=[true,"b"] -> "True (+1)"',
      'paths=[false,"b"] -> " (+1)"',
      'paths=[0,"b"] -> " (+1)"',
      'paths=[3,"b"] -> "3 (+1)"',
      'paths=[1.5,"b"] -> "1.5 (+1)"',
      'paths=["4","b"] -> "4 (+1)"',
      'paths=["","b"] -> " (+1)"',
      'paths=["x","b"] -> "x (+1)"',
      'paths=[[],"b"] -> " (+1)"',
      'paths=[["a"],"b"] -> "[\'a\'] (+1)"',
      'paths=[{},"b"] -> " (+1)"',
      'paths=[{"k":1},"b"] -> "{\'k\': 1} (+1)"',
      'name=absent -> ""',
      'name=null -> ""',
      'name=true -> "True"',
      'name=false -> ""',
      'name=0 -> ""',
      'name=3 -> "3"',
      'name=1.5 -> "1.5"',
      'name="4" -> "4"',
      'name="" -> ""',
      'name="x" -> "x"',
      'name=[] -> ""',
      'name=["a"] -> "[\'a\']"',
      'name={} -> ""',
      'name={"k":1} -> "{\'k\': 1}"',
      'repo=absent -> "f"',
      'repo=null -> "f"',
      'repo=true -> "True:f"',
      'repo=false -> "f"',
      'repo=0 -> "f"',
      'repo=3 -> "3:f"',
      'repo=1.5 -> "1.5:f"',
      'repo="4" -> "4:f"',
      'repo="" -> "f"',
      'repo="x" -> "x:f"',
      'repo=[] -> "f"',
      'repo=["a"] -> "[\'a\']:f"',
      'repo={} -> "f"',
      'repo={"k":1} -> "{\'k\': 1}:f"',
      'repo=absent, no path -> ""',
      'repo=null, no path -> ""',
      'repo=true, no path -> "True"',
      'repo=false, no path -> ""',
      'repo=0, no path -> ""',
      'repo=3, no path -> "3"',
      'repo=1.5, no path -> "1.5"',
      'repo="4", no path -> "4"',
      'repo="", no path -> ""',
      'repo="x", no path -> "x"',
      'repo=[], no path -> ""',
      'repo=["a"], no path -> "[\'a\']"',
      'repo={}, no path -> ""',
      'repo={"k":1}, no path -> "{\'k\': 1}"',
      'text -> "r:a/b"',
      'text not JSON -> ""',
      'list -> ""',
    ]);
  });

  it("ledger lines split at each line break", () => {
    const breaks: [string, string][] = [
      ["LF", "\n"],
      ["CRLF", "\r\n"],
      ["CR", "\r"],
      ["VT", "\u000b"],
      ["FF", "\u000c"],
      ["FS", "\u001c"],
      ["GS", "\u001d"],
      ["RS", "\u001e"],
      ["US", "\u001f"],
      ["NEL", "\u0085"],
      ["LS", "\u2028"],
      ["PS", "\u2029"],
    ];
    const ledger = (sep: string): string =>
      `x [ARTIFACTS v=1]\n- edit a.py (3 chars, ok)${sep}- write b.md (5 chars, ok)\n[/ARTIFACTS]`;
    const rows = breaks.map(([l, sep]) => `${l} -> ${outcome(() => parseLedgerLines(ledger(sep)))}`);
    expect(rows).toStrictEqual([
      'LF -> ["- edit a.py (3 chars, ok)","- write b.md (5 chars, ok)"]',
      'CRLF -> ["- edit a.py (3 chars, ok)","- write b.md (5 chars, ok)"]',
      'CR -> ["- edit a.py (3 chars, ok)","- write b.md (5 chars, ok)"]',
      'VT -> ["- edit a.py (3 chars, ok)","- write b.md (5 chars, ok)"]',
      'FF -> ["- edit a.py (3 chars, ok)","- write b.md (5 chars, ok)"]',
      'FS -> ["- edit a.py (3 chars, ok)","- write b.md (5 chars, ok)"]',
      'GS -> ["- edit a.py (3 chars, ok)","- write b.md (5 chars, ok)"]',
      'RS -> ["- edit a.py (3 chars, ok)","- write b.md (5 chars, ok)"]',
      'US -> ["- edit a.py (3 chars, ok)\\u001f- write b.md (5 chars, ok)"]',
      'NEL -> ["- edit a.py (3 chars, ok)","- write b.md (5 chars, ok)"]',
      'LS -> ["- edit a.py (3 chars, ok)","- write b.md (5 chars, ok)"]',
      'PS -> ["- edit a.py (3 chars, ok)","- write b.md (5 chars, ok)"]',
    ]);
  });
});

describe("the sandbox prefix template of the administrator", () => {
  it("conversions !r and !s of each account name", async () => {
    vi.spyOn(CTX, "override").mockImplementation((chemin: string, defaut = "") =>
      chemin === "context.sandbox_prefix" ? "[{username!r}|{root!s}|{username}]" : defaut,
    );
    const names = [
      "alice",
      "o'brien",
      'say "hi"',
      "both'\"",
      "a\\b",
      "é",
      "tab\tx",
      "nl\nx",
      "\u0085",
      "\u200b",
      "\u{1F600}",
    ];
    const rows: string[] = [];
    for (const n of names) rows.push(`${dump(n)} -> ${dump(await buildRuntimeSandboxContext(n))}`);
    expect(rows).toStrictEqual([
      '"alice" -> "[\'alice\'|alice|alice]"',
      '"o\'brien" -> "[\\"o\'brien\\"|o\'brien|o\'brien]"',
      '"say \\"hi\\"" -> "[\'say \\"hi\\"\'|say \\"hi\\"|say \\"hi\\"]"',
      '"both\'\\"" -> "[\'both\\\\\'\\"\'|both\'\\"|both\'\\"]"',
      '"a\\\\b" -> "[\'a\\\\\\\\b\'|a\\\\b|a\\\\b]"',
      '"é" -> "[\'é\'|é|é]"',
      '"tab\\tx" -> "[\'tab\\\\tx\'|tab\\tx|tab\\tx]"',
      '"nl\\nx" -> "[\'nl\\\\nx\'|nl\\nx|nl\\nx]"',
      '"\u0085" -> "[\'\\\\x85\'|\u0085|\u0085]"',
      '"\u200b" -> "[\'\\\\u200b\'|\u200b|\u200b]"',
      '"😀" -> "[\'😀\'|😀|😀]"',
    ]);
  });
});

describe("the active tools manifest", () => {
  it("names that are not text, padded or empty", () => {
    const text = buildActiveToolsManifest([
      " read_file ",
      5,
      true,
      null,
      1.5,
      ["x"],
      { k: 1 },
      "",
      "rag_search",
    ]);
    expect(text.split("\n")).toStrictEqual([
      "# Active tools (this session)",
      "",
      "The tools callable this session are EXACTLY the ones below — a tool absent from this list does not exist right now (do not assume or invent one, and do not conclude a capability is missing without checking here first).",
      "",
      "- other: 1.5, 5, None, True, ['x'], rag_search, read_file, {'k': 1}",
    ]);
  });
});

describe("compaction thresholds written by the account", () => {
  it("each form, percentage, tokens and rounds", () => {
    const values: [string, unknown][] = [
      ...FORMS,
      ['" 50 "', " 50 "],
      ['"+50"', "+50"],
      ['"5_0"', "5_0"],
      ['"50.5"', "50.5"],
      ["Arabic-Indic 50", "٥٠"],
      ["50.7", 50.7],
      ["-1", -1],
      ["1e20", 1e20],
      ["NaN", Number.NaN],
      ["Infinity", Infinity],
      ['"1e3"', "1e3"],
    ];
    const rows = values.map(
      ([l, v]) =>
        `${l} -> pct=${outcome(() => clampThresholdPct(v))} tokens=${outcome(() => clampThresholdTokens(v))} rounds=${outcome(() => clampMaxRounds(v))}`,
    );
    expect(rows).toStrictEqual([
      "absent -> pct=0 tokens=0 rounds=0",
      "null -> pct=0 tokens=0 rounds=0",
      "true -> pct=30 tokens=2048 rounds=1",
      "false -> pct=0 tokens=0 rounds=0",
      "0 -> pct=0 tokens=0 rounds=0",
      "3 -> pct=30 tokens=2048 rounds=3",
      "1.5 -> pct=30 tokens=2048 rounds=1",
      '"4" -> pct=30 tokens=2048 rounds=4',
      '"" -> pct=0 tokens=0 rounds=0',
      '"x" -> pct=0 tokens=0 rounds=0',
      "[] -> pct=0 tokens=0 rounds=0",
      '["a"] -> pct=0 tokens=0 rounds=0',
      "{} -> pct=0 tokens=0 rounds=0",
      '{"k":1} -> pct=0 tokens=0 rounds=0',
      '" 50 " -> pct=50 tokens=2048 rounds=50',
      '"+50" -> pct=50 tokens=2048 rounds=50',
      '"5_0" -> pct=50 tokens=2048 rounds=50',
      '"50.5" -> pct=0 tokens=0 rounds=0',
      "Arabic-Indic 50 -> pct=50 tokens=2048 rounds=50",
      "50.7 -> pct=50 tokens=2048 rounds=50",
      "-1 -> pct=0 tokens=0 rounds=-1",
      "1e20 -> pct=100 tokens=4000000 rounds=200",
      "NaN -> pct=0 tokens=0 rounds=0",
      "Infinity -> pct=OverflowError: cannot convert float infinity to integer tokens=OverflowError: cannot convert float infinity to integer rounds=OverflowError: cannot convert float infinity to integer",
      '"1e3" -> pct=0 tokens=0 rounds=0',
    ]);
  });
});
