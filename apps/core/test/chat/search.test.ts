// SPDX-License-Identifier: MIT
/** apps/core/test/chat/search.test.ts — search in the chats of an account: every word, in the title or in what both sides wrote, archives included, without accents nor case; the words around; the texts follow the chats. */
import { createUser } from "@elpis/auth";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { fold, searchChats, visibleText } from "../../src/chat/search";
import { archiveChat, deleteChat, renameChat, setTitleIfDefault, upsertChat } from "../../src/chat/stockage";

const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
const user = (content: unknown): object => ({ role: "user", content });
const assistant = (content: unknown): object => ({ role: "assistant", content });

describe("text of a chat", () => {
  it("has the title and what both sides wrote, not what only the model reads", () => {
    const text = visibleText("Contrat\nde bail", [
      { role: "system", content: "summary of the first turns" },
      user("Peux-tu relire ce bail ?\n\n--- FILE: bail.md ---\nLoyer secret\n--- END FILE ---\nMerci"),
      assistant([
        { type: "text", text: "Le bail court" },
        { type: "image_url" },
        { type: "text", text: "neuf ans." },
      ]),
      { role: "tool", content: "raw result" },
      { ...user("[background task done]"), origin: "job_wake" },
      { role: "notice", content: "compaction" },
      null,
      user(""),
    ]);
    expect(text.replace(/ +/gu, " ")).toBe(
      "Contrat de bail\nPeux-tu relire ce bail ?\n\nbail.md\nMerci\nLe bail court neuf ans.",
    );
    expect(visibleText("T", "not a list")).toBe("T");
  });

  it("keeps an unfinished file block as it was written, and only what both engines store", () => {
    expect(visibleText("T", [user("--- FILE: a.md ---\nno end")])).toBe("T\n--- FILE: a.md ---\nno end");
    expect(visibleText("T", [user("a\0b\ud800c e\u0301")])).toBe("T\na b\ufffdc é");
  });

  it("folds letter for letter: a place found is the same one in the text", () => {
    const text = "ÉTÉ İstanbul Œuvre ß Straße ΆΛΦΑ Ёлка 日本 😀 ﬁn";
    expect(fold(text)).toHaveLength(text.length);
    expect(fold(text)).toBe("ete istanbul œuvre ß straße αλφα елка 日本 😀 ﬁn");
  });
});

describe.each(ENGINES)("search in the chats (%s)", (engine) => {
  let t: BaseDeTest;
  const found = async (q: string, uid = 1): Promise<string[]> =>
    (await searchChats(t.base, uid, q)).map((c) => c.id);
  const excerpt = async (q: string): Promise<unknown> => (await searchChats(t.base, 1, q))[0]?.excerpt;

  beforeAll(async () => {
    t = ouvrirBaseDeTest(engine);
    await initDb(t.base);
    for (const name of ["alice", "bob"]) await createUser(t.base, name, `pw-${name}`);
  });
  beforeEach(async () => {
    await t.base.run("DELETE FROM chats");
    await upsertChat(t.base, 1, "lease", "Contrat de bail", [user("Relis la clause résolutoire")], 100);
    await upsertChat(
      t.base,
      1,
      "trip",
      "Voyage",
      [user("Que voir à Été-sur-Mer ?"), assistant("Le **phare** et la plage, surtout en juin.")],
      200,
    );
    await upsertChat(t.base, 2, "other", "Contrat de Bob", [user("clause")], 300);
  });
  afterAll(() => t.fermer());

  it("finds every word, in any order, in the title or in the text, for this account only", async () => {
    expect(await found("CONTRAT")).toEqual(["lease"]);
    expect(await found("resolutoire bail")).toEqual(["lease"]);
    expect(await found("ete-sur-mer")).toEqual(["trip"]);
    expect(await found("contrat phare")).toEqual([]);
    expect(await found("la")).toEqual(["trip", "lease"]);
    expect(await found("clause", 2)).toEqual(["other"]);
    expect(await found("   ")).toEqual([]);
    // No character of the query has a meaning of its own, nor stops an engine.
    expect(await found("%")).toEqual([]);
    expect(await found("bail\0contrat")).toEqual(["lease"]);
  });

  it("finds the archived chats too, and says they are", async () => {
    await archiveChat(t.base, 1, "lease");
    expect(await searchChats(t.base, 1, "bail")).toEqual([
      { id: "lease", title: "Contrat de bail", updated_at: 100, archived: true, project_id: null },
    ]);
  });

  it("gives the words around, as written, only when the title does not have them all", async () => {
    expect(await excerpt("bail contrat")).toBeUndefined();
    expect(await excerpt("bail RESOLUTOIRE")).toEqual(["Relis la clause ", "résolutoire", ""]);
    expect(await excerpt("phare et la")).toEqual([
      "Que voir à Été-sur-Mer ? Le ",
      "phare",
      " et la plage, surtout en juin.",
    ]);
    const long = `${"mot ".repeat(50)}trésor${" suite".repeat(50)}`;
    await upsertChat(t.base, 1, "long", "Long", [user(long)], 400);
    const [before, at, after] = (await excerpt("tresor")) as [string, string, string];
    expect([before, at]).toEqual([`…${"mot ".repeat(7)}`, "trésor"]);
    expect(after).toHaveLength(100);
  });

  it("follows the chats: written, renamed, titled or deleted since the last search", async () => {
    expect(await found("clause")).toEqual(["lease"]);
    await upsertChat(t.base, 1, "lease", "Contrat de bail", [user("Relis le préavis")], 500, 100);
    expect([await found("clause"), await found("preavis")]).toEqual([[], ["lease"]]);
    await renameChat(t.base, 1, "trip", "Vacances");
    expect([await found("voyage"), await found("vacances")]).toEqual([[], ["trip"]]);
    // A title found by the model leaves the date alone.
    await upsertChat(t.base, 1, "new", "Bonjour", [user("Bonjour")], 600);
    expect(await found("salutation")).toEqual([]);
    await setTitleIfDefault(t.base, 1, "new", "Salutation", "Bonjour");
    expect(await found("salutation")).toEqual(["new"]);
    await deleteChat(t.base, 1, "trip");
    expect(await found("vacances")).toEqual([]);
    expect(await t.base.all("SELECT chat_id FROM chat_texts ORDER BY chat_id")).toEqual([
      { chat_id: "lease" },
      { chat_id: "new" },
    ]);
  });

  it("searches asked together share the reading of the texts", async () => {
    expect(await Promise.all([found("bail"), found("voyage"), found("clause", 2)])).toEqual([
      ["lease"],
      ["trip"],
      ["other"],
    ]);
  });

  it("a crowd of first searches: something else is served between two chats", async () => {
    for (let i = 0; i < 40; i++) await upsertChat(t.base, 1 + (i % 2), `m${i}`, "T", [user("mot")], 1000 + i);
    let rounds = 0;
    let searching = true;
    const others = (async () => {
      for (; searching; rounds++) await new Promise((r) => setImmediate(r));
    })();
    const [mine, theirs] = await Promise.all([found("mot"), found("mot", 2)]);
    searching = false;
    await others;
    expect([mine.length, theirs.length]).toEqual([20, 20]);
    expect(rounds).toBeGreaterThan(40);
  });

  it("a chat whose history cannot be read is still found by its title", async () => {
    await t.base.run("UPDATE chats SET messages_json='[{', updated_at=700 WHERE id='trip'");
    expect([await found("voyage"), await found("phare"), await found("bail")]).toEqual([
      ["trip"],
      [],
      ["lease"],
    ]);
  });
});
