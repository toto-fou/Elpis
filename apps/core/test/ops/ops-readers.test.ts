// SPDX-License-Identifier: MIT
/** apps/core/test/ops/ops-readers.test.ts — the readers of the operations folder: /work entries and summaries item by item, the last-send record, the remote backup protections that fail closed. */
import { describe, expect, it } from "vitest";

import { readLastSend } from "../../src/ops/last-send-schema";
import { normalizeRemoteConfig, validateRemoteConfig } from "../../src/ops/sauvegarde-distante";
import { readUploadReply, readWorkEntry, readWorkSummary } from "../../src/ops/work-reply-schema";

describe("/work entries and summaries", () => {
  it("an entry reads with a nanosecond time above 2^53, a bad one is left out", () => {
    expect(
      readWorkEntry(
        JSON.parse('{"entry": "a/b.txt", "size": 3, "mtime_ns": 1700000000000000001, "mode": 420}'),
      ),
    ).toEqual({
      entry: "a/b.txt",
      size: 3,
      mtime_ns: 1.7e18,
      mode: 0o644,
    });
    for (const bad of [
      { entry: 5, size: 1, mtime_ns: 0, mode: 0 },
      { entry: "", size: 1, mtime_ns: 0, mode: 0 },
      { entry: "x", size: -1, mtime_ns: 0, mode: 0 },
      { entry: "x", size: "1", mtime_ns: 0, mode: 0 },
      { entry: "x" },
      { entry: "x", size: 1, mtime_ns: 1n, mode: 0 },
      null,
      [],
    ])
      expect(readWorkEntry(bad)).toBeNull();
  });

  it("a summary keeps its readable notes and counts the rest as omitted", () => {
    expect(
      readWorkSummary({
        skipped: [{ path: "p", error: "e" }, { path: 1 }, "x"],
        omitted: 5,
        truncated: true,
      }),
    ).toEqual({ skipped: [{ path: "p", error: "e" }], omitted: 5, truncated: true, unreadableNotes: 2 });
    expect(readWorkSummary({ omitted: "9", truncated: "yes" })).toEqual({
      skipped: [],
      omitted: 0,
      truncated: false,
      unreadableNotes: 0,
    });
    expect(readWorkSummary(null)).toEqual({ skipped: [], omitted: 0, truncated: false, unreadableNotes: 0 });
  });

  it("an upload verdict is ok only when the host says true", () => {
    expect(readUploadReply({ ok: true, code: "", status: 0 }).ok).toBe(true);
    for (const bad of [{ ok: 1 }, { ok: "true" }, {}, null, [true]])
      expect(readUploadReply(bad).ok).toBe(false);
    expect(readUploadReply({ ok: false, code: "too_large", status: 413 })).toEqual({
      ok: false,
      code: "too_large",
      status: 413,
    });
    expect(readUploadReply({ code: 5, status: -2 })).toEqual({ ok: false, code: "", status: 0 });
  });
});

describe("the last-send record", () => {
  it("never throws and gives empty values for 10,000 arbitrary records, without mutating them", () => {
    let seed = 5;
    const next = (): number => (seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32;
    const values = [
      null,
      undefined,
      true,
      "x",
      3,
      -1.5,
      Number.NaN,
      Infinity,
      2n ** 70n,
      { valeur: 4 },
      [],
      {},
    ];
    for (let i = 0; i < 10_000; i++) {
      const pick = (): unknown => values[Math.floor(next() * values.length)];
      const raw = Object.fromEntries(
        ["at", "ok", "ok_at", "trigger", "filename", "error", "incomplete", "__proto__"].map((k) => [
          k,
          pick(),
        ]),
      );
      const before = Object.entries(raw).map(([k, v]) => [k, typeof v === "bigint" ? String(v) : v]);
      const r = readLastSend(next() < 0.1 ? pick() : raw);
      expect(Number.isFinite(r.at) && Number.isFinite(r.ok_at)).toBe(true);
      expect(typeof r.trigger === "string" && typeof r.error === "string").toBe(true);
      expect(Object.entries(raw).map(([k, v]) => [k, typeof v === "bigint" ? String(v) : v])).toEqual(before);
    }
  });
});

describe("the protections of the remote backup read from an unreadable value", () => {
  it("stay off and strict", () => {
    for (const bad of [[1], "maybe", " ", {}]) {
      const c = normalizeRemoteConfig({ enabled: bad, strict_host_key_checking: bad });
      expect([c.enabled, c.strict_host_key_checking]).toEqual([false, true]);
    }
  });

  it("an explicit word is followed, the clamps hold", () => {
    const c = normalizeRemoteConfig({
      enabled: "yes",
      strict_host_key_checking: "off",
      port: 99999,
      schedule_every: 0,
      timeout_sec: 1,
    });
    expect([c.enabled, c.strict_host_key_checking, c.port, c.schedule_every, c.timeout_sec]).toEqual([
      true,
      false,
      65535,
      1,
      10,
    ]);
  });

  it("a text setting that is not text takes its default, a padded one is trimmed", () => {
    const c = normalizeRemoteConfig({ host: 5, user: " u ", connector: [] });
    expect([c.host, c.user, c.connector]).toEqual(["", "u", "sftp"]);
  });
});

describe("an unreadable text key makes the remote configuration invalid, never a default", () => {
  const ok = { connector: "sftp", host: "h", user: "u", remote_path: "/r" };
  it.each([
    ["connector", 5, "Connecteur invalide"],
    ["scope", 1, "Scope invalide"],
    ["known_hosts", ["a"], "Chemin known_hosts invalide"],
    ["key_path", { a: 1 }, "Chemin de clé invalide"],
  ])("%s", (key, value, message) => {
    expect(validateRemoteConfig(normalizeRemoteConfig({ ...ok, [key]: value }))).toEqual([false, message]);
    expect(validateRemoteConfig(normalizeRemoteConfig(ok))).toEqual([true, ""]);
  });

  it("0 stands for the default port, timeout and interval", () => {
    const c = normalizeRemoteConfig({ port: 0, timeout_sec: 0, schedule_every: 0 });
    expect([c.port, c.timeout_sec, c.schedule_every]).toEqual([22, 300, 1]);
  });
});
