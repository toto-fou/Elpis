// SPDX-License-Identifier: MIT
/** apps/core/test/charts/json-spelling.test.ts — chart cache files read back for chat messages, and the envelope of a chart that is not found. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { chartConfigFromCache } from "../../src/charts/incrustation";
import { chartResource } from "../../src/charts/moteur/cache";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe("chart cache file read back", () => {
  it("floats written with a point as wrappers, long integers exact, non-ASCII as is", () => {
    const cfg = chartConfigFromCache(
      bytes('{"title": "é", "max": 5.0, "id": 12345678901234567890}'),
    ) as Record<string, unknown>;
    expect([cfg["title"], String(cfg["max"]), cfg["id"]]).toEqual(["é", "5.0", 12345678901234567890n]);
  });

  it("text that is not JSON or not UTF-8 throws", () => {
    expect(() => chartConfigFromCache(bytes("{ broken"))).toThrow(SyntaxError);
    expect(() => chartConfigFromCache(new Uint8Array([0x7b, 0xff, 0x7d]))).toThrow(
      "'utf-8' codec can't decode",
    );
  });
});

describe("chart resource", () => {
  let base: string;
  beforeAll(() => {
    base = mkdtempSync(join(tmpdir(), "elpis-chart-json-"));
    vi.stubEnv("CHART_CACHE_DIR", base);
  });
  afterAll(() => {
    vi.unstubAllEnvs();
    rmSync(base, { recursive: true, force: true });
  });

  it("a chart that is not cached gives the not-found envelope with Python separators", () => {
    expect(chartResource("nobody-here", "0123456789ab")).toBe(
      '{"ok": false, "error": "chart_not_found", "chart_id": "0123456789ab"}',
    );
  });
});
