// SPDX-License-Identifier: MIT
/** apps/core/test/llm/connector-row-schema.test.ts — the readers of `llm_connectors` rows: the forms of each column and what an unreadable one gives, the key link that fails closed, a proof over arbitrary rows. */
import { describe, expect, it } from "vitest";

import { readConnectorLink, readConnectorRow, readLimits } from "../../src/llm/connector-row-schema";

/** A row as the writers leave it, with the joined vault columns the views do not read. */
const ROW: Record<string, unknown> = {
  id: 3,
  owner_user_id: 7,
  scope: "user",
  provider_type: "openai",
  wire: "openai",
  label: "L",
  base_url: "https://x/v1",
  default_model: "m",
  models_json: "a\nb",
  enabled: 1,
  key_scheme: "plain",
  created_at: 1_700_000_000.5,
  updated_at: 1_700_000_001.5,
  last_used: null,
  context_window: null,
  max_models: 2,
  max_concurrency: 0,
  api_key_enc: "",
  secret_id: 9,
  cle_id: 9,
};

const PUBLIC = [
  "id",
  "owner_user_id",
  "scope",
  "provider_type",
  "wire",
  "label",
  "base_url",
  "default_model",
  "models_json",
  "enabled",
  "key_scheme",
  "created_at",
  "updated_at",
  "last_used",
];

/** What one column of `ROW` reads as when it holds `value`. */
function read(column: string, value: unknown): unknown {
  const row = readConnectorRow({ ...ROW, [column]: value });
  return row === null ? undefined : (row as Record<string, unknown>)[column];
}

describe("rows of llm_connectors", () => {
  it("a row the writers left reads as stored: the public columns in the order of the views, then the limits", () => {
    const row = readConnectorRow(ROW);
    expect(row).toEqual({
      id: 3,
      owner_user_id: 7,
      scope: "user",
      provider_type: "openai",
      wire: "openai",
      label: "L",
      base_url: "https://x/v1",
      default_model: "m",
      models_json: "a\nb",
      enabled: true,
      key_scheme: "plain",
      created_at: 1_700_000_000.5,
      updated_at: 1_700_000_001.5,
      last_used: null,
      context_window: null,
      max_models: 2,
      max_concurrency: null,
    });
    expect(Object.keys(row ?? {})).toEqual([...PUBLIC, "context_window", "max_models", "max_concurrency"]);
  });

  it("each column: the forms it reads, null is unset, another form gives the unset value", () => {
    const enabled = [1, 0, 2.5, true, false, 5n, 0n, null, "1", Number.NaN];
    expect(enabled.map((v) => read("enabled", v))).toEqual([
      true,
      false,
      true,
      true,
      false,
      true,
      false,
      false,
      false,
      false,
    ]);
    const owner = [7, "7", 7n, null, "x", -1, 2.5];
    expect(owner.map((v) => read("owner_user_id", v))).toEqual([7, 7, 7, null, null, null, null]);
    const label = ["L", "", null, 5, ["L"]];
    expect(label.map((v) => read("label", v))).toEqual(["L", "", "", "", ""]);
    const instant = [1.5, 0, null, "1.5", Number.NaN, Number.POSITIVE_INFINITY];
    expect(instant.map((v) => read("created_at", v))).toEqual([1.5, 0, null, null, null, null]);
    const limit = [5, "5", 5n, 0, null, undefined, -1, 2.5, "abc", " 5"];
    expect(limit.map((v) => readLimits(v === undefined ? {} : { max_models: v }).max_models)).toEqual([
      5,
      5,
      5,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it("a row without a public column throws as before, a row without the limit columns (before migration 0019) has none, an id that does not read leaves the row out", () => {
    const withoutLabel = Object.fromEntries(Object.entries(ROW).filter(([k]) => k !== "label"));
    expect(() => readConnectorRow(withoutLabel)).toThrow("connector row has no column label");
    const limits = ["context_window", "max_models", "max_concurrency"];
    const beforeMigration = Object.fromEntries(Object.entries(ROW).filter(([k]) => !limits.includes(k)));
    expect(readConnectorRow(beforeMigration)).toMatchObject({
      context_window: null,
      max_models: null,
      max_concurrency: null,
    });
    expect(read("id", "3")).toBe(3);
    expect(readConnectorRow({ ...ROW, id: "x" })).toBeNull();
    expect(readConnectorRow({ ...ROW, id: null })).toBeNull();
  });

  it("the key link fails closed: an id, scope, owner or secret that does not read gives no link", () => {
    const link = { id: 3, scope: "user", owner_user_id: 7, provider_type: "openai", secret_id: 9 };
    expect(readConnectorLink(link)).toEqual(link);
    expect(readConnectorLink({ ...link, owner_user_id: null, secret_id: null, scope: "shared" })).toEqual({
      ...link,
      owner_user_id: null,
      secret_id: null,
      scope: "shared",
    });
    expect(readConnectorLink({ ...link, provider_type: 5 })).toEqual({ ...link, provider_type: null });
    for (const broken of [{ id: "x" }, { scope: 5 }, { owner_user_id: "x" }, { secret_id: 2.5 }])
      expect(readConnectorLink({ ...link, ...broken }), JSON.stringify(broken)).toBeNull();
  });

  it("proof: 10,000 arbitrary rows never throw, are never mutated and read as the declared types", () => {
    let seed = 11;
    const next = (): number => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
    const values: (() => unknown)[] = [
      () => null,
      () => true,
      () => false,
      () => 0,
      () => 1,
      () => Math.floor(next() * 1e6) - 5e5,
      () => next(),
      () => Number.NaN,
      () => Number.POSITIVE_INFINITY,
      () => 12345678901234567890n,
      () => 7n,
      () => "",
      () => "x",
      () => "7",
      () => [],
      () => ({ a: 1 }),
    ];
    const pick = (): unknown => values[Math.floor(next() * values.length)]!();
    const text = (v: unknown): string =>
      JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? `${x}n` : Number.isNaN(x) ? "NaN" : x));
    const limits = ["context_window", "max_models", "max_concurrency"];
    for (let i = 0; i < 10_000; i++) {
      const row: Record<string, unknown> = {};
      for (const k of PUBLIC) row[k] = pick();
      for (const k of limits) if (next() < 0.7) row[k] = pick();
      const before = text(row);
      const r = readConnectorRow(row);
      expect(text(row)).toBe(before);
      if (r === null) continue;
      expect(Number.isSafeInteger(r.id) && r.id >= 0).toBe(true);
      expect(r.owner_user_id === null || Number.isSafeInteger(r.owner_user_id)).toBe(true);
      for (const k of [
        "scope",
        "provider_type",
        "wire",
        "label",
        "base_url",
        "default_model",
        "models_json",
      ] as const)
        expect(typeof r[k]).toBe("string");
      expect(typeof r.enabled).toBe("boolean");
      for (const k of ["created_at", "updated_at", "last_used"] as const)
        expect(r[k] === null || Number.isFinite(r[k])).toBe(true);
      for (const k of ["context_window", "max_models", "max_concurrency"] as const)
        expect(r[k] === null || (Number.isSafeInteger(r[k]) && (r[k] ?? 0) > 0)).toBe(true);
    }
  });
});
