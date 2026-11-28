// SPDX-License-Identifier: MIT
/** apps/core/test/llm/providers/characterization-remote-sampling-caps.test.ts — which length caps of a sampling override a remote target receives: `max_completion_tokens` as given (number, float wrapper, long integer, text, boolean, container) and `max_tokens` after the override's own filter. */
import "../environnement-fournisseurs";

// eslint-disable-next-line elpis/no-python-shim -- the decoder's float wrapper is an input form of the override under test
import { brancherJournal, FlottantPy, resetWarnThrottle } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { remoteSampling } from "../../../src/llm/providers/openai-compat";

/** The cap is sent exactly as the override holds it (same value, same object). */
const AS_GIVEN = "as given";
const SKIPPED = "skipped";
const THROWS = "throws";
type Outcome = typeof AS_GIVEN | typeof SKIPPED | typeof THROWS | number;

function outcomeOf(key: string, value: unknown): Outcome {
  let sent: Record<string, unknown>;
  try {
    sent = remoteSampling({ [key]: value });
  } catch (e) {
    if (e instanceof Error) return THROWS;
    throw e;
  }
  if (!Object.hasOwn(sent, key)) return SKIPPED;
  const cap = sent[key];
  if (Object.is(cap, value)) return AS_GIVEN;
  if (typeof cap === "number") return cap;
  throw new Error(`a cap of another form was sent: ${String(cap)}`);
}

const HUGE = "9".repeat(400);

describe("max_completion_tokens of a remote target", () => {
  it.each<[string, unknown, Outcome]>([
    ["positive integer", 100, AS_GIVEN],
    ["one", 1, AS_GIVEN],
    ["fraction above one", 1.5, AS_GIVEN],
    ["fraction below one", 0.999, SKIPPED],
    ["zero", 0, SKIPPED],
    ["negative zero", -0, SKIPPED],
    ["negative", -1, SKIPPED],
    ["large number", 1e20, AS_GIVEN],
    ["NaN", Number.NaN, SKIPPED],
    ["Infinity", Number.POSITIVE_INFINITY, SKIPPED],
    ["-Infinity", Number.NEGATIVE_INFINITY, SKIPPED],
    ["float wrapper 100.0", new FlottantPy(100), AS_GIVEN],
    ["float wrapper 0.5", new FlottantPy(0.5), SKIPPED],
    ["float wrapper Infinity", new FlottantPy(Number.POSITIVE_INFINITY), SKIPPED],
    ["float wrapper NaN", new FlottantPy(Number.NaN), SKIPPED],
    ["long integer", 10n ** 30n, AS_GIVEN],
    ["long integer one", 1n, AS_GIVEN],
    ["long integer zero", 0n, SKIPPED],
    ["long integer negative", -5n, SKIPPED],
    ["true", true, SKIPPED],
    ["false", false, SKIPPED],
    ["text", "64", AS_GIVEN],
    ["text with spaces", " 64 ", AS_GIVEN],
    ["text with tab and newline", "\t64\n", AS_GIVEN],
    ["text with no-break space", "\u00a064", AS_GIVEN],
    ["text with next line", "\u008564", AS_GIVEN],
    ["text with plus sign", "+64", AS_GIVEN],
    ["text with leading zero", "064", AS_GIVEN],
    ["text zero", "0", SKIPPED],
    ["text negative", "-1", SKIPPED],
    ["text negative zero", "-0", SKIPPED],
    ["text fraction", "1.5", SKIPPED],
    ["text zero fraction", "64.0", SKIPPED],
    ["text exponent", "1e3", SKIPPED],
    ["empty text", "", SKIPPED],
    ["blank text", " ", SKIPPED],
    ["word", "abc", SKIPPED],
    ["hexadecimal text", "0x40", SKIPPED],
    ["Infinity text", "Infinity", SKIPPED],
    ["NaN text", "NaN", SKIPPED],
    ["text with underscore", "1_000", SKIPPED],
    ["Arabic-Indic digits", "\u0661\u0662", SKIPPED],
    ["fullwidth digit", "\uff11", SKIPPED],
    ["text with file separator", "\u001c64", SKIPPED],
    ["text with byte order mark", "\ufeff64", SKIPPED],
    ["text with zero width space", "\u200b64", SKIPPED],
    ["text of 2^53", "9007199254740992", SKIPPED],
    ["text at or above 2^53", "99999999999999999999", SKIPPED],
    ["text of 400 digits", HUGE, SKIPPED],
    ["text of 4301 digits", "9".repeat(4301), SKIPPED],
    ["list", [64], SKIPPED],
    ["empty list", [], SKIPPED],
    ["object", { n: 64 }, SKIPPED],
    ["null", null, SKIPPED],
  ])("%s", (_label, value, expected) => {
    expect(outcomeOf("max_completion_tokens", value)).toEqual(expected);
  });
});

describe("max_tokens of a remote target", () => {
  it.each<[string, unknown, Outcome]>([
    ["positive integer", 128, AS_GIVEN],
    ["fraction", 1.5, 1],
    ["fraction below one", 0.5, SKIPPED],
    ["zero", 0, SKIPPED],
    ["minus one", -1, SKIPPED],
    ["above the bound", 10_000_000, SKIPPED],
    ["float wrapper", new FlottantPy(128), SKIPPED],
    ["long integer", 128n, SKIPPED],
    ["text", "128", SKIPPED],
    ["true", true, SKIPPED],
    ["null", null, SKIPPED],
  ])("%s", (_label, value, expected) => {
    expect(outcomeOf("max_tokens", value)).toEqual(expected);
  });
});

describe("a length cap that is present but does not read is traced by its key", () => {
  const warn = vi.fn();
  beforeEach(() => {
    resetWarnThrottle();
    warn.mockClear();
    brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));
  });
  afterEach(() => {
    brancherJournal(null);
  });

  it.each<[string, unknown, boolean]>([
    ["true", true, true],
    ["false", false, true],
    ["Infinity", Number.POSITIVE_INFINITY, true],
    ["NaN", Number.NaN, true],
    ["negative", -5, true],
    ["text with underscore", "1_000", true],
    ["Arabic-Indic digits", "\u0661\u0662", true],
    ["text of 2^53", "9007199254740992", true],
    ["text at or above 2^53", "99999999999999999999", true],
    ["word", "abc", true],
    ["list", [64], true],
    ["zero, no cap", 0, false],
    ["minus one, no cap", -1, false],
    ["fraction below one", 0.5, false],
    ["text zero", "0", false],
    ["null", null, false],
    ["positive", 64, false],
    ["text", "64", false],
  ])("max_completion_tokens %s", (_label, value, traced) => {
    remoteSampling({ max_completion_tokens: value });
    expect(warn.mock.calls).toEqual(
      traced
        ? [["[llm] sampling override max_completion_tokens ignored: Error: not a positive integer"]]
        : [],
    );
  });

  it("an absent cap and a max_tokens of 0 or -1 are silent", () => {
    remoteSampling({});
    remoteSampling({ max_tokens: 0 });
    remoteSampling({ max_tokens: -1 });
    expect(warn).not.toHaveBeenCalled();
  });

  it("is throttled per key", () => {
    remoteSampling({ max_completion_tokens: "abc" });
    remoteSampling({ max_completion_tokens: true });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
