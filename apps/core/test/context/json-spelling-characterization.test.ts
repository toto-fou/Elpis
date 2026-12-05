// SPDX-License-Identifier: MIT
/** apps/core/test/context/json-spelling-characterization.test.ts — JSON text the model reads after the context rewrites a tool result or call arguments: spelling, floats, non-finite numbers, long integers, invalid text. */
import "../moteur-environnement";

import { describe, expect, it } from "vitest";

import {
  chargerJson,
  condensePrunedOutput,
  condenseWriteArguments,
  sanitizeMessageHistory,
} from "../../src/context/elagage";
import { prepareToolResultForModel } from "../../src/context/tool-result-view";

describe("condensed write arguments (rebuilt at each turn from the stored history)", () => {
  // Changed (F4-C1): a long integer keeps its digits (it was the nearest double).
  it("kept fields: non-ASCII, a float written 1.0, a long integer", () => {
    expect(condenseWriteArguments('{"path": "é.txt", "mode": 1.0, "n": 12345678901234567890}')).toBe(
      '{"path":"é.txt","mode":1,"n":12345678901234567890}',
    );
  });

  it("a bare NaN and text that is not JSON", () => {
    expect(condenseWriteArguments('{"path": "a", "x": NaN}')).toMatch(/^\{"content":"/u);
    expect(condenseWriteArguments("{oops")).toMatch(/^\{"content":"/u);
  });
});

describe("tool results prepared for the model", () => {
  it("files_changed and diff compaction", () => {
    expect(
      prepareToolResultForModel(
        "write_file",
        '{"ok": true, "files_changed": [{"path": "é.txt", "change": "modified", "lines_added": 1, "lines_removed": 0}], "f": 1.0}',
      ),
    ).toBe('{"ok":true,"files_changed":["é.txt (modified, +1/-0)"],"f":1}');
    expect(
      prepareToolResultForModel(
        "edit_file",
        '{"ok": true, "diff": "@@ -1 +1 @@", "lines_added": 1, "lines_removed": 1, "t": 2.5}',
      ),
    ).toBe(
      '{"ok":true,"lines_added":1,"lines_removed":1,"t":2.5,"diff_stat":"+1/-1 lines",' +
        '"diff_note":"full diff shown to the user; re-read the file if you need the exact content"}',
    );
  });
});

describe("an integer beyond 2^53 in a tool result the context rewrites for the model", () => {
  const ID = "1234567890123456789";
  const NOTE = "full diff shown to the user; re-read the file if you need the exact content";

  // Changed (F4-C1): each keeps the digits as the tool wrote them (each wrote the nearest double).
  it("diff removed, files changed on one line, desktop elements reduced", () => {
    expect(
      prepareToolResultForModel("edit_file", `{"ok": true, "diff": "@@", "lines_added": ${ID}, "id": ${ID}}`),
    ).toBe(`{"ok":true,"lines_added":${ID},"id":${ID},"diff_stat":"+${ID}/-0 lines","diff_note":"${NOTE}"}`);
    expect(
      prepareToolResultForModel(
        "write_file",
        `{"files_changed": [{"path": "a", "change": "added", "lines_added": ${ID}}], "id": ${ID}}`,
      ),
    ).toBe(`{"files_changed":["a (added, +${ID}/-0)"],"id":${ID}}`);
    expect(
      prepareToolResultForModel(
        "desktop_observe",
        `{"elements": [{"id": ${ID}, "states": [${ID}, "on"]}], "frame_token": "f", "w": ${ID}}`,
      ),
    ).toBe(`{"elements":[{"id":${ID},"states":["${ID}","on"]}],"w":${ID}}`);
  });

  it("a pruned result keeps the digits of its facts", () => {
    const call = { id: "c1", function: { name: "grep", arguments: '{"pattern": "x"}' } };
    expect(condensePrunedOutput(`{"ok": true, "count": ${ID}, "id": ${ID}}`, call)).toBe(
      `[Old tool output cleared: grep ok, pattern=x, 69 chars, count=${ID} — use session_search to retrieve it]`,
    );
  });

  it("call arguments held as an object with a bigint: written with its digits", () => {
    const out = sanitizeMessageHistory([
      { role: "user", content: "q" },
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "c1", type: "function", function: { name: "t", arguments: { n: BigInt(ID) } } }],
      },
      { role: "tool", tool_call_id: "c1", content: "ok" },
    ]) as Record<string, unknown>[];
    const calls = out[1]?.["tool_calls"] as { function: { arguments: string } }[];
    expect(calls[0]?.function.arguments).toBe(`{"n":${ID}}`);
  });
});

describe("history repair: call arguments held as an object", () => {
  it("written as JSON text", () => {
    const out = sanitizeMessageHistory([
      { role: "user", content: "q" },
      {
        role: "assistant",
        content: "",
        tool_calls: [
          {
            id: "c1",
            type: "function",
            function: { name: "t", arguments: { a: "é", f: 1.5 } },
          },
        ],
      },
      { role: "tool", tool_call_id: "c1", content: "ok" },
    ]) as Record<string, unknown>[];
    const calls = out[1]?.["tool_calls"] as { function: { arguments: string } }[];
    expect(calls[0]?.function.arguments).toBe('{"a":"é","f":1.5}');
  });
});

describe("JSON read of a history text", () => {
  // Changed (F4-C1): a long integer is a bigint with its digits (it was the nearest double).
  it("a long integer, NaN, invalid text", () => {
    const lu = chargerJson('{"n": 12345678901234567890, "z": NaN}');
    expect(lu.ok).toBe(false);
    const n = chargerJson('{"n": 12345678901234567890}');
    expect(n.ok && (n.valeur as Record<string, unknown>)["n"]).toBe(12345678901234567890n);
    expect(chargerJson("{").ok).toBe(false);
  });

  it("an integer that cannot be read exactly makes no JSON: a result stays as written, call arguments stay valid", () => {
    const huge = "9".repeat(4301);
    expect(chargerJson(`{"n": ${huge}, "m": 12345678901234567890}`)).toEqual({ ok: false });
    const result = `{"ok": true, "diff": "@@", "lines_added": 1, "n": ${huge}}`;
    expect(prepareToolResultForModel("edit_file", result)).toBe(result);
    const out = sanitizeMessageHistory([
      { role: "user", content: "q" },
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "c1", type: "function", function: { name: "t", arguments: `{"n": ${huge}}` } }],
      },
      { role: "tool", tool_call_id: "c1", content: "ok" },
    ]) as Record<string, unknown>[];
    const calls = out[1]?.["tool_calls"] as { function: { arguments: string } }[];
    expect(calls[0]?.function.arguments).toBe(`{"n": ${huge}}`);
  });
});
