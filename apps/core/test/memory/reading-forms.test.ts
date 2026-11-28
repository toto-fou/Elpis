// SPDX-License-Identifier: MIT
/** apps/core/test/memory/reading-forms.test.ts — memory: what the journal file and the session index give for each form of stored line, row and argument. */
import "../moteur-environnement";

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";

import * as journal from "../../src/memory/journal";
import {
  sessionIndexMessages,
  sessionMessageByRef,
  sessionSearchFts,
  sessionSearchSnippets,
} from "../../src/memory/sessions";

const dirs: string[] = [];
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

const REAL = {
  op: "aaaa1111",
  ts: 1700000000.5,
  source: "tool",
  action: "add",
  store: "memory",
  chat_id: "c1",
  title: null,
  before: ["a"],
  after: ["a", "b"],
};

async function journalWith(lines: string[]): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "elpis-memory-forms-"));
  dirs.push(dir);
  await writeFile(path.join(dir, journal.JOURNAL_NAME), lines.join("\n") + "\n", "utf8");
  return dir;
}

describe("journal lines (one JSON object per line)", () => {
  const undo = { op: "bbbb2222", store: "user", source: "undo", undo_of: "aaaa1111", before: ["a", "b"], after: ["a"] };
  const lines = [
    JSON.stringify(REAL),
    "not json",
    "[1, 2]",
    '{"ts": 1}',
    "   ",
    JSON.stringify(undo),
  ];

  it("keeps the readable objects that name an operation, in file order", async () => {
    const dir = await journalWith(lines);
    expect((await journal.records(dir)).map((r) => r["op"])).toEqual(["aaaa1111", "bbbb2222"]);
  });

  it("finds an operation by its trimmed, lower-cased token and its undo line by `undo_of`", async () => {
    const dir = await journalWith(lines);
    expect((await journal.get(dir, " AAAA1111 "))?.["after"]).toEqual(["a", "b"]);
    expect(await journal.get(dir, "")).toBeNull();
    expect(await journal.get(dir, "zzzz")).toBeNull();
    expect((await journal.undoneBy(dir, "aaaa1111"))?.["op"]).toBe("bbbb2222");
    expect(await journal.undoneBy(dir, "bbbb2222")).toBeNull();
  });

  it("diff pairs equal entries and lists the rest in order", async () => {
    const dir = await journalWith(lines);
    const rec = await journal.get(dir, "aaaa1111");
    expect(journal.diff(rec as never)).toEqual({ added: ["b"], removed: [] });
    const retire = await journal.get(dir, "bbbb2222");
    expect(journal.diff(retire as never)).toEqual({ added: [], removed: ["b"] });
  });

  it("origins: the latest write that made an entry appear, a later undo line only as a fallback", async () => {
    const dir = await journalWith(lines);
    const [b, a, inconnu] = await journal.origins(dir, "memory", ["b", "a", "zzz"]);
    expect(b).toEqual({ ts: 1700000000.5, source: "tool", chat_id: "c1", op: "aaaa1111" });
    expect(a).toBeNull();
    expect(inconnu).toBeNull();
  });

  it("append writes one line, drops nothing it could not read when it trims, and skips an unchanged write", async () => {
    const dir = await journalWith(lines);
    expect(await journal.append(dir, { action: "add", store: "memory", before: ["a"], after: ["a"] })).toBeNull();
    const op = await journal.append(dir, { action: "add", store: "memory", before: [], after: ["x"] });
    expect(op).toMatch(/^[0-9a-f]{8}$/u);
    const texte = await readFile(path.join(dir, journal.JOURNAL_NAME), "utf8");
    expect(texte.split("\n").filter((l) => l.trim() !== "")).toHaveLength(lines.length - 1 + 1);
    expect(texte).toContain("not json");
  });

  it("a file past the trim threshold keeps the last MAX_RECORDS lines, readable or not", async () => {
    const many = Array.from({ length: journal.MAX_RECORDS + 60 }, (_v, i) =>
      i % 7 === 0 ? `garbage ${i}` : JSON.stringify({ ...REAL, op: `op${String(i).padStart(6, "0")}` }),
    );
    const dir = await journalWith(many);
    await journal.append(dir, { action: "add", store: "memory", before: [], after: ["y"] });
    const kept = (await readFile(path.join(dir, journal.JOURNAL_NAME), "utf8")).split("\n").filter(Boolean);
    expect(kept).toHaveLength(journal.MAX_RECORDS);
    expect(kept.some((l) => l.startsWith("garbage"))).toBe(true);
  });

  it("a missing journal reads as empty", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "elpis-memory-forms-"));
    dirs.push(dir);
    expect(await journal.records(dir)).toEqual([]);
  });
});

