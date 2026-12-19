// SPDX-License-Identifier: MIT
/** apps/core/test/events/journal-commun.test.ts — écriture du journal JSONL commun : forme de `write_event`, message borné, dossier recréé, rotation, relecture par le suivi staff. */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  cheminJournalCommun,
  ecrivainJournalCommun,
  LOG_MAX_BYTES,
  tournerSiPlein,
} from "../../src/events/journal-commun";
import { FileTail, logRecordToEvent } from "../../src/events/journal-staff";

const dossiers: string[] = [];

function racineTemporaire(): string {
  const dossier = mkdtempSync(path.join(tmpdir(), "elpis-journal-commun-"));
  dossiers.push(dossier);
  return dossier;
}

afterEach(() => {
  for (const d of dossiers.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("journal commun (write_event)", () => {
  it("one line per event, byte for byte the Python line apart from `ts` and `pid` for a message within the bound; a longer message is cut at 2000 UTF-16 units; directory created on the fly", async () => {
    const chemin = cheminJournalCommun({ ELPIS_APP_LOG_DIR: path.join(racineTemporaire(), "logs") });
    const suivi = new FileTail(chemin);
    await suivi.skipToEnd();
    const ecrire = ecrivainJournalCommun(chemin, "main");
    ecrire({ level: "INFO", category: "app", message: 'é中😀 "q" \\ \n', logger: "system_events" });
    ecrire({ level: "WARNING", category: "llm", message: "😀".repeat(2001), logger: "system_events" });
    const lignes = readFileSync(chemin, "utf8").split("\n");
    expect(lignes.map((l) => l.replace(/^\{"ts": [\d.]+, /u, "{").replace(/, "pid": \d+\}$/u, "}"))).toEqual([
      '{"service": "main", "level": "INFO", "category": "app", "message": "é中😀 \\"q\\" \\\\ \\n", "logger": "system_events"}',
      `{"service": "main", "level": "WARNING", "category": "llm", "message": "${"😀".repeat(1000)}", "logger": "system_events"}`,
      "",
    ]);
    expect(lignes[0]).toMatch(new RegExp(`, "pid": ${process.pid}\\}$`, "u"));
    expect((await suivi.readNew()).map((rec) => logRecordToEvent(rec))).toEqual([
      expect.objectContaining({ type: "log", message: '[main/app] é中😀 "q" \\ \n', level: "INFO" }),
      expect.objectContaining({ type: "log", message: `[main/llm] ${"😀".repeat(1000)}`, level: "WARNING" }),
    ]);
  });

  // Changed (F4.3): a lone surrogate is escaped (`\ud800`), the line stays valid UTF-8 and JSON; it was replaced by « ? ».
  it("a whole-second timestamp is written as an integer, a lone surrogate escaped, with the separators the rsyslog filter matches", () => {
    const chemin = cheminJournalCommun({ ELPIS_APP_LOG_DIR: path.join(racineTemporaire(), "logs") });
    const horloge = vi.spyOn(Date, "now").mockReturnValue(1_759_843_045_000);
    try {
      ecrivainJournalCommun(
        chemin,
        "main",
      )({
        level: "INFO",
        category: "app",
        message: "a\ud800b 😀",
        logger: "system_events",
      });
    } finally {
      horloge.mockRestore();
    }
    expect(readFileSync(chemin, "utf8")).toBe(
      `{"ts": 1759843045, "service": "main", "level": "INFO", "category": "app", "message": "a\\ud800b 😀", "logger": "system_events", "pid": ${process.pid}}\n`,
    );
  });

  it("rotation : `.1` à `.3` gardés, le plus ancien supprimé ; contrôlée toutes les 256 lignes ; jamais d'exception", () => {
    const racine = racineTemporaire();
    const chemin = cheminJournalCommun({ ELPIS_APP_LOG_DIR: path.join(racine, "logs") });
    expect(LOG_MAX_BYTES).toBe(8 * 1024 * 1024);
    const ecrire = ecrivainJournalCommun(chemin, "admin", 1_000);
    for (let i = 0; i < 255; i++) ecrire({ level: "INFO", category: "app", message: `n${i}`, logger: "l" });
    expect(existsSync(`${chemin}.1`)).toBe(false);
    ecrire({ level: "INFO", category: "app", message: "n255", logger: "l" });
    expect(existsSync(chemin)).toBe(false);
    expect(readFileSync(`${chemin}.1`, "utf8").split("\n")).toHaveLength(257);
    ecrire({ level: "INFO", category: "app", message: "après", logger: "l" });
    expect(readFileSync(chemin, "utf8")).toContain('"message": "après"');

    const fichiers: [string, string][] = [
      ["", "courant-assez-long"],
      [".1", "un"],
      [".2", "deux"],
      [".3", "trois"],
    ];
    for (const [suffixe, contenu] of fichiers) writeFileSync(`${chemin}${suffixe}`, contenu);
    tournerSiPlein(chemin, 1_000);
    expect(readFileSync(chemin, "utf8")).toBe("courant-assez-long");
    tournerSiPlein(chemin, 10);
    expect([".1", ".2", ".3"].map((s) => readFileSync(`${chemin}${s}`, "utf8"))).toEqual([
      "courant-assez-long",
      "un",
      "deux",
    ]);
    expect(existsSync(chemin)).toBe(false);
    expect(() => tournerSiPlein(chemin, 10)).not.toThrow();

    writeFileSync(path.join(racine, "fichier"), "");
    const impossible = ecrivainJournalCommun(path.join(racine, "fichier", "app.log.jsonl"), "main");
    expect(() => impossible({ level: "INFO", category: "app", message: "x", logger: "l" })).not.toThrow();
  });
});
