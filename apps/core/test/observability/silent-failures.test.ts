// SPDX-License-Identifier: MIT
/** apps/core/test/observability/silent-failures.test.ts — tolerated failures are traced; expected absences stay quiet. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { brancherJournal } from "@elpis/common";
import type { Executeur } from "@elpis/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { uidPourNomMetrique, viderCacheNomsMetriques } from "../../src/observability/metriques-evenements";
import { textePrometheus } from "../../src/observability/prometheus";
import { isFsAbsent } from "../../src/observability/expected-errors";
import { dbSizeBytes } from "../../src/observability/providers/base";
import { fmtTokens } from "../../src/observability/providers/usage";
import { dateToRefId, getDailyReport } from "../../src/observability/rapports";

const logs: { level: string; text: string }[] = [];
let dossier = "";

beforeAll(() => {
  dossier = mkdtempSync(path.join(tmpdir(), "silent-obs-"));
});
afterAll(() => rmSync(dossier, { recursive: true, force: true }));
beforeEach(() => {
  logs.length = 0;
  brancherJournal(() => ({
    debug: (...a) => logs.push({ level: "debug", text: a.join(" ") }),
    info: (...a) => logs.push({ level: "info", text: a.join(" ") }),
    warn: (...a) => logs.push({ level: "warn", text: a.join(" ") }),
    error: (...a) => logs.push({ level: "error", text: a.join(" ") }),
  }));
});
afterEach(() => brancherJournal(null));

const warns = (): string[] => logs.filter((l) => l.level === "warn").map((l) => l.text);

describe("observability tolerated failures", () => {
  it("a missing database file is expected (no warning), an unreadable path is traced", () => {
    expect(dbSizeBytes(path.join(dossier, "absent.db"))).toBe(0);
    expect(warns()).toEqual([]);
    const fichier = path.join(dossier, "plain");
    writeFileSync(fichier, "x");
    expect(dbSizeBytes(path.join(fichier, "sub.db"))).toBe(0);
    expect(warns().join("\n")).toContain("[observability] db file size");
  });

  it("a malformed stored value yields the fallback without a warning", async () => {
    expect(dateToRefId("not-a-date")).toBeNull();
    expect(dateToRefId("2026-11-25")).toBe(20261125);
    const x = { get: async () => ({ payload_json: "{broken" }) } as unknown as Executeur;
    expect(await getDailyReport(x, "2026-11-25")).toBeNull();
    expect(warns()).toEqual([]);
  });

  it("a token figure that is not a number reads 0 and is traced once, without the value", () => {
    expect(fmtTokens("abc")).toBe("0");
    expect(warns().join("\n")).toContain("[observability] unreadable token figure");
    expect(warns().join("\n")).not.toContain("abc");
  });

  it("a failing sampler is skipped and traced, the other gauges are still written", async () => {
    const x = { valeurs: async () => [[0]] } as unknown as Executeur;
    const texte = await textePrometheus({
      base: x,
      systeme: {
        virtualMemory: () => ({ total: 1, available: 1, percent: 0, used: 0 }) as never,
        diskUsage: () => ({ total: 1, used: 0, free: 1, percent: 0 }) as never,
      },
      cpuPourcent: () => 0,
      echantillons: [
        [
          "boom",
          () => {
            throw new Error("sampler down");
          },
        ],
        ["ok", () => 7],
      ],
      pid: 1,
      santeLlm: async () => {
        throw new Error("llm down");
      },
    });
    expect(texte).not.toContain('metric="boom"');
    expect(texte).toContain('metric="ok"');
    const w = warns().join("\n");
    expect(w).toContain("[observability] prometheus sample boom");
    expect(w).not.toContain("prometheus llm");
  });

  it("a user lookup failure is traced and not cached", async () => {
    viderCacheNomsMetriques();
    let appels = 0;
    const casse = {
      get: async () => {
        appels++;
        throw new Error("db down");
      },
    } as unknown as Executeur;
    expect(await uidPourNomMetrique(casse, "alice")).toBeNull();
    expect(await uidPourNomMetrique(casse, "alice")).toBeNull();
    expect(appels).toBe(2);
    expect(warns().join("\n")).toContain("[observability] metric event user lookup");
  });

  it("a permission error is not an absence", () => {
    const err = (code: string): Error => Object.assign(new Error(code), { code });
    expect([
      isFsAbsent(err("ENOENT")),
      isFsAbsent(err("ENOTDIR")),
      isFsAbsent(err("EACCES")),
      isFsAbsent(err("EPERM")),
    ]).toEqual([true, true, false, false]);
  });
});
