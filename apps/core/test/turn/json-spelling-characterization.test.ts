// SPDX-License-Identifier: MIT
/** apps/core/test/turn/json-spelling-characterization.test.ts — JSON the turn writes (run pointer file, merged metrics) and reads (journal lines): spelling, floats, non-finite numbers, long integers, invalid lines. */
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { viderEtatPourTests } from "../../src/turn/etat";
import { readLines, reglerJournalPourTests, RunJournal } from "../../src/turn/journal-run";
import { mergeContinueMetrics } from "../../src/turn/persistance";

let dossier = "";

beforeEach(() => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-turn-json-"));
  chmodSync(dossier, 0o700);
  reglerJournalPourTests({
    dossier: join(dossier, "runs"),
    flushIntervalS: 1e9,
    balayage: false,
    maintenant: () => 1700000000,
  });
});

afterEach(() => {
  reglerJournalPourTests(null);
  viderEtatPourTests();
  rmSync(dossier, { recursive: true, force: true });
});

describe("run pointer file (current.json)", () => {
  it("non-ASCII meta, a whole start instant, a float", async () => {
    const j = new RunJournal(1, "c", "r1", { label: "é", ratio: 0.5 });
    expect(await j.open({})).toBe(true);
    await j.close("done");
    expect(readFileSync(join(j.dir, "current.json"), "utf8")).toBe(
      '{"run_id": "r1", "chat_id": "c", "user_id": 1, "started_at": 1700000000.0, "label": "é", "ratio": 0.5}',
    );
  });
});

describe("journal lines read back", () => {
  it("a float written 1.0, a long integer, a bare NaN, a line that is not JSON", () => {
    const p = join(dossier, "j.jsonl");
    writeFileSync(
      p,
      '{"s": 1, "e": {"type": "a", "f": 1.0, "n": 12345678901234567890}}\n' +
        '{"s": 2, "e": {"type": "b", "z": NaN}}\n' +
        "{\n" +
        '{"s": 3, "e": {"type": "c", "t": "é"}}\n',
    );
    const [lignes, fin] = readLines(p, 0);
    const vues = lignes.map((l) =>
      JSON.stringify(l, (_k, v: unknown) => (typeof v === "bigint" ? `${v}n` : v)),
    );
    expect(vues).toStrictEqual([
      '{"s":1,"e":{"type":"a","f":1.0,"n":"12345678901234567890n"}}',
      '{"s":2,"e":{"type":"b","z":null}}',
      '{"s":3,"e":{"type":"c","t":"é"}}',
    ]);
    expect(String((lignes[1]?.e as Record<string, unknown>)["z"])).toBe("nan");
    expect(fin).toBe(Buffer.byteLength(readFileSync(p, "utf8")));
  });
});

describe("metrics of a continued message", () => {
  it("durations with a fraction add up to a whole number", () => {
    const merged = mergeContinueMetrics(
      { duration: 2.5, output_tokens: 3 },
      { duration: 1.5, output_tokens: 4 },
    );
    expect(JSON.stringify(merged)).toBe('{"duration":4.0,"output_tokens":7,"segments":2}');
  });
});
