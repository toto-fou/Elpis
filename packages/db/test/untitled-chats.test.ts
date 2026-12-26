// SPDX-License-Identifier: MIT
/** packages/db/test/untitled-chats.test.ts — migration 0033_untitled_chats (SQLite, PostgreSQL when ELPIS_TEST_PG is set): the French default title of the chats created until 0.4.18 becomes empty, titles written by people stay. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { initDb, MIGRATION_UNTITLED_CHATS } from "../src";
import { ouvrirBaseDeTest, PG_DE_TEST } from "../src/test";
import type { BaseDeTest } from "../src/test";

const MIGRATIONS = { migrations: [MIGRATION_UNTITLED_CHATS] };
const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);

describe.each(ENGINES)("migration 0033_untitled_chats (%s)", (engine) => {
  let t: BaseDeTest;
  let uid = 0;
  beforeEach(async () => {
    t = ouvrirBaseDeTest(engine);
    await initDb(t.base);
    uid = await t.base.insertId(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES (?, 's', 'h', 0, 0)",
      ["alice"],
    );
  });
  afterEach(async () => t.fermer());

  const add = (id: string, title: string): Promise<unknown> =>
    t.base.run("INSERT INTO chats(id, user_id, title, messages_json, updated_at) VALUES (?, ?, ?, '[]', 0)", [
      id,
      uid,
      title,
    ]);
  const titles = async (): Promise<string[]> =>
    (await t.base.all<{ title: string }>("SELECT title FROM chats ORDER BY id")).map((c) => c.title);

  it("empties the French default title and keeps the others", async () => {
    await t.base.run("DELETE FROM schema_migrations WHERE name = ?", [MIGRATION_UNTITLED_CHATS.name]);
    await add("a", "Nouveau chat");
    await add("b", "Nouveau chat (1)");
    await add("c", "nouveau chat");
    await add("d", "Budget");
    await initDb(t.base, MIGRATIONS);
    expect(await titles()).toEqual(["", "Nouveau chat (1)", "nouveau chat", "Budget"]);
  });

  it("runs once: a chat later named like the old default keeps this title", async () => {
    await add("a", "Nouveau chat");
    await initDb(t.base, MIGRATIONS);
    expect(await titles()).toEqual(["Nouveau chat"]);
  });
});
