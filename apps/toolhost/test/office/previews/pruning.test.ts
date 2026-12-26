// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office/previews/pruning.test.ts — the tool host's pruning of the Office preview cache: TTL, ceilings, a preview being made kept, private root. */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { invalidateConfigCache, overrideConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { pruneCache } from "../../../src/office/previews/prune";
import { inTurn } from "../../../src/office/previews/turns";

const DAY = 86_400;
const NOW = Date.now() / 1000;

let folder = "";

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "elpis-elagage-"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(folder, { recursive: true, force: true });
});

function writeAged(filePath: string, days: number, content = ""): string {
  mkdirSync(join(filePath, ".."), { recursive: true });
  writeFileSync(filePath, content);
  const t = NOW - days * DAY;
  utimesSync(filePath, t, t);
  return filePath;
}

describe("pruneCache", () => {
  const cacheKey = (n: number): string => n.toString(16).padStart(40, "0");
  let root = "";
  let restore: () => void;

  function settings(office: Record<string, unknown>): void {
    writeFileSync(join(folder, "config.json"), JSON.stringify({ office_preview: office }));
    invalidateConfigCache();
  }

  /** An account's key folder: a manifest `days` days old, `bytes` bytes of data. */
  function entry(account: string, n: number, days: number, bytes = 10): string {
    const d = join(root, "u", account, cacheKey(n));
    writeAged(join(d, "doc.pdf"), days, "x".repeat(bytes));
    writeAged(join(d, "manifest.json"), days, "{}");
    return d;
  }

  beforeEach(() => {
    root = join(folder, "cache");
    vi.stubEnv("APP_OFFICE_CACHE_DIR", root);
    restore = overrideConfig({ CONFIG_JSON_PATH: join(folder, "config.json") });
    settings({});
  });

  afterEach(() => {
    restore();
    invalidateConfigCache();
  });

  it("14-day TTL, one-hour tmp, names that are not keys left in place", async () => {
    const old = entry("alice", 1, 15);
    const fresh = entry("alice", 2, 1);
    const other = writeAged(join(root, "u", "alice", "pas-une-cle", "f"), 99);
    const oldTmp = join(root, "u", "alice", ".tmp-a");
    writeAged(join(oldTmp, "f"), 0);
    utimesSync(oldTmp, NOW - 2 * 3600, NOW - 2 * 3600);
    const freshTmp = join(root, "u", "bob", ".tmp-b");
    mkdirSync(freshTmp, { recursive: true });
    expect(await pruneCache(NOW)).toBe(2);
    expect([old, fresh, other, oldTmp, freshTmp].map((f) => existsSync(f))).toEqual([
      false,
      true,
      true,
      false,
      true,
    ]);
  });

  const MB = 1024 * 1024;
  function fourEntries(): [string, string, string, string] {
    return [
      entry("alice", 1, 5, MB * 0.6),
      entry("alice", 2, 3, MB * 0.6),
      entry("bob", 3, 4, MB * 0.9),
      entry("bob", 4, 1, MB * 0.9),
    ];
  }

  it("per-account ceiling (cache_user_mb): least recently used first, until under the ceiling", async () => {
    settings({ cache_user_mb: 1, cache_mb: 100 });
    const entries = fourEntries();
    expect(await pruneCache(NOW)).toBe(2);
    expect(entries.map((f) => existsSync(f))).toEqual([false, true, false, true]);
  });

  it("global ceiling (cache_mb): all accounts together, from the oldest use to the latest", async () => {
    settings({ cache_mb: 1 });
    const entries = fourEntries();
    expect(await pruneCache(NOW)).toBe(3);
    expect(entries.map((f) => existsSync(f))).toEqual([false, false, false, true]);
  });

  it("unreadable setting: defaults; a preview being made: kept", async () => {
    settings({ cache_ttl_days: "beaucoup" });
    const held = entry("alice", 1, 30);
    const free = entry("alice", 2, 30);
    await inTurn(`key-${cacheKey(1)}`, async () => expect(await pruneCache(NOW)).toBe(1));
    expect([existsSync(held), existsSync(free)]).toEqual([true, false]);
    await inTurn(`grid-${cacheKey(1)}-0`, async () => expect(await pruneCache(NOW)).toBe(0));
    expect(existsSync(held)).toBe(true);
  });

  it("cache root brought back to 0700 if other accounts have rights on it, even under the data group", async () => {
    mkdirSync(root, { mode: 0o777 });
    chmodSync(root, 0o777);
    await pruneCache(NOW);
    expect(statSync(root).mode & 0o777).toBe(0o700);
    vi.stubEnv("ELPIS_GROUPE_DONNEES", String(process.getgid?.() ?? 0));
    chmodSync(root, 0o770);
    const old = entry("alice", 1, 15);
    expect(await pruneCache(NOW)).toBe(1);
    expect([statSync(root).mode & 0o777, existsSync(old)]).toEqual([0o700, false]);
  });
});
