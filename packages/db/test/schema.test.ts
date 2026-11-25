// SPDX-License-Identifier: MIT
/** packages/db/test/schema.test.ts — DDL rendered by the TS code per dialect and fresh-database objects, pinned by file snapshots. */
import { describe, expect, it } from "vitest";

import { addColumnSql, createAll, createIndexSql, createTableSql, pgFtsDocument } from "../src/schema";
import { TABLES } from "../src/schema/index";
import { ouvrirBaseDeTest } from "../src/test";

describe("DDL snapshots", () => {
  it("table list: 51 tables, unique names", () => {
    expect(TABLES).toHaveLength(51);
    expect(new Set(TABLES.map((t) => t.name)).size).toBe(51);
  });

  it.each(["sqlite", "postgres"] as const)("%s", async (d) => {
    const lines = TABLES.filter((t) => !t.only || t.only.includes(d)).flatMap((t) => [
      `-- ${t.name}`,
      createTableSql(t, d),
      ...(t.indexes ?? []).map((ix) => createIndexSql(t, ix, d)),
      ...t.cols.filter((c) => c.type !== "id").map((c) => `ADD ${addColumnSql(c, d)}`),
      "",
    ]);
    await expect(lines.join("\n")).toMatchFileSnapshot(`./snapshots/ddl-${d}.sql`);
  });
});

describe("PostgreSQL full text", () => {
  it("indexed document (punctuation replaced by spaces)", async () => {
    await expect(pgFtsDocument("content")).toMatchFileSnapshot("./snapshots/pg-fts-document.sql");
  });
});

describe("fresh database", () => {
  it("sqlite_master objects", async () => {
    const t = ouvrirBaseDeTest("sqlite");
    try {
      expect((await createAll(t.base)).fts).toBe(true);
      const objets = await t.base.all<{ type: string; name: string; tbl_name: string; sql: string }>(
        "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name",
      );
      await expect(
        objets.map((o) => `${o.type} ${o.name} ON ${o.tbl_name}\n${o.sql}\n`).join("\n"),
      ).toMatchFileSnapshot("./snapshots/sqlite-master.sql");
    } finally {
      await t.fermer();
    }
  });
});
