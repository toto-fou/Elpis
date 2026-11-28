// SPDX-License-Identifier: MIT
/** packages/auth/test/row-readers-characterization.test.ts — group, account and token rows read one by one: a list keeps the rows that read, in order; a single row that does not read is none. */
import type { Executeur } from "@elpis/db";
import { describe, expect, it } from "vitest";

import { getAllUsersWithGroups, getGroup, listGroups } from "../src/groupes";
import { lireJeton, listerJetons } from "../src/jetons";

/** A database whose `get` and `all` answer the rows given, whatever the query. */
function database(row: unknown, rows: readonly unknown[] = []): Executeur {
  const x = { dialecte: "sqlite", get: async () => row, all: async () => rows };
  return x as unknown as Executeur;
}

const group = { id: 1, name: "g", description: null, created_at: 3 };
const token = {
  id: 5,
  user_id: 7,
  kind: "tools",
  name: "n",
  hint: "h",
  families: "a,b",
  created_at: 2,
  expires_at: null,
  last_used_at: null,
};
const account = {
  id: 7,
  username: "alice",
  is_admin: 0,
  created_at: 1,
  avatar: null,
  settings_json: null,
  suspended_at: null,
  suspended_by: null,
  group_names: null,
  group_ids: null,
};

describe("groups", () => {
  it("a listing keeps the groups that read, in order", async () => {
    const rows = [
      { ...group, member_count: 2 },
      { ...group, id: "x", member_count: 1 },
      { ...group, id: 3, member_count: 0 },
    ];
    expect((await listGroups(database(undefined, rows))).map((g) => g["id"])).toEqual([1, 3]);
  });

  it("a group row that does not read is no group", async () => {
    expect(await getGroup(database({ ...group, name: 5 }), 1)).toBeNull();
    expect(await getGroup(database(group), 1)).toMatchObject({ id: 1, name: "g" });
  });
});

describe("accounts", () => {
  it("the console list keeps the accounts that read, in order", async () => {
    const rows = [account, { ...account, id: 8, username: 5 }, { ...account, id: 9, username: "bob" }];
    expect((await getAllUsersWithGroups(database(undefined, rows))).map((a) => a["id"])).toEqual([7, 9]);
  });
});

describe("personal tokens", () => {
  it("a listing keeps the tokens that read, in order", async () => {
    const rows = [token, { ...token, id: 6, kind: 1 }, { ...token, id: 8 }];
    expect((await listerJetons(database(undefined, rows), 7)).map((t) => t.id)).toEqual([5, 8]);
  });

  it("a token row that does not read is no token", async () => {
    expect(await lireJeton(database({ ...token, created_at: "2" }), 7, 5)).toBeNull();
    expect(await lireJeton(database(token), 7, 5)).toMatchObject({ id: 5, families: ["a", "b"] });
  });
});
