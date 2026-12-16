// SPDX-License-Identifier: MIT
/** apps/core/test/admin/routines-console.test.ts — console › Routines: settings read as the policy applies them, administrators only kept on save, a routine turned off stops its runs. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { routinesSettingsResponseSchema } from "@elpis/contracts";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createAdminRoutinesFamily } from "../../src/admin/routes-routines";
import { routinesPolicy } from "../../src/routines/policy";
import { Scheduler } from "../../src/routines/scheduler";
import { createRoutine } from "../../src/routines/store";
import { ingestTools, reinitialiserRegistre } from "../../src/tools/categories";
import { appTest, journalMuet } from "../aides";
import { useRoutinesPolicy } from "../routines/policy-config";

let t: BaseDeTest;
let app: FastifyInstance;
let dir: string;
let scheduler: Scheduler;
let restore: () => void = () => undefined;

beforeEach(async () => {
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  dir = mkdtempSync(join(tmpdir(), "elpis-routines-settings-"));
  reinitialiserRegistre({ cheminCache: join(dir, "categories.json") });
  ingestTools([
    { name: "read_file", _meta: { category: { name: "fs" } } },
    { name: "web_search", _meta: { category: { name: "browser" } } },
  ]);
  scheduler = new Scheduler({
    base: t.base,
    leader: { held: false, tryAcquire: async () => false, release: async () => undefined },
  });
  app = await appTest({
    mode: "admin",
    familles: [createAdminRoutinesFamily({ base: t.base, journal: journalMuet, scheduler })],
    gardes: { admin: (req) => void (req.utilisateur = { id: 1, username: "root" }) },
  });
});

afterEach(async () => {
  await app.close();
  restore();
  restore = () => undefined;
  reinitialiserRegistre();
  await t.fermer();
  rmSync(dir, { recursive: true, force: true });
});

const read = async (): Promise<unknown> =>
  (await app.inject({ method: "GET", url: "/api/admin/routines/settings" })).json();

describe("console › Routines settings", () => {
  it("out-of-bounds numbers come clamped and a denied list that does not read as every category: the console's schema reads it", async () => {
    restore = useRoutinesPolicy({
      groups: "x",
      slots_per_account: 500,
      wait_max_minutes: -3,
      denied_tool_categories: "browser",
    });
    const body = await read();
    expect(routinesSettingsResponseSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({
      config: {
        groups: [0],
        slots_per_account: 50,
        wait_max_minutes: 0,
        public_webhooks: true,
        denied_tool_categories: ["fs", "browser"],
      },
    });
  });

  it("administrators only ([0]) is written as sent and read back; an empty list opens routines to every account", async () => {
    restore = useRoutinesPolicy({});
    const save = async (groups: number[]): Promise<unknown> =>
      (
        await app.inject({
          method: "POST",
          url: "/api/admin/routines/settings",
          payload: {
            routines: {
              groups,
              slots_per_account: 2,
              wait_max_minutes: 5,
              public_webhooks: false,
              denied_tool_categories: [],
            },
          },
        })
      ).json();
    expect(await save([0])).toMatchObject({ ok: true, config: { groups: [0] } });
    expect([await read(), routinesPolicy().groups]).toMatchObject([{ config: { groups: [0] } }, [0]]);
    expect(await save([0, 7, 7])).toMatchObject({ config: { groups: [7] } });
    expect(await save([])).toMatchObject({ config: { groups: [] } });
    expect(routinesPolicy().groups).toEqual([]);
  });

  it("a routine turned off by an administrator: its running run flagged, its waiting run cancelled; turned on, runs untouched", async () => {
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at) VALUES ('alice', 's', 'h', 0)",
    );
    const rid = await createRoutine(t.base, 1, {
      name: "Veille",
      cron_expr: "* * * * *",
      model: null,
      system_prompt: "",
      task_prompt: "do it",
      mcp_servers: [],
    });
    const now = Date.now() / 1000;
    const insert = (status: string): Promise<number> =>
      t.base.insertId(
        'INSERT INTO editor_routine_runs(routine_id, owner_user_id, status, "trigger", started_at, heartbeat_at) ' +
          "VALUES (?, 1, ?, 'schedule', ?, ?)",
        [rid, status, now, now],
      );
    const running = await insert("running");
    await insert("waiting");
    const toggle = async (action: string): Promise<unknown> =>
      (await app.inject({ method: "POST", url: `/api/admin/routines/${rid}/${action}` })).json();
    const statuses = async (): Promise<unknown[]> =>
      (await t.base.all("SELECT status FROM editor_routine_runs ORDER BY id")).map((r) => r["status"]);
    const flags = (scheduler as unknown as { cancellations: Map<string, number> }).cancellations;
    expect(await toggle("enable")).toEqual({ ok: true, enabled: true });
    expect([await statuses(), flags.size]).toEqual([["running", "waiting"], 0]);
    expect(await toggle("disable")).toEqual({ ok: true, enabled: false });
    expect([await statuses(), [...flags.keys()]]).toEqual([
      ["running", "cancelled"],
      [`1|routine:${rid}:run:${running}`],
    ]);
  });
});
