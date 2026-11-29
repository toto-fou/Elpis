// SPDX-License-Identifier: MIT
/** apps/core/test/admin/skipped-log-lines.test.ts — a log line that is not JSON is skipped with a trace that never repeats the line. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brancherJournal } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { lireEvenementsRecents } from "../../src/admin/journaux";
import { lignesAudit } from "../../src/memory/routes";

let dir: string;
let warnings: string[];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "elpis-skipped-lines-"));
  warnings = [];
  brancherJournal(() => ({
    debug: () => undefined,
    info: () => undefined,
    warn: (...a: unknown[]) => void warnings.push(a.join(" ")),
    error: () => undefined,
  }));
});
afterEach(() => {
  brancherJournal(null);
  rmSync(dir, { recursive: true, force: true });
});

describe("skipped log lines are traced", () => {
  it("memory audit file", async () => {
    const path = join(dir, ".audit.jsonl");
    writeFileSync(path, '{"op":"a"}\nsecret-token garbage\n{"op":"b"}\n');
    expect(await lignesAudit(path, 10)).toEqual([{ op: "a" }, { op: "b" }]);
    expect(warnings.join("\n")).toContain("[memory] audit line skipped");
    expect(warnings.join("\n")).not.toContain("secret-token");
  });

  it("admin log file", async () => {
    const path = join(dir, "main.log");
    writeFileSync(path, '{"service":"x"}\nsecret-token garbage\n');
    const filters = { limit: 10, services: null, levels: null, categories: null, sinceTs: null };
    expect(await lireEvenementsRecents(path, filters)).toEqual([{ service: "x" }]);
    expect(warnings.join("\n")).toContain("[admin] log line skipped");
    expect(warnings.join("\n")).not.toContain("secret-token");
  });
});
