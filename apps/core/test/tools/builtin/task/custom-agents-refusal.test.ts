// SPDX-License-Identifier: MIT
/** apps/core/test/tools/builtin/task/custom-agents-refusal.test.ts — a refused `custom_agents` list reaches the Settings page as a 400 with the French sentence, and the stored settings stay unchanged. */
import { getUserSettings, mergeUserSettings } from "@elpis/auth";
import { schemaCorpsReglages } from "@elpis/contracts";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ecrireReglages } from "../../../../src/accounts/reglages";
import { journalMuet } from "../../../aides";

let t: BaseDeTest;
let uid = 0;

beforeAll(async () => {
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  await t.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES('alice', 's', 'h', 0, 0)",
  );
  uid = 1;
});

afterAll(async () => {
  await t.fermer();
});

async function refuse(value: unknown): Promise<unknown> {
  const parsed = schemaCorpsReglages.safeParse({ custom_agents: value });
  if (!parsed.success) return { status: 422 };
  try {
    await ecrireReglages(t.base, uid, parsed.data, "main", journalMuet);
  } catch (e) {
    return { status: (e as { statusCode?: number }).statusCode, detail: (e as { detail?: unknown }).detail };
  }
  return "accepted";
}

describe("custom_agents refused by the Settings page", () => {
  it("a value that is not a list of objects: refused by the body schema (422)", async () => {
    expect(await refuse("x")).toEqual({ status: 422 });
    expect(await refuse({})).toEqual({ status: 422 });
    expect(await refuse(["x"])).toEqual({ status: 422 });
  });

  it("an invalid name: 400, French sentence of the shared validation", async () => {
    expect(await refuse([{ name: "Mauvais Nom", prompt: "p" }])).toEqual({
      status: 400,
      detail:
        "agent 1 : nom invalide « mauvais nom » (1-32 caractères a-z 0-9 - _, commence et finit par un alphanumérique).",
    });
  });

  it("nothing is stored by a refusal", async () => {
    await mergeUserSettings(t.base, uid, (s) => {
      s["custom_agents"] = [{ name: "garde", description: "d", prompt: "p", tool_categories: ["fs"] }];
    });
    await refuse([{ name: "Mauvais Nom", prompt: "p" }]);
    expect(
      ((await getUserSettings(t.base, uid))["custom_agents"] as { name: string }[]).map((a) => a.name),
    ).toEqual(["garde"]);
  });
});
