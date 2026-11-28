// SPDX-License-Identifier: MIT
/** apps/core/test/read-items-traces.test.ts — readers that left an odd item out without a word: same outcome, one throttled warning naming the site and the paths, never a value; and a listed notification keeps its parsed reference. */
import { brancherJournal, resetWarnThrottle } from "@elpis/common";
import type { Executeur } from "@elpis/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installerCrochetJournal } from "../src/journal";
import { readReportedUsage } from "../src/llm/usage";
import { listNotifications } from "../src/notifications/stockage";
import { parseCategoryRegistry } from "../src/tools/category-registry-schema";
import { parseChatText, parseElpisVoices, readScores } from "../src/voice/service-reply-schema";

const warn = vi.fn();
brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));
const lines = (): string[] => warn.mock.calls.map((c) => String(c[0]));

beforeEach(() => resetWarnThrottle());
afterEach(() => warn.mockClear());

describe("voice", () => {
  it("scores: a segment that is not an object is left out of the filter's figures, with one warning", () => {
    const payload = {
      segments: [{ avg_logprob: -1, no_speech_prob: 0.2 }, 5, "secret-text", { avg_logprob: -3 }],
    };
    expect(readScores(payload)).toEqual([-2, 0.2]);
    expect(lines()).toEqual(["[voice] transcription segment: Error: item 1 skipped, unreadable at (root)"]);
  });

  it("elpis voices: an entry without a name and a body that is not an object hold none, each with a warning", () => {
    expect(
      parseElpisVoices({ installed: [{ name: "a", quality: " high " }, { name: "" }, 7], default: "a" }),
    ).toEqual({ voices: [{ id: "a", quality: "high" }], announced: "a" });
    expect(parseElpisVoices("secret-text")).toEqual({ voices: [], announced: "" });
    expect(lines()).toEqual([
      "[voice] voices entry: Error: item 1 skipped, unreadable at name",
      "[voice] voices reply: Error: skipped, unreadable at (root)",
    ]);
  });

  it("chat text: a part that is not an object with a text is left out, with one warning", () => {
    const reply = { choices: [{ message: { content: [{ text: "a" }, 5, { text: 3 }, {}] } }] };
    expect(parseChatText(reply)).toBe("a ");
    expect(lines()).toEqual(["[voice] chat reply part: Error: item 1 skipped, unreadable at (root)"]);
  });
});

describe("usage report details", () => {
  it("details that are not an object count nothing and are warned about; absent or null ones are not", () => {
    const journal: string[] = [];
    installerCrochetJournal((_level, message) => void journal.push(message));
    try {
      expect(readReportedUsage({ prompt_tokens: 3, prompt_tokens_details: 5 })).toMatchObject({
        prompt: 3,
        cachedTokens: 0,
      });
      expect(
        readReportedUsage({ prompt_tokens: 3, prompt_tokens_details: { cached_tokens: 2 } }),
      ).toMatchObject({
        cachedTokens: 2,
      });
      readReportedUsage({ prompt_tokens: 3, completion_tokens_details: null });
      readReportedUsage({ prompt_tokens: 3 });
    } finally {
      installerCrochetJournal(null);
    }
    expect(journal.filter((m) => m.includes("details"))).toEqual([
      "[llm_usage] [llm] prompt_tokens_details that is not an object ignored: Error: skipped, unreadable at (root)",
    ]);
  });
});

describe("category registry", () => {
  it("a source that is not text is the default, with one warning naming the key", () => {
    expect(parseCategoryRegistry({ descriptors: {}, tool_to_category: {}, source: 5 })?.source).toBe("live");
    expect(parseCategoryRegistry({ descriptors: {}, tool_to_category: {} })?.source).toBe("live");
    expect(parseCategoryRegistry({ descriptors: {}, tool_to_category: {}, source: "static" })?.source).toBe(
      "static",
    );
    expect(lines()).toEqual([
      "[tools] category registry key 'source' unreadable: Error: skipped, unreadable at (root)",
    ]);
  });
});

describe("notifications", () => {
  it("a listed row gives its parsed reference: whole-number text becomes a number, other text stays", async () => {
    const row = (id: number, ref: unknown) => ({
      id,
      kind: "k",
      title: "t",
      body: null,
      ref_type: "run",
      ref_id: ref,
      read_at: null,
      created_at: 10,
    });
    const x = { dialecte: "sqlite", all: async () => [row(1, "12"), row(2, "r-7"), row(3, 4)] };
    const listed = await listNotifications(x as unknown as Executeur, 1);
    expect(listed.map((r) => r["ref_id"])).toEqual([12, "r-7", 4]);
  });
});
