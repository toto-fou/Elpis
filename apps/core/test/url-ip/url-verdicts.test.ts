// SPDX-License-Identifier: MIT
/** apps/core/test/url-ip/url-verdicts.test.ts — verdict or text of every URL and address caller over a seeded corpus (6,187 URLs, 5,254 hosts: userinfo and `@` forms, backslashes, tabs and newlines, percent-encoded and Unicode hosts, trailing dots, numeric IPv4, IPv6 brackets and zones, ports out of range, empty hosts, scheme-relative URLs). */
import { readFileSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { reglagesGardeGit } from "../../src/git/garde";
import { hostColumns, MACHINE, outcome, URL_COLUMNS } from "./columns";

interface Golden {
  urls: string[];
  hosts: string[];
  columns: Record<string, { index: number[]; values: string[] }>;
}

const GOLDEN = JSON.parse(
  readFileSync(new URL("./url-verdicts.golden.json", import.meta.url), "utf-8"),
) as Golden;

/** Inputs whose outcome is not the recorded one, as `input: recorded -> computed` (first 20). */
async function differences(
  name: string,
  inputs: readonly string[],
  f: (s: string) => unknown,
): Promise<string[]> {
  const column = GOLDEN.columns[name];
  if (column === undefined) return [`${name}: no recorded column`];
  const out: string[] = [];
  for (const [i, input] of inputs.entries()) {
    const recorded = column.values[column.index[i] ?? -1];
    const computed = await outcome(input, f);
    if (computed !== recorded && out.length < 20)
      out.push(`${JSON.stringify(input)}: ${JSON.stringify(recorded)} -> ${JSON.stringify(computed)}`);
  }
  return out;
}

const machineOfGit = reglagesGardeGit.machine;
beforeAll(() => {
  reglagesGardeGit.machine = () => Promise.resolve(MACHINE);
});
afterAll(() => {
  reglagesGardeGit.machine = machineOfGit;
});

describe("URL callers over the corpus", () => {
  it("the corpus and the recorded columns match", () => {
    expect(GOLDEN.urls.length).toBeGreaterThanOrEqual(6000);
    expect(GOLDEN.hosts.length).toBeGreaterThanOrEqual(5000);
    expect(Object.keys(GOLDEN.columns).sort()).toEqual(
      [...Object.keys(URL_COLUMNS), ...Object.keys(hostColumns())].sort(),
    );
    for (const name of Object.keys(URL_COLUMNS))
      expect(GOLDEN.columns[name]?.index.length, name).toBe(GOLDEN.urls.length);
    for (const name of Object.keys(hostColumns()))
      expect(GOLDEN.columns[name]?.index.length, name).toBe(GOLDEN.hosts.length);
  });

  for (const [name, f] of Object.entries(URL_COLUMNS))
    it(name, async () => {
      expect(await differences(name, GOLDEN.urls, f)).toEqual([]);
    });
});

describe("address callers over the corpus", () => {
  for (const name of Object.keys(hostColumns()))
    it(name, async () => {
      const f = hostColumns()[name];
      expect(f).toBeDefined();
      if (f !== undefined) expect(await differences(name, GOLDEN.hosts, f)).toEqual([]);
    });
});
