// SPDX-License-Identifier: MIT
/** apps/core/test/observability/json-spelling.test.ts — bytes the metrics code stores (event tags), and its CSV and Prometheus spelling of numbers. */
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { logMetric } from "../../src/observability/metriques-evenements";
import { textePrometheus } from "../../src/observability/prometheus";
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
  it("compact JSON, non-ASCII as is, NaN written as null", async () => {
    await logMetric(t.base, "spelling", 1, { user: "élise", n: 2, v: 0.5 });
    await logMetric(t.base, "spelling", 1, { x: Number.NaN });
    await logMetric(t.base, "spelling", 1, null);
    expect(await tagsOf("spelling")).toEqual(['{"user":"élise","n":2,"v":0.5}', '{"x":null}', "{}"]);
  });

  it("assistant messages counted by Prometheus for both spellings of the role tag; numbers as JS writes them", async () => {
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
    expect(text).toContain("\nelpis_messages_total 2\n");
    expect(text).toContain("\nelpis_cpu_percent 12\n");
    expect(text).toContain('\nelpis_proc{metric="rss_mb",pid="7"} 3\n');
    expect(text).toContain('\nelpis_proc{metric="ratio",pid="7"} 0.00001\n');
    expect(text).toContain('\nelpis_proc{metric="broken",pid="7"} NaN\n');
  });

  it("CSV export: a REAL value written as its JS text, the tags column as stored", async () => {
    await t.base.run(
      "INSERT INTO metric_events(event_type, value, tags_json, created_at) VALUES ('csv_spelling', 5, ?, ?)",
      ['{"user": "\\u00e9"}', Date.now() / 1000],
    );
    const csv = await exporterCsv(t.base, "metric_events", 1);
    const line = csv.split("\r\n").find((l) => l.startsWith("csv_spelling,"));
    expect(line).toMatch(/^csv_spelling,5,"\{""user"": ""\\u00e9""\}",,\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/u);
  });
});

describe("usage figures", () => {
  it("cache share given as a plain number", () => {
    expect(JSON.stringify(tokenBreakdown(10, 0, { cacheReadTokens: 5 }).cache_pct)).toBe("50");
  });
});
