// SPDX-License-Identifier: MIT
/** packages/mcp/test/origin-substitution-linear-time.test.ts — `Origin` normalisation and `${kind:arg}` substitution: outcomes on a corpus of forms, and linear time on long inputs. */
import "./environnement";

import { mkdtempSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { surchargerConfig } from "@elpis/config";

import { allowedOrigins, originAllowed, substitute } from "../src";
import { DOSSIER_TEST } from "./environnement";

const SLASHES = "/".repeat(50_000);
const ROOT = mkdtempSync(path.join(DOSSIER_TEST, "substitute-"));
writeFileSync(path.join(ROOT, "first.txt"), "  first line \nsecond\n");
afterAll(surchargerConfig({ PROJECT_ROOT: ROOT, DATA_DIR: ROOT }));

afterEach(() => {
  delete process.env["LOCAL_MCP_ALLOWED_ORIGINS"];
  delete process.env["LINEAR_A"];
  delete process.env["LINEAR_EMPTY"];
});

describe("Origin normalisation", () => {
  it("allowed origins: trimmed, trailing slashes dropped, lower case, empty and null left out", () => {
    process.env["LOCAL_MCP_ALLOWED_ORIGINS"] =
      "HTTP://A.example//, https://b.example/ , http://c.example:*,null, ,/,///x//, http://d.example/ /";
    expect([...allowedOrigins()].sort()).toEqual([
      "///x",
      "http://a.example",
      "http://c.example:*",
      "http://d.example/ ",
      "https://b.example",
    ]);
  });

  it.each<[string | null, boolean]>([
    ["http://a.example", true],
    ["http://a.example/", true],
    ["http://a.example///", true],
    [" HTTP://A.EXAMPLE/ ", true],
    ["http://a.example/ /", false],
    ["http://a.example/x", false],
    ["http://c.example:8080/", true],
    ["http://c.example:80a", false],
    ["http://e.example", false],
    ["null", false],
    ["a.example", false],
    [null, true],
    ["http://a.example" + "/".repeat(2_000), true],
    ["http://a.example" + "/".repeat(3_000), false],
  ])("%j allowed: %s", (origin, expected) => {
    process.env["LOCAL_MCP_ALLOWED_ORIGINS"] = "http://a.example,http://c.example:*";
    expect(originAllowed(origin)).toBe(expected);
  });

  it("normalises a 50,000-slash allowed origin in at most 50 ms", () => {
    process.env["LOCAL_MCP_ALLOWED_ORIGINS"] = `http://a${SLASHES}x,http://b${SLASHES}`;
    const start = performance.now();
    const origins = allowedOrigins();
    expect(performance.now() - start).toBeLessThanOrEqual(50);
    expect(origins.has(`http://a${SLASHES}x`)).toBe(true);
    expect(origins.has("http://b")).toBe(true);
  });
});

describe("placeholder substitution", () => {
  const run = (value: string): [unknown, string[]] => {
    const warnings: string[] = [];
    return [substitute(value, warnings), warnings];
  };
  const missing = (name: string) => `variable d'environnement absente : ${name}`;

  it.each<[string, string, string[]]>([
    ["${env:LINEAR_A}", "alpha", []],
    ["x${env: LINEAR_A }y", "xalphay", []],
    ["${env:LINEAR_EMPTY}", "", []],
    ["${env:LINEAR_MISSING}", "", [missing("LINEAR_MISSING")]],
    ["${env}", "", [missing("")]],
    ["${env:}", "", [missing("")]],
    ["${root}", "<root>", []],
    ["${root:anything}", "<root>", []],
    ["${file:first.txt}", "first line", []],
    ["${file: first.txt }", "first line", []],
    ["${file:absent.txt}", "", ["fichier illisible : absent.txt"]],
    ["${unknown:x}", "${unknown:x}", []],
    ["${ENV:LINEAR_A}", "${ENV:LINEAR_A}", []],
    ["${envx}", "${envx}", []],
    ["${pythonx}", "${pythonx}", []],
    ["${python", "${python", []],
    ["${env:LINEAR_A", "${env:LINEAR_A", []],
    ["$ {env:LINEAR_A}", "$ {env:LINEAR_A}", []],
    ["${", "${", []],
    ["${}", "${}", []],
    ["${${env:LINEAR_A}}", "${alpha}", []],
    ["${env:LINEAR_A}${env:LINEAR_A}", "alphaalpha", []],
    ["${env:LINEAR_A}}", "alpha}", []],
    ["${env:a{b}", "", [missing("a{b")]],
    ["${env:LINE\nAR}", "", [missing("LINE\nAR")]],
    ["${env:${root}}", "}", [missing("${root")]],
    ["${root:${env:LINEAR_A}", "<root>", []],
    ["${env:LINEAR_A${root}", "", [missing("LINEAR_A${root")]],
    ["${env:LINEAR_A}\u00e9\u{1F600}${root}", "alpha\u00e9\u{1F600}<root>", []],
    ["${env:LINEAR_MISSING}-${env:LINEAR_GONE}", "-", [missing("LINEAR_MISSING"), missing("LINEAR_GONE")]],
  ])("%j gives %j", (value, expected, warnings) => {
    process.env["LINEAR_A"] = "alpha";
    process.env["LINEAR_EMPTY"] = "";
    expect(run(value)).toEqual([expected.replaceAll("<root>", ROOT), warnings]);
  });

  it("substitutes inside objects and arrays, other values untouched", () => {
    process.env["LINEAR_A"] = "alpha";
    expect(substitute({ a: ["${env:LINEAR_A}", 1, null], b: { c: "${root}" } })).toEqual({
      a: ["alpha", 1, null],
      b: { c: ROOT },
    });
  });

  it.each([
    "${env:" + "${env:|".repeat(7_143),
    "${{env:" + "${{env:|".repeat(6_250),
    "${file:" + "${root:".repeat(7_143),
  ])("leaves a 50,000-character unclosed text unchanged in at most 50 ms (%#)", (value) => {
    const start = performance.now();
    expect(run(value)).toEqual([value, []]);
    expect(performance.now() - start).toBeLessThanOrEqual(50);
  });

  it("scans a 500,000-character unclosed text in one pass, in at most 50 ms", () => {
    const value = "${env:" + "${env:|".repeat(71_430);
    const start = performance.now();
    expect(run(value)).toEqual([value, []]);
    expect(performance.now() - start).toBeLessThanOrEqual(50);
  });

  it("reads a 50,000-character argument closed at the end as one placeholder", () => {
    const value = "${env:" + "${env:".repeat(8_333) + "}";
    const [out, warnings] = run(value);
    expect(out).toBe("");
    expect(warnings).toEqual([missing(value.slice(6, -1))]);
  });
});
