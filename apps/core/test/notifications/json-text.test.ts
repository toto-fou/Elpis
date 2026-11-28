// SPDX-License-Identifier: MIT
/** apps/core/test/notifications/json-text.test.ts — notification rows served to the console: instants keep their value, text its characters. */
import "../moteur-environnement";

import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { listNotifications } from "../../src/notifications/stockage";

const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);

describe.each(ENGINES)("notification rows served (%s)", (engine) => {
  let t: BaseDeTest;
  beforeEach(async () => {
    t = ouvrirBaseDeTest(engine);
    await initialiserBase(t.base);
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at) VALUES ('alice', 's', 'h', 0)",
    );
  });
  afterEach(async () => {
    await t.fermer();
  });

  it("whole and fractional instants, unread and read, non-ASCII title", async () => {
    const insert =
      "INSERT INTO notifications(owner_user_id, kind, title, body, ref_type, ref_id, read_at, created_at) VALUES (1, 'routine_ok', ?, '', '', NULL, ?, ?)";
    await t.base.run(insert, ["Routine « été » terminée", null, 1_700_000_000]);
    await t.base.run(insert, ["日本", 1_700_000_100, 1_700_000_050.5]);
    const rows = JSON.parse(JSON.stringify(await listNotifications(t.base, 1))) as Record<string, unknown>[];
    expect(rows.map((r) => [r["title"], r["created_at"], r["read_at"]])).toEqual([
      ["日本", 1_700_000_050.5, 1_700_000_100],
      ["Routine « été » terminée", 1_700_000_000, null],
    ]);
  });
});