describe("session index: accounts, bounds and rows", () => {
  let t: BaseDeTest;
  const row = (user_id: number, session_id: string, content: string, ts = 1700000000): Record<string, unknown> => ({
    user_id,
    app: "chat",
    session_id,
    scope_key: "",
    role: "user",
    content,
    ts,
  });

  beforeAll(async () => {
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    for (const nom of ["alice", "bob"])
      await t.base.run(
        "INSERT INTO users(username, pass_salt, pass_hash, created_at, settings_json) VALUES (?,?,?,?,?)",
        [nom, "s", "h", 0, "{}"],
      );
    const n = await sessionIndexMessages(t.base, [
      row(1, "c1", "  alpha nginx  "),
      row(2, "c2", "alpha secret"),
      row(1, "c1", "   "),
    ]);
    expect(n).toBe(2);
  });
  afterAll(async () => {
    await t.fermer();
  });

  it("indexes the trimmed text of the rows that have a content", async () => {
    const r = await t.base.all<{ content: string; user_id: number }>(
      "SELECT user_id, content FROM session_messages ORDER BY id",
    );
    expect(r).toEqual([
      { user_id: 1, content: "alpha nginx" },
      { user_id: 2, content: "alpha secret" },
    ]);
  });

  it("a search only sees the calling account; an unknown account or an empty query finds nothing", async () => {
    expect((await sessionSearchFts(t.base, 1, "alpha")).map((r) => r.content)).toEqual(["alpha nginx"]);
    expect((await sessionSearchFts(t.base, 2, "alpha")).map((r) => r.content)).toEqual(["alpha secret"]);
    expect(await sessionSearchFts(t.base, 3, "alpha")).toEqual([]);
    expect(await sessionSearchFts(t.base, null, "alpha")).toEqual([]);
    expect(await sessionSearchSnippets(t.base, undefined, "alpha")).toEqual([]);
    expect(await sessionSearchSnippets(t.base, 1, "  ")).toEqual([]);
  });

  it("limits are clamped to 1..100 (full text) and 1..50 (snippets)", async () => {
    for (const limit of [0, -3, 1, 1000]) {
      expect((await sessionSearchFts(t.base, 1, "alpha", limit)).length).toBe(1);
      expect((await sessionSearchSnippets(t.base, 1, "alpha", limit)).length).toBe(1);
    }
  });

  it("a passage is read by reference for its owner only; a reference below 1 is unknown", async () => {
    const [own] = await sessionSearchSnippets(t.base, 1, "nginx");
    const ref = own?.ref ?? 0;
    expect(ref).toBeGreaterThan(0);
    expect(await sessionMessageByRef(t.base, 1, ref)).toMatchObject({ content: "alpha nginx", title: "" });
    expect(await sessionMessageByRef(t.base, 2, ref)).toBeNull();
    expect(await sessionMessageByRef(t.base, null, ref)).toBeNull();
    for (const bad of [0, -1, 99999]) expect(await sessionMessageByRef(t.base, 1, bad)).toBeNull();
  });
});
