// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files/history-store.test.ts — the file history keeps serving what it can read: an unreadable entry is skipped and left in the file, an unreadable index is set aside, a session id must have its shape; the parse functions never throw. */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { brancherJournal, journalStderr } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseHistoryIndex, parseSessionMeta } from "../../src/files/history-schema";
import {
  currentSession,
  dossierCompte,
  fileEntry,
  recordMove,
  recordWrite,
  sessionInfo,
} from "../../src/files/historique";
import { dossierTemporaire } from "./aides";

const SID = "20260101-000000-aaaaaa";
const SECRET_MARK = "value-that-must-not-be-logged";
let racine: string;
let nettoyer: () => void;
let lines: string[] = [];
let tick = 0;

beforeEach(() => {
  [racine, nettoyer] = dossierTemporaire("elpis-history-store-");
  vi.stubEnv("APP_FILE_HISTORY_DIR", racine);
  lines = [];
  // Each call is a minute later: the throttled warnings of other tests never hide the ones asserted here.
  vi.spyOn(Date, "now").mockImplementation(() => 1_700_000_000_000 + ++tick * 3_600_000);
  brancherJournal((d) => ({
    ...journalStderr(d),
    warn: (...a: unknown[]) => lines.push(`warn ${a.map(String).join(" ")}`),
    error: (...a: unknown[]) => lines.push(`error ${a.map(String).join(" ")}`),
  }));
});

afterEach(() => {
  brancherJournal(null);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  nettoyer();
});

const sdir = (): string => path.join(dossierCompte(1), SID);
const indexFile = (): string => path.join(sdir(), "index.json");
const readIndex = (): string => readFileSync(indexFile(), "utf-8");

function seed(index: string | null, session = `{"id": "${SID}", "started": 100.0}`): void {
  mkdirSync(sdir(), { recursive: true });
  writeFileSync(path.join(dossierCompte(1), "session.json"), session);
  if (index !== null) writeFileSync(indexFile(), index);
}

const version = (ts: string): string =>
  `{"exists": true, "sha": "${"b".repeat(64)}", "size": 1, "ts": ${ts}, "source": "editor"}`;
const entry = (ts: string): string =>
  `{"original": {"exists": true, "sha": "${"b".repeat(64)}", "size": 1}, "versions": [${version(ts)}], "created": ${ts}}`;
const BAD = `{"original": "${SECRET_MARK}", "versions": 5}`;
const buf = (t: string): Buffer => Buffer.from(t);
/** The text as the index writer spells it: compact JSON. */
const compact = (t: string): string => JSON.stringify(JSON.parse(t));

describe("an unreadable entry beside readable ones", () => {
  it("is skipped by the readers, with one warning naming the path and no value", async () => {
    seed(`{"b": ${BAD}, "a": ${entry("2.0")}, "c": ${entry("1.5")}}`);
    const info = await sessionInfo(1);
    expect((info["files"] as { path: string }[]).map((f) => f.path)).toEqual(["a", "c"]);
    expect(await fileEntry(1, "b")).toBeNull();
    expect(await fileEntry(1, "a")).not.toBeNull();
    const warned = lines.filter((l) => l.includes("history entries skipped"));
    expect(warned.length).toBeGreaterThan(0);
    for (const l of warned) {
      expect(l).toContain("b (");
      expect(l).not.toContain(SECRET_MARK);
    }
  });

  it("stays in the file, value for value, when another entry is written", async () => {
    const c = entry("1.5");
    seed(`{"b": ${BAD}, "c": ${c}, "a": ${entry("2.0")}}`);
    await recordWrite(1, "a", buf("x"), buf("y"), "editor");
    const after = readIndex();
    expect(after.startsWith(`{"b":${compact(BAD)},"c":${compact(c)},"a":{`)).toBe(true);
    expect(after).toContain('"source":"editor"');
    expect(lines.filter((l) => l.startsWith("error"))).toEqual([]);
  });

  it("a readable neighbour is rewritten from the plain decode: its values, its unknown key and its order survive, 2.0 as 2", async () => {
    const neighbour = `{"original": {"exists": true, "sha": null, "size": 0}, "versions": [], "created": 2.0, "extra": {"k": [1, 2.0]}}`;
    seed(`{"n": ${neighbour}, "a": ${entry("1.5")}}`);
    await recordWrite(1, "a", buf("x"), buf("y"), "editor");
    expect(
      readIndex().startsWith(
        '{"n":{"original":{"exists":true,"sha":null,"size":0},"versions":[],"created":2,"extra":{"k":[1,2]}},"a":{',
      ),
    ).toBe(true);
  });

  it("each writer warns about the entries it skips", async () => {
    seed(`{"b": ${BAD}, "a": ${entry("2.0")}}`);
    await recordWrite(1, "a", buf("x"), buf("y"), "editor");
    expect(lines.filter((l) => l.startsWith("warn") && l.includes("history entries skipped"))).toHaveLength(
      1,
    );
    lines = [];
    await recordMove(1, "a", "c");
    expect(lines.filter((l) => l.startsWith("warn") && l.includes("history entries skipped"))).toHaveLength(
      1,
    );
    expect(lines.join("\n")).not.toContain(SECRET_MARK);
  });

  it("is never written over: a write to its own path is refused and logged, the file is unchanged", async () => {
    const before = `{"b": ${BAD}, "a": ${entry("2.0")}}`;
    seed(before);
    await recordWrite(1, "b", buf("x"), buf("y"), "editor");
    expect(readIndex()).toBe(before);
    expect(lines.some((l) => l.startsWith("error") && l.includes("path=b"))).toBe(true);
    expect(lines.join("\n")).not.toContain(SECRET_MARK);
  });

  it("stays where it is when its folder is renamed; the readable ones move", async () => {
    seed(`{"d/bad": ${BAD}, "d/ok": ${entry("1.5")}}`);
    await recordMove(1, "d", "e");
    const after = readIndex();
    expect(after).toContain(`"d/bad":${compact(BAD)}`);
    expect(after).toContain('"e/ok"');
    expect(after).not.toContain('"d/ok":{');
    expect(after).toContain('"moved_from":"d/ok"');
  });
});

