// SPDX-License-Identifier: MIT
/** apps/core/test/events/silent-failures.test.ts — the shared log writer reports what it cannot do instead of failing silently. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { brancherJournal } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ecrivainJournalCommun, tournerSiPlein } from "../../src/events/journal-commun";

const logs: string[] = [];
let racine = "";

beforeEach(() => {
  logs.length = 0;
  racine = mkdtempSync(path.join(tmpdir(), "silent-events-"));
  brancherJournal(() => ({
    debug: () => undefined,
    info: () => undefined,
    warn: (...a) => logs.push(a.join(" ")),
    error: (...a) => logs.push(a.join(" ")),
  }));
});
afterEach(() => {
  brancherJournal(null);
  rmSync(racine, { recursive: true, force: true });
});

describe("shared log writer", () => {
  it("a log folder that cannot be created is reported once, never thrown", () => {
    const fichier = path.join(racine, "plain");
    writeFileSync(fichier, "x");
    const ecrire = ecrivainJournalCommun(path.join(fichier, "sub", "app.log.jsonl"), "main");
    const ligne = { level: "INFO", category: "app", message: "m", logger: "t" };
    expect(() => ecrire(ligne)).not.toThrow();
    expect(() => ecrire(ligne)).not.toThrow();
    expect(logs.filter((l) => l.includes("[events] open log file"))).toHaveLength(1);
  });

  it("a rotation that fails is reported and the log keeps its name", () => {
    const chemin = path.join(racine, "app.log.jsonl");
    writeFileSync(chemin, "0123456789");
    writeFileSync(`${chemin}.2`, "older");
    mkdirSync(`${chemin}.3`);
    writeFileSync(path.join(`${chemin}.3`, "keep"), "x");
    expect(tournerSiPlein(chemin, 5)).toBe(false);
    const sortie = logs.join("\n");
    expect(sortie).toContain("[events] remove oldest log rotation");
    expect(sortie).toContain("[events] rotate log file");
    expect(readFileSync(chemin, "utf8")).toBe("0123456789");
  });

  it("a missing log file is expected: no rotation, no warning", () => {
    expect(tournerSiPlein(path.join(racine, "absent.jsonl"), 5)).toBe(false);
    expect(logs).toEqual([]);
  });
});
