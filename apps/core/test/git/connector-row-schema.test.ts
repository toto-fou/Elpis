// SPDX-License-Identifier: MIT
/** apps/core/test/git/connector-row-schema.test.ts — the readers of a stored account row and of a legacy credentials entry: arbitrary input gives a typed value or the declared outcome, never mutates, and a trace never carries a value. */
import { brancherJournal, resetWarnThrottle } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseConnectorRow } from "../../src/git/connector-row-schema";
import { parseLegacyEntry, parseLegacyFile } from "../../src/git/legacy-credentials-schema";

const warn = vi.fn();
beforeEach(() => {
  resetWarnThrottle();
  brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));
});
afterEach(() => warn.mockClear());

function generator(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SECRET = "SECRET-VALUE-77c1";
const COLUMNS = [
  "id",
  "owner_user_id",
  "provider_type",
  "host",
  "path",
  "api_base",
  "label",
  "username",
  "token_enc",
  "token_scheme",
  "secret_id",
  "created_at",
  "updated_at",
  "last_used",
  "token",
  "url",
  "user",
  "__proto__",
  "constructor",
];

function scalar(rand: () => number): unknown {
  const pool: unknown[] = [
    null,
    undefined,
    true,
    false,
    0,
    1,
    -1,
    7,
    1.5,
    Number.NaN,
    Infinity,
    2 ** 53,
    10n,
    2n ** 70n,
    "",
    "x",
    SECRET,
    [],
    {},
    [SECRET],
    { a: SECRET },
  ];
  return pool[Math.floor(rand() * pool.length)];
}

/** A row whose columns hold mostly valid forms and sometimes an arbitrary one. */
function row(rand: () => number): Record<string, unknown> {
  const valid: Record<string, unknown> = {
    id: 1,
    owner_user_id: 2,
    provider_type: "gitea",
    host: "h.example",
    path: "",
    api_base: "",
    label: "",
    username: "u",
    token_enc: "",
    token_scheme: "vault",
    secret_id: 3,
    created_at: 1.5,
    updated_at: 2.5,
    last_used: null,
  };
  const out: Record<string, unknown> = {};
  for (const k of COLUMNS) {
    if (rand() < 0.1) continue;
    Object.defineProperty(out, k, {
      value: rand() < 0.6 && k in valid ? valid[k] : scalar(rand),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return out;
}

const snapshot = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    typeof x === "bigint"
      ? `${x}n`
      : x === undefined
        ? "<u>"
        : typeof x === "number" && !Number.isFinite(x)
          ? String(x)
          : x,
  );

describe("stored account row", () => {
  it("arbitrary rows: a typed account or null, input untouched, no value in a trace", () => {
    const rand = generator(11);
    let readable = 0;
    for (let i = 0; i < 10_000; i++) {
      const input = row(rand);
      const before = snapshot(input);
      const r = parseConnectorRow(input);
      expect(snapshot(input)).toBe(before);
      if (r === null) continue;
      readable++;
      expect(Number.isSafeInteger(r.id) && Number.isSafeInteger(r.owner_user_id)).toBe(true);
      expect(r.secret_id === null || Number.isSafeInteger(r.secret_id)).toBe(true);
      expect(r.path === null || typeof r.path === "string").toBe(true);
      for (const d of [r.created_at, r.updated_at, r.last_used])
        expect(d === null || Number.isFinite(d)).toBe(true);
    }
    expect(readable).toBeGreaterThan(10);
    for (const [m] of warn.mock.calls) expect(String(m)).not.toContain(SECRET);
  });

  it("the vault reference is read as stored: a number, a bigint that is safe, null; any other form skips the row", () => {
    const base = {
      id: 1,
      owner_user_id: 1,
      provider_type: "g",
      host: "h",
      path: null,
      api_base: "",
      label: "",
      username: "",
      token_enc: "",
      token_scheme: "vault",
      created_at: 1,
      updated_at: 1,
      last_used: null,
    };
    expect(parseConnectorRow({ ...base, secret_id: 5 })?.secret_id).toBe(5);
    expect(parseConnectorRow({ ...base, secret_id: 5n })?.secret_id).toBe(5);
    expect(parseConnectorRow({ ...base, secret_id: null })?.secret_id).toBeNull();
    for (const bad of ["abc", "5", 5.5, 2n ** 70n, true, undefined, {}])
      expect(parseConnectorRow({ ...base, secret_id: bad }), String(bad)).toBeNull();
    expect(warn).toHaveBeenCalled();
    expect(String(warn.mock.calls[0]?.[0])).toContain("git_connectors row skipped");
    expect(String(warn.mock.calls[0]?.[0])).toContain("secret_id");
  });

  it("a date that cannot be read reads as absent and the account stays", () => {
    const base = {
      id: 1,
      owner_user_id: 1,
      provider_type: "g",
      host: "h",
      path: "",
      api_base: "",
      label: "",
      username: "",
      token_enc: "",
      token_scheme: "vault",
      secret_id: null,
    };
    expect(
      parseConnectorRow({ ...base, created_at: "x", updated_at: 3n, last_used: Number.NaN }),
    ).toMatchObject({ created_at: null, updated_at: 3, last_used: null });
  });
});

describe("legacy credentials entry", () => {
  it("arbitrary entries: trimmed text, a skip for a non-object, or the refusal", () => {
    const rand = generator(12);
    for (let i = 0; i < 10_000; i++) {
      const input = rand() < 0.2 ? scalar(rand) : row(rand);
      const before = snapshot(input);
      try {
        const e = parseLegacyEntry(input);
        if (e !== null) {
          expect(typeof e.token === "string" && e.token === e.token.trim()).toBe(true);
          expect(typeof e.url === "string" && typeof e.user === "string").toBe(true);
        }
      } catch (err) {
        expect(err).toBeInstanceOf(TypeError);
        expect((err as Error).message).not.toContain(SECRET);
      }
      expect(snapshot(input)).toBe(before);
    }
  });

  it("the file is an object of entries or nothing", () => {
    expect(parseLegacyFile({ github: { token: "t" } })).toEqual({ github: { token: "t" } });
    for (const bad of [null, [], "x", 5]) expect(parseLegacyFile(bad)).toBeNull();
  });
});