describe("an index that cannot be read", () => {
  it.each([
    ["not JSON", "{"],
    ["empty", ""],
    ["not an object", "[1, 2]"],
  ])("%s: set aside as index.json.unreadable, then a fresh index", async (_l, text) => {
    seed(text);
    await recordWrite(1, "a", buf("x"), buf("y"), "editor");
    expect(readFileSync(`${indexFile()}.unreadable`, "utf-8")).toBe(text);
    expect(Object.keys(JSON.parse(readIndex()) as object)).toEqual(["a"]);
    expect(lines.filter((l) => l.startsWith("error") && l.includes("set aside"))).toHaveLength(1);
    await recordWrite(1, "a", buf("y"), buf("z"), "editor");
    expect(lines.filter((l) => l.includes("set aside"))).toHaveLength(1);
  });

  it("a second unreadable index never replaces the first copy", async () => {
    seed("{");
    await recordWrite(1, "a", buf("x"), buf("y"), "editor");
    writeFileSync(indexFile(), "[1, 2]");
    await recordWrite(1, "a", buf("y"), buf("z"), "editor");
    writeFileSync(indexFile(), "");
    await recordWrite(1, "a", buf("z"), buf("w"), "editor");
    const copies = readdirSync(sdir()).filter((n) => n.startsWith("index.json.unreadable"));
    expect(copies.sort()).toEqual([
      "index.json.unreadable",
      "index.json.unreadable.1",
      "index.json.unreadable.2",
    ]);
    expect(readFileSync(`${indexFile()}.unreadable`, "utf-8")).toBe("{");
    expect(readFileSync(`${indexFile()}.unreadable.1`, "utf-8")).toBe("[1, 2]");
    expect(readFileSync(`${indexFile()}.unreadable.2`, "utf-8")).toBe("");
  });

  it("an absent index is not an error: a fresh one, nothing set aside", async () => {
    seed(null);
    await recordWrite(1, "a", buf("x"), buf("y"), "editor");
    expect(readdirSync(sdir()).sort()).toEqual(["blobs", "index.json"]);
    expect(lines).toEqual([]);
  });

  it("when it cannot be set aside, nothing is written and the failure is logged", async () => {
    seed("{");
    mkdirSync(`${indexFile()}.unreadable`);
    for (let n = 1; n < 1000; n++) mkdirSync(`${indexFile()}.unreadable.${n}`);
    await recordWrite(1, "a", buf("x"), buf("y"), "editor");
    expect(readIndex()).toBe("{");
    expect(lines.some((l) => l.startsWith("error") && l.includes("record_write"))).toBe(true);
  });

  it("a disk failure other than 'absent' writes nothing and replaces nothing", async () => {
    seed(null);
    mkdirSync(indexFile());
    await recordWrite(1, "a", buf("x"), buf("y"), "editor");
    expect(readdirSync(indexFile())).toEqual([]);
    expect(lines.some((l) => l.startsWith("error"))).toBe(true);
    expect((await sessionInfo(1))["files"]).toEqual([]);
  });

  it("readers serve an empty list with a warning, and set nothing aside", async () => {
    seed("{");
    expect((await sessionInfo(1))["files"]).toEqual([]);
    expect(await fileEntry(1, "a")).toBeNull();
    expect(readIndex()).toBe("{");
    expect(lines.some((l) => l.startsWith("warn") && l.includes("history index unreadable"))).toBe(true);
  });
});

