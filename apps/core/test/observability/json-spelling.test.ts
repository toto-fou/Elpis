// SPDX-License-Identifier: MIT
/** apps/core/test/observability/json-spelling.test.ts — bytes the metrics code stores (event tags, daily reports), its CSV and Prometheus spelling of numbers, and stored reports read back. */
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { logMetric } from "../../src/observability/metriques-evenements";
import { textePrometheus } from "../../src/observability/prometheus";
import { getDailyReport, storeDailyReport } from "../../src/observability/rapports";
import { exporterCsv } from "../../src/observability/routes";
import { tokenBreakdown } from "../../src/observability/usage-registre";

let t: BaseDeTest;

beforeAll(async () => {
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
});

afterAll(async () => {
  await t.fermer();
});

const tagsOf = async (type: string): Promise<unknown[]> =>
  (await t.base.valeurs("SELECT tags_json FROM metric_events WHERE event_type=? ORDER BY id", [type])).map(
    (r) => r[0],
  );

describe("metric event tags column", () => {
  it("Python separators, non-ASCII escaped, a float wrapper as a float and NaN as a bare literal", async () => {
    await logMetric(t.base, "spelling", 1, { user: "élise", n: 2, v: 0.5 });
    await logMetric(t.base, "spelling", 1, { x: Number.NaN });
    await logMetric(t.base, "spelling", 1, null);
    expect(await tagsOf("spelling")).toEqual([
      '{"user": "\\u00e9lise", "n": 2, "v": 0.5}',
      '{"x": NaN}',
      "{}",
    ]);
  });

  it("assistant messages counted by Prometheus only for the Python spelling of the role tag", async () => {
    await t.base.run(
      "INSERT INTO metric_events(event_type, value, tags_json, created_at) VALUES ('message_sent', 1, ?, 1)",
      ['{"role": "assistant", "user": "a"}'],
    );
    await t.base.run(
      "INSERT INTO metric_events(event_type, value, tags_json, created_at) VALUES ('message_sent', 1, ?, 1)",
      ['{"role":"assistant","user":"a"}'],
    );
    await t.base.run(
      "INSERT INTO metric_events(event_type, value, tags_json, created_at) VALUES ('message_sent', 1, ?, 1)",
      ['{"role": "user", "user": "a"}'],
    );
    const text = await textePrometheus({
      base: t.base,
      systeme: {
        virtualMemory: () => ({
          total: 2,
          available: 1,
          percent: 50,
          used: 1,
          free: 1,
          active: 0,
          inactive: 0,
          buffers: 0,
          cached: 0,
          shared: 0,
          slab: 0,
        }),
        diskUsage: () => ({ total: 2, used: 1, free: 1, percent: 50 }),
      },
      cpuPourcent: () => 12,
      echantillons: [
        ["rss_mb", () => 3],
        ["ratio", () => 0.00001],
        ["broken", () => Number.NaN],
      ],
      pid: 7,
      santeLlm: async () => ({}),
    });
    expect(text).toContain("\nelpis_messages_total 1\n");
    expect(text).toContain("\nelpis_cpu_percent 12.0\n");
    expect(text).toContain('\nelpis_proc{metric="rss_mb",pid="7"} 3.0\n');
    expect(text).toContain('\nelpis_proc{metric="ratio",pid="7"} 1e-05\n');
    expect(text).toContain('\nelpis_proc{metric="broken",pid="7"} N.aN\n');
  });

  it("CSV export: a REAL value written as a Python float, the tags column as stored", async () => {
    await t.base.run(
      "INSERT INTO metric_events(event_type, value, tags_json, created_at) VALUES ('csv_spelling', 5, ?, ?)",
      ['{"user": "\\u00e9"}', Date.now() / 1000],
    );
    const csv = await exporterCsv(t.base, "metric_events", 1);
    const line = csv.split("\r\n").find((l) => l.startsWith("csv_spelling,"));
    expect(line).toMatch(/^csv_spelling,5\.0,"\{""user"": ""\\u00e9""\}",,\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/u);
  });
});

describe("daily reports column", () => {
  it("stored with Python separators and non-ASCII as is; read back with floats as wrappers", async () => {
    await storeDailyReport(t.base, "2026-11-01", { title: "é", n: 2, generated_at: 1.5, w: [0.5] });
    const [row] = await t.base.valeurs(
      "SELECT payload_json FROM daily_usage_reports WHERE date='2026-11-01'",
    );
    expect(row?.[0]).toBe('{"title": "é", "n": 2, "generated_at": 1.5, "w": [0.5]}');
    await t.base.run(
      "INSERT INTO daily_usage_reports(date, payload_json, created_at) VALUES ('2026-11-02', ?, 1)",
      ['{"a": 3.0, "b": NaN, "c": 12345678901234567890}'],
    );
    const old = (await getDailyReport(t.base, "2026-11-02")) as Record<string, unknown>;
    expect([String(old["a"]), String(old["b"]), old["c"]]).toEqual(["3.0", "nan", 12345678901234567890n]);
    await t.base.run(
      "INSERT INTO daily_usage_reports(date, payload_json, created_at) VALUES ('2026-11-03', '{ broken', 1)",
    );
    expect(await getDailyReport(t.base, "2026-11-03")).toBeNull();
  });
});

describe("usage figures", () => {
  it("cache share given as a float wrapper", () => {
    expect(JSON.stringify(tokenBreakdown(10, 0, { cacheReadTokens: 5 }).cache_pct)).toBe("50.0");
  });
});
