// SPDX-License-Identifier: MIT
/** apps/core/test/loop/echecs-visibles.test.ts — failures of the agent loop that used to be swallowed are logged; expected non-JSON text stays quiet. */
import "../moteur-environnement";

import { brancherJournal } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installerCrochetJournal } from "../../src/journal";
import { looksLikePureToolCallText } from "../../src/loop/analyse-appels";
import { sansAlerteDisque } from "../../src/loop/dispatch-outils";
import { isJsonReadError } from "../../src/loop/json-errors";
import { uidPourNom, viderCacheUids } from "../../src/loop/journal-llm";
import { todoStatusReminder } from "../../src/loop/orchestrateur";
import {
  installerMetriquesBoucle,
  installerRegistreUsage,
  installerTodos,
  logMetric,
  recordTurnUsage,
} from "../../src/loop/ports";
import type { UsageTour } from "../../src/loop/ports";

const warn = vi.fn();

beforeEach(() => {
  warn.mockClear();
  brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));
  viderCacheUids();
});

afterEach(() => {
  brancherJournal(null);
  installerMetriquesBoucle(null);
  installerRegistreUsage(null);
  installerTodos(null);
});

const warned = (label: string): boolean =>
  warn.mock.calls.some((c) => typeof c[0] === "string" && c[0].startsWith(label));

describe("background writes of the loop", () => {
  it("a failing metric sink is logged and never reaches the loop", async () => {
    installerMetriquesBoucle(() => Promise.reject(new Error("db down")));
    expect(() => logMetric("tool_call", 1, {})).not.toThrow();
    await vi.waitFor(() => expect(warned("[loop] metric write")).toBe(true));
  });

  it("a failing usage record is logged", () => {
    installerRegistreUsage(() => {
      throw new Error("usage sink down");
    });
    expect(() => recordTurnUsage({} as UsageTour)).not.toThrow();
    expect(warned("[loop] turn usage record")).toBe(true);
  });
});

describe("todo reminder", () => {
  it("a failing todo port yields no reminder and a trace", async () => {
    installerTodos({ todosDuChat: () => Promise.reject(new Error("store down")) });
    expect(await todoStatusReminder("alice", "chat-1")).toBeNull();
    expect(warned("[loop] todo reminder")).toBe(true);
  });
});

describe("LLM journal", () => {
  it("an unavailable database is logged when resolving a user name", async () => {
    expect(await uidPourNom("alice")).toBeNull();
    expect(warned("[llm-journal] user lookup")).toBe(true);
  });
});

describe("expected non-JSON text", () => {
  it("is recognized without a trace", () => {
    expect(isJsonReadError(new SyntaxError("Expecting value"))).toBe(true);
    expect(isJsonReadError(new TypeError("bug"))).toBe(false);
    expect(sansAlerteDisque('plain text with "disk_warning" inside')).toBe(
      'plain text with "disk_warning" inside',
    );
    expect(warn).not.toHaveBeenCalled();
  });

  // Changed (F4-C1): such a result is no JSON for the loop and stays as the tool wrote it (it was read rounded: the integer written null).
  it("an integer over 4300 digits in a tool result is not a failure of the loop", () => {
    const brut = `{"disk_warning":1,"x":${"9".repeat(5000)}}`;
    expect(sansAlerteDisque(brut)).toBe(brut);
    expect(warn).not.toHaveBeenCalled();
  });

  // Changed: JSON.parse reads 10,000 nested lists (Python's recursion limit refused them), so the closed text is JSON like any other.
  it("a very deeply nested final text raises nothing", () => {
    expect(looksLikePureToolCallText("[".repeat(10_000))).toBe(false);
    expect(looksLikePureToolCallText("[".repeat(10_000) + "]".repeat(10_000))).toBe(true);
  });

  // Changed (F4.2c): it was read plainly with a warning; a call in such a text is now refused like on the native channel.
  it("a very deeply nested text holding a long integer is JSON, with no warning", () => {
    const lines: string[] = [];
    installerCrochetJournal((_level, message) => void lines.push(message));
    try {
      const text = "[".repeat(10_000) + "12345678901234567890" + "]".repeat(10_000);
      expect(looksLikePureToolCallText(text)).toBe(true);
    } finally {
      installerCrochetJournal(null);
    }
    expect(lines).toEqual([]);
  });
});
