// SPDX-License-Identifier: MIT
/** apps/core/test/loop/json-spelling-characterization.test.ts — JSON texts of the loop the model or the console reads (fixed results, a sub-agent's view of a result, the bounded traffic log) and how a result is read for failure: spelling, floats, non-finite numbers. */
import "../moteur-environnement";

import { brancherJournal } from "@elpis/common";
import { describe, expect, it, vi } from "vitest";

import { resultIsError } from "../../src/loop/contrat-resultat";
import { desktopEventExtra, sansAlerteDisque } from "../../src/loop/dispatch-outils";
import { executeToolBatch, NON_DEMARRE } from "../../src/loop/execution-outils";
import { jsonBorne } from "../../src/loop/journal-llm";
import { SENTINELLE } from "../../src/loop/run";

describe("fixed results the model reads", () => {
  it("not started and interrupted", () => {
    expect(NON_DEMARRE).toBe(
      '{"error":"not_started","message":"interrupted before starting: the tool was NOT run and nothing changed; run it again if needed"}',
    );
    expect(SENTINELLE).toBe(
      '{"error":"interrupted before completion: execution NOT confirmed (the tool may have partly acted); check the state before running it again"}',
    );
  });
});

describe("a result seen by a sub-agent (disk warning removed)", () => {
  // Changed (F4-C1): a long integer keeps its digits (it was the nearest double).
  it("non-ASCII, a float written 1.0, a long integer; a bare NaN read as null; invalid text kept", () => {
    expect(
      sansAlerteDisque('{"ok": true, "disk_warning": "x", "v": "é", "f": 1.0, "n": 12345678901234567890}'),
    ).toBe('{"ok":true,"v":"é","f":1,"n":12345678901234567890}');
    expect(sansAlerteDisque('{"disk_warning": "x", "z": NaN}')).toBe('{"z":null}');
    expect(sansAlerteDisque('{"disk_warning": oops')).toBe('{"disk_warning": oops');
  });
});

describe("a todo list update the model reads (its todos go to the console)", () => {
  // Changed (F4-C1): a long integer keeps its digits (it was the nearest double).
  it("the result without its todos keeps the digits of a long integer", async () => {
    const r = await executeToolBatch([{ call_id: "c", tool_name: "todowrite", final_args: {}, meta: null }], {
      executeSingle: () =>
        Promise.resolve(
          '{"ok": true, "todos": [{"t": 1}], "remaining": 1, "checklist": "[ ] 1", "n": 12345678901234567890}',
        ),
      recordMetric: () => undefined,
      isToolFailure: () => false,
      onEvent: () => undefined,
      username: "u",
      chatId: null,
      onCancelSnapshot: () => Promise.resolve(),
      iteration: 0,
    });
    expect(r.get(0)).toBe('{"ok":true,"remaining":1,"checklist":"[ ] 1","n":12345678901234567890}');
  });

  it("an integer that cannot be read exactly: the result stays as written, no todo event, no warning", async () => {
    const text = `{"ok": true, "todos": [{"t": 1}], "remaining": 1, "checklist": "[ ] 1", "n": ${"9".repeat(4301)}}`;
    const events: unknown[] = [];
    const warn = vi.fn();
    brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));
    try {
      const r = await executeToolBatch(
        [{ call_id: "c", tool_name: "todowrite", final_args: {}, meta: null }],
        {
          executeSingle: () => Promise.resolve(text),
          recordMetric: () => undefined,
          isToolFailure: () => false,
          onEvent: (e) => void events.push(e),
          username: "u",
          chatId: null,
          onCancelSnapshot: () => Promise.resolve(),
          iteration: 0,
        },
      );
      const todos = events.filter((e) => (e as { type?: unknown }).type === "todo_updated");
      expect([r.get(0), todos, warn.mock.calls]).toEqual([text, [], []]);
    } finally {
      brancherJournal(null);
    }
  });
});

describe("failure of a result", () => {
  it("a bare NaN, text that is not JSON", () => {
    expect(resultIsError('{"ok": false, "x": NaN}')).toBe(true);
    expect(resultIsError('{"error": Infinity}')).toBe(true);
    expect(resultIsError("{")).toBe(false);
  });
});

describe("bounded JSON of the LLM traffic log", () => {
  it("non-ASCII, a float, nested values, the limit", () => {
    const v = { messages: [{ role: "user", content: "é" }], t: 1.5, n: [1, null, true] };
    expect(jsonBorne(v, 1000)).toBe('{"messages":[{"role":"user","content":"é"}],"t":1.5,"n":[1,null,true]}');
    expect(jsonBorne(v, 20)).toBe('{"messages":[{"role"');
    expect(jsonBorne({ x: Number.NaN }, 100)).toBe('{"x":null}');
  });
});

describe("a desktop result holding a bare NaN", () => {
  it("still gives its signature", () => {
    expect(desktopEventExtra("desktop_observe", '{"sig": "s1", "load": NaN}', false)).toEqual({ sig: "s1" });
  });
});
