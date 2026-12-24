// SPDX-License-Identifier: MIT
/** packages/sandbox/test/console-reading-forms.test.ts — what the console sends for a disk threshold, one form at a time (value kept or 400 text), and the network profile an account's settings resolve to. */
import { HttpError } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { assainirSeuilsDisque, resolveNetworkProfileIdFromSettings } from "../src";

/** The warning threshold kept, or the status and text of the refusal. */
function warnThreshold(value: unknown): number | string {
  try {
    return assainirSeuilsDisque({ warn_pct: value }).warn_pct;
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return `${e.statusCode} ${e.message}`;
  }
}

const NBSP = String.fromCodePoint(0xa0);

const THRESHOLDS: [string, unknown, number | string][] = [
  ["50", 50, 50],
  ['"50"', "50", 50],
  ['" 50 "', " 50 ", 50],
  ['"+50"', "+50", 50],
  ['"50.0"', "50.0", "400 disk.warn_pct doit être un entier"],
  ["50.7", 50.7, 50],
  ["true", true, "400 disk.warn_pct doit être un entier"],
  ["false", false, "400 disk.warn_pct doit être un entier"],
  ["null", null, "400 disk.warn_pct doit être un entier"],
  ['""', "", "400 disk.warn_pct doit être un entier"],
  ["Arabic-Indic digits", "٥٠", "400 disk.warn_pct doit être un entier"],
  ['"5_0"', "5_0", "400 disk.warn_pct doit être un entier"],
  ["[50]", [50], "400 disk.warn_pct doit être un entier"],
  ["{}", {}, "400 disk.warn_pct doit être un entier"],
  ["NEL after", "50\u0085", 50],
];

const PROFILES: [{ forced_network_profile_id: string; network_profile_id: string }, string][] = [
  [{ forced_network_profile_id: " lan ", network_profile_id: "web" }, "lan"],
  [{ forced_network_profile_id: "", network_profile_id: " web " }, "web"],
  [{ forced_network_profile_id: "  ", network_profile_id: "" }, "isolated"],
  [{ forced_network_profile_id: `${NBSP}lan${NBSP}`, network_profile_id: "" }, "lan"],
];

describe("console forms of a disk threshold", () => {
  it.each(THRESHOLDS)("warn_pct %s", (_label, value, expected) => {
    expect(warnThreshold(value)).toBe(expected);
  });
});

describe("network profile of an account", () => {
  it.each(PROFILES)("%j", (settings, expected) => {
    expect(resolveNetworkProfileIdFromSettings(settings)).toBe(expected);
  });
});
