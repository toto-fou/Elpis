// SPDX-License-Identifier: MIT
/** packages/commun/test/failure-paths.test.ts — fingerprint and type-table fallbacks keep their value and are traced. */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { empreinteSources } from "../src/empreinte";
import { brancherJournal } from "../src/journal";

let dir: string;
let lines: string[];

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "elpis-commun-failures-"));
  lines = [];
  const note =
    (level: string) =>
    (...args: unknown[]): void => {
      lines.push(`${level} ${args.map(String).join(" ")}`);
    };
  brancherJournal(() => ({
    debug: note("DEBUG"),
    info: note("INFO"),
    warn: note("WARNING"),
    error: note("ERROR"),
  }));
});

afterEach(() => {
  brancherJournal(null);
  rmSync(dir, { recursive: true, force: true });
});

const expected = (entries: readonly (readonly [string, string])[]): string => {
  const total = createHash("sha256");
  for (const [rel, content] of entries) total.update(`${rel}\0${content}\n`);
  return total.digest("hex");
};

describe("empreinteSources", () => {
  it("a present file keeps its hash, with no trace", () => {
    writeFileSync(path.join(dir, "a.ts"), "x");
    const sha = createHash("sha256").update("x").digest("hex");
    expect(empreinteSources(dir, ["a.ts"])).toBe(expected([["a.ts", sha]]));
    expect(lines).toEqual([]);
  });

  it("a missing file counts as absent (debug trace only)", () => {
    expect(empreinteSources(dir, ["missing.ts"])).toBe(expected([["missing.ts", "absent"]]));
    expect(lines.map((l) => l.split(" ")[0])).toEqual(["DEBUG"]);
  });

  it("an unreadable file counts as absent and is warned about", () => {
    mkdirSync(path.join(dir, "folder"));
    expect(empreinteSources(dir, ["folder"])).toBe(expected([["folder", "absent"]]));
    expect(lines.map((l) => l.split(" ")[0])).toEqual(["WARNING"]);
  });
});