describe("what is forwarded", () => {
  it("whole-number timestamps are plain numbers in the reply (`started`, `last_ts`, entries)", async () => {
    seed(`{"a": ${entry("2.0")}}`);
    const info = await sessionInfo(1);
    const [f] = info["files"] as { last_ts: unknown }[];
    expect(info["started"]).toBe(100);
    expect(f?.last_ts).toBe(2);
    const e = await fileEntry(1, "a");
    expect(e?.["created"]).toBe(2);
  });

  it("the index writes a non-ASCII path as is and a lone surrogate as its escape", async () => {
    seed(null);
    await recordWrite(1, "été", buf("x"), buf("y"), "editor");
    await recordWrite(1, `x${String.fromCharCode(0xd800)}`, buf("x"), buf("y"), "editor");
    const text = readIndex();
    expect(text).toContain('"été":{');
    expect(text).toContain('"x\\ud800":{');
    expect(lines.filter((l) => l.startsWith("error"))).toEqual([]);
  });

  it("a `started` that is not a number is not forwarded; the id still counts", async () => {
    seed("{}", `{"id": "${SID}", "started": "${SECRET_MARK}"}`);
    const info = await sessionInfo(1);
    expect(info["started"]).toBeNull();
    expect(info["session"]).toBe(SID);
    expect(lines.join("\n")).toContain("started");
    expect(lines.join("\n")).not.toContain(SECRET_MARK);
  });
});

describe("the session id is a path segment", () => {
  it.each(["../x", "a/b", "x", "", "20260101-000000-AAAAAA", "20260101-000000-aaaaaaa"])(
    "%j is refused: a new session is started",
    async (id) => {
      seed(null, JSON.stringify({ id }));
      const sid = await currentSession(1);
      expect(sid).toMatch(/^\d{8}-\d{6}-[0-9a-f]{6}$/u);
      expect(sid).not.toBe(id);
      expect(readdirSync(racine)).toEqual(["1"]);
    },
  );

  it("an id with the shape is kept", async () => {
    seed(null);
    expect(await currentSession(1)).toBe(SID);
  });
});

// ── proof: the parse functions never throw, never mutate ────────────────────────────────
function rng(seedValue: number): () => number {
  let a = seedValue;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KEYS = [
  "original",
  "versions",
  "created",
  "moved_from",
  "exists",
  "sha",
  "size",
  "ts",
  "source",
  "id",
  "started",
  "__proto__",
  "constructor",
  "a",
];
function arbitrary(r: () => number, depth = 0): unknown {
  const pick = Math.floor(r() * (depth > 3 ? 8 : 11));
  switch (pick) {
    case 0:
      return null;
    case 1:
      return r() < 0.5;
    case 2:
      return Math.floor(r() * 10) - 2;
    case 3:
      return r() * 1e6;
    case 4:
      return [NaN, Infinity, -0, 2 ** 53, 1e308][Math.floor(r() * 5)];
    case 5:
      return ["", "x", "a".repeat(64), SID, "../x"][Math.floor(r() * 5)];
    case 6:
      return 12345678901234567890n;
    case 7:
      return undefined;
    case 8:
      return Array.from({ length: Math.floor(r() * 3) }, () => arbitrary(r, depth + 1));
    default: {
      const o: Record<string, unknown> = {};
      for (let i = Math.floor(r() * 5); i > 0; i--)
        Object.defineProperty(o, KEYS[Math.floor(r() * KEYS.length)] as string, {
          value: arbitrary(r, depth + 1),
          enumerable: true,
          configurable: true,
          writable: true,
        });
      return o;
    }
  }
}

const snapshotOf = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    typeof x === "bigint" ? `${x}n` : x === undefined ? "<undefined>" : Number.isNaN(x) ? "<NaN>" : x,
  );

describe("proof (10,000 arbitrary values each)", () => {
  it("parseHistoryIndex: a view or null, entries that satisfy the schema, input untouched", () => {
    const r = rng(7);
    for (let i = 0; i < 10_000; i++) {
      const index =
        r() < 0.5
          ? { [KEYS[Math.floor(r() * KEYS.length)] as string]: arbitrary(r), z: arbitrary(r) }
          : arbitrary(r);
      const before = snapshotOf(index);
      const view = parseHistoryIndex(index);
      expect(snapshotOf(index)).toBe(before);
      if (view === null) continue;
      for (const e of view.entries.values()) {
        expect(typeof e.original.exists).toBe("boolean");
        expect(Array.isArray(e.versions)).toBe(true);
        for (const v of e.versions) expect(typeof v.exists).toBe("boolean");
      }
      for (const u of view.unreadable) expect(typeof u.at).toBe("string");
    }
  });

  it("parseSessionMeta: an id with the shape or null, input untouched", () => {
    const r = rng(11);
    for (let i = 0; i < 10_000; i++) {
      const meta = arbitrary(r);
      const before = snapshotOf(meta);
      const view = parseSessionMeta(meta);
      expect(snapshotOf(meta)).toBe(before);
      if (view.id !== null) expect(view.id).toMatch(/^\d{8}-\d{6}-[0-9a-f]{6}$/u);
    }
  });

  it("consumer keys: every key the readers use survives parsing", () => {
    const full = {
      original: { exists: true, sha: "a", size: 1, unknown: true, too_big: true },
      versions: [
        { exists: true, sha: null, size: -1, ts: 1.5, source: "editor", unknown: true, too_big: true },
      ],
      created: 1.5,
      moved_from: "z",
    };
    const view = parseHistoryIndex({ a: full });
    expect(view?.entries.get("a")).toEqual(full);
  });
});
