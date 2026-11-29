// SPDX-License-Identifier: MIT
/** apps/core/test/core-features-native-forms.test.ts — the forms read natively by the jobs settings write, the listen host, the first line of an entry and the journal lines. */
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { HttpError } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { hotePourConfig } from "../src/ecoute";
import { assainirReglagesJobs } from "../src/jobs/reglages";
import { journalPath, records } from "../src/memory/journal";
import { fmtEntry } from "../src/memory/outil";

describe("jobs settings written by the console", () => {
  const FORMS: [string, unknown, number | "refused"][] = [
    ["a whole number", 7, 7],
    ["a whole number with a zero fraction", 7.0, 7],
    ["integer text", " 7 ", 7],
    ["text with a zero fraction", "7.0", 7],
    ["a fraction", 7.5, "refused"],
    ["fraction text", "7.5", "refused"],
    ["true", true, "refused"],
    ["null", null, "refused"],
    ["a list", [], "refused"],
    ["text with an underscore", "1_0", "refused"],
    ["out of bounds", 99, "refused"],
  ];
  it.each(FORMS)("max_per_chat: %s", (_name, form, outcome) => {
    const run = (): number => assainirReglagesJobs({ max_per_chat: form }).max_per_chat;
    if (outcome === "refused") expect(run).toThrow(HttpError);
    else expect(run()).toBe(outcome);
  });
});

describe("listen host of a configuration", () => {
  it.each([
    ["security absent", {}, "0.0.0.0"],
    ["security null", { security: null }, "0.0.0.0"],
    ["listen lan, padded", { security: { listen: " LAN " } }, "0.0.0.0"],
    ["listen a number", { security: { listen: 0 } }, "127.0.0.1"],
  ])("%s", (_name, cfg, host) => {
    expect(hotePourConfig(cfg)).toBe(host);
  });
  it.each([
    ["an empty list for security", { security: [] }],
    ["an empty list for https", { security: { https: [] } }],
    ["text for security", { security: "x" }],
  ])("%s is an unreadable section", (_name, cfg) => {
    expect(() => hotePourConfig(cfg)).toThrow(TypeError);
  });
});

describe("first line of an entry", () => {
  it("ends at a line feed or a carriage return only", () => {
    expect(fmtEntry("ab12", "one\r\ntwo")).toBe("[ab12] (8c) one …");
    expect(fmtEntry("ab12", "a b\u000bc")).toBe("[ab12] (5c) a b\u000bc");
  });
});

describe("memory journal lines", () => {
  it("keeps a record whole when its text holds U+2028 or U+0085", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "elpis-journal-"));
    await writeFile(
      journalPath(dir),
      `${JSON.stringify({ op: "aaaa1111", store: "memory", before: [], after: ["a b\u0085c"] })}\n`,
      "utf8",
    );
    const written = await records(dir);
    expect(written.map((r) => r.after)).toEqual([["a b\u0085c"]]);
  });
});
