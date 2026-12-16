// SPDX-License-Identifier: MIT
/** apps/core/test/routines/policy.test.ts — routines policy from config.json: defaults, bounds, unreadable forms, group access. */
import { UNREADABLE } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { routinesAllowed, routinesPolicy } from "../../src/routines/policy";
import { useRoutinesPolicy } from "./policy-config";

let restore: () => void = () => undefined;
let t: BaseDeTest;

beforeEach(async () => {
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  for (const [name, admin] of [
    ["alice", 0],
    ["bob", 0],
    ["root", 1],
  ] as const)
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES (?, 's', 'h', 0, ?)",
      [name, admin],
    );
});

afterEach(async () => {
  restore();
  restore = () => undefined;
  await t.fermer();
});

function policyWith(section: Record<string, unknown>) {
  restore();
  restore = useRoutinesPolicy(section);
  return routinesPolicy();
}

describe("routines policy", () => {
  it("defaults: open to all, 5 slots, 15 min wait, public webhooks, no tool denied", () => {
    expect(policyWith({})).toEqual({
      groups: [],
      slotsPerAccount: 5,
      waitMaxS: 900,
      publicWebhooks: true,
      deniedToolCategories: [],
    });
  });

  it("bounds the numbers, and reads unreadable forms on the safe side", () => {
    expect(policyWith({ slots_per_account: 0, wait_max_minutes: -4 })).toMatchObject({
      slotsPerAccount: 1,
      waitMaxS: 0,
    });
    expect(policyWith({ slots_per_account: 500, wait_max_minutes: 999 })).toMatchObject({
      slotsPerAccount: 50,
      waitMaxS: 7200,
    });
    expect(
      policyWith({
        slots_per_account: "x",
        public_webhooks: "x",
        groups: "x",
        denied_tool_categories: "web",
      }),
    ).toMatchObject({
      slotsPerAccount: 1,
      publicWebhooks: false,
      groups: [0],
      deniedToolCategories: UNREADABLE,
    });
  });

  it("group access: open when empty, members and administrators otherwise", async () => {
    const group = await t.base.insertId('INSERT INTO "groups"(name, created_at) VALUES (?,?)', ["ops", 0]);
    await t.base.run("INSERT INTO user_groups(user_id, group_id) VALUES (2, ?)", [group]);
    expect(await routinesAllowed(t.base, 1, policyWith({}))).toBe(true);
    const closed = policyWith({ groups: [group] });
    expect([
      await routinesAllowed(t.base, 1, closed),
      await routinesAllowed(t.base, 2, closed),
      await routinesAllowed(t.base, 3, closed),
    ]).toEqual([false, true, true]);
  });
});
