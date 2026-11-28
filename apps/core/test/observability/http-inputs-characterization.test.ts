// SPDX-License-Identifier: MIT
/** apps/core/test/observability/http-inputs-characterization.test.ts — request forms of the console metrics routes (query parameters, scrape token, purge and daily report bodies), each pinned to its status and reply. */
import { readFileSync } from "node:fs";

import { config } from "@elpis/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerCompte, demarrerCore } from "../contracts/aides";
import type { CoreDeTest } from "../contracts/aides";

let core: CoreDeTest;
let cookie = "";

beforeAll(async () => {
  core = await demarrerCore("admin");
  await creerCompte(core.base, "zoe", "mdp-de-zoe-1", 1);
  cookie = await core.connecter("zoe", "mdp-de-zoe-1");
});

afterAll(async () => {
  await core.fermer();
});

/** Status and decoded reply of one request with raw body bytes. */
async function send(
  method: "GET" | "POST",
  url: string,
  payload?: string | Buffer,
): Promise<[number, unknown]> {
  const r = await core.app.inject({
    method,
    url,
    headers: {
      cookie,
      "x-elpis-console": "1",
      ...(payload === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(payload === undefined ? {} : { payload }),
  });
  const type = String(r.headers["content-type"] ?? "");
  return [r.statusCode, type.includes("json") ? r.json() : r.body];
}

async function statuses(urls: readonly string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const url of urls) out[url] = (await send("GET", url))[0];
  return out;
}

const BODY_FORMS = {
  absent: undefined,
  empty: "",
  null: "null",
  emptyList: "[]",
  list: "[1]",
  truncated: '{"a":',
  notUtf8: Buffer.from([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]),
} as const;

const UNREADABLE = [400, { detail: "Corps JSON invalide." }];
const issue = (type: string, loc: readonly (string | number)[], msg: string) => [
  422,
  { detail: [{ type, loc: ["body", ...loc], msg, input: null }] },
];
const invalid = (loc: readonly (string | number)[], msg: string) => issue("invalid_type", loc, msg);
const REQUIRED_BODY = invalid([], "champ requis");
const NOT_OBJECT = invalid([], "type invalide (objet attendu)");
const TEXT = (...loc: (string | number)[]) => invalid(loc, "type invalide (texte attendu)");
const BOOLEAN = (field: string) => invalid([field], "type invalide (booléen attendu)");
const NUMBER = (field: string) => invalid([field], "type invalide (nombre attendu)");
const NOT_ALLOWED = (field: string) => issue("invalid_value", [field], "valeur non permise");

function storedConfig(): Record<string, Record<string, unknown>> {
  return JSON.parse(readFileSync(config.CONFIG_JSON_PATH, "utf-8")) as Record<
    string,
    Record<string, unknown>
  >;
}

describe("console metrics request forms", () => {
  it("integer query parameters: ASCII digits only, out-of-range text, absent", async () => {
    expect(
      await statuses([
        "/api/admin/stats-dynamic?layout=1",
        "/api/admin/stats-dynamic?layout=%2B1",
        "/api/admin/stats-dynamic?layout=%201",
        "/api/admin/stats-dynamic?layout=1.0",
        "/api/admin/stats-dynamic?layout=1_0",
        "/api/admin/stats-dynamic?layout=1&scope_hours=abc",
        "/api/admin/stats-dynamic?layout=1&scope_hours=",
        "/api/admin/stats-dynamic?layout=1&scope_hours=9007199254740993",
        "/api/admin/export-metrics?days=abc",
        "/api/admin/export-metrics?days=7&target=bogus",
        "/api/admin/report/daily/list?limit=abc",
        "/api/admin/report/daily/list?limit=%2B5",
        "/api/admin/report/daily?date=1999-01-01",
        "/api/admin/observability/tool-failures?hours=abc",
        "/api/admin/observability/tool-failures?status=bogus",
        "/api/admin/observability/tool-failures?status=",
        "/api/admin/observability/tool-summary?fresh=true",
        "/api/admin/observability/tool-summary?fresh=1",
        "/api/admin/observability/audit-recent?filter_user_id=abc",
        "/api/admin/observability/audit-recent?filter_user_id=",
      ]),
    ).toEqual({
      "/api/admin/stats-dynamic?layout=1": 200,
      "/api/admin/stats-dynamic?layout=%2B1": 422,
      "/api/admin/stats-dynamic?layout=%201": 422,
      "/api/admin/stats-dynamic?layout=1.0": 422,
      "/api/admin/stats-dynamic?layout=1_0": 422,
      "/api/admin/stats-dynamic?layout=1&scope_hours=abc": 422,
      "/api/admin/stats-dynamic?layout=1&scope_hours=": 422,
      "/api/admin/stats-dynamic?layout=1&scope_hours=9007199254740993": 422,
      "/api/admin/export-metrics?days=abc": 422,
      "/api/admin/export-metrics?days=7&target=bogus": 400,
      "/api/admin/report/daily/list?limit=abc": 422,
      "/api/admin/report/daily/list?limit=%2B5": 422,
      "/api/admin/report/daily?date=1999-01-01": 404,
      "/api/admin/observability/tool-failures?hours=abc": 422,
      "/api/admin/observability/tool-failures?status=bogus": 400,
      "/api/admin/observability/tool-failures?status=": 200,
      "/api/admin/observability/tool-summary?fresh=true": 422,
      "/api/admin/observability/tool-summary?fresh=1": 200,
      "/api/admin/observability/audit-recent?filter_user_id=abc": 422,
      "/api/admin/observability/audit-recent?filter_user_id=": 422,
    });
  });

  it("scrape token: body bytes and the action field", async () => {
    const got: Record<string, unknown> = {};
    for (const [name, payload] of Object.entries({
      ...BODY_FORMS,
      revoke: '{"action":"revoke"}',
      actionEmpty: '{"action":""}',
      actionNull: '{"action":null}',
      actionNumber: '{"action":5}',
      actionOther: '{"action":"other"}',
    })) {
      const [status, reply] = await send("POST", "/api/admin/metrics/scrape-token", payload);
      got[name] = status === 200 ? [200, (reply as { configured: boolean }).configured] : [status, reply];
    }
    expect(got).toEqual({
      absent: [200, true],
      empty: [200, true],
      null: NOT_OBJECT,
      emptyList: NOT_OBJECT,
      list: NOT_OBJECT,
      truncated: UNREADABLE,
      notUtf8: UNREADABLE,
      revoke: [200, false],
      actionEmpty: NOT_ALLOWED("action"),
      actionNull: NOT_ALLOWED("action"),
      actionNumber: NOT_ALLOWED("action"),
      actionOther: NOT_ALLOWED("action"),
    });
    expect(typeof storedConfig()["metrics"]?.["scrape_token"]).toBe("string");
  });

  it("purge: body bytes and fields", async () => {
    const target = (o: Record<string, unknown>) => JSON.stringify({ targets: ["usage_events"], ...o });
    const got: Record<string, unknown> = {};
    for (const [name, payload] of Object.entries({
      ...BODY_FORMS,
      targetsText: '{"targets":"usage_events"}',
      targetsEmpty: '{"targets":[]}',
      targetObject: '{"targets":[{}]}',
      targetUnknown: '{"targets":["x",5]}',
      dryRunDefault: target({}),
      dryRunZero: target({ dry_run: 0 }),
      dryRunText: target({ dry_run: "false" }),
      fromText: target({ from: "abc" }),
      fromNumericText: target({ from: "123" }),
      fromTrue: target({ from: true }),
      eventTypeNumber: JSON.stringify({ targets: ["metric_events"], event_types: [5] }),
    })) {
      const [status, reply] = await send("POST", "/api/admin/metrics/purge", payload);
      got[name] = status === 200 ? [200, (reply as { dry_run: boolean }).dry_run] : [status, reply];
    }
    expect(got).toEqual({
      absent: REQUIRED_BODY,
      empty: REQUIRED_BODY,
      null: NOT_OBJECT,
      emptyList: NOT_OBJECT,
      list: NOT_OBJECT,
      truncated: UNREADABLE,
      notUtf8: UNREADABLE,
      targetsText: invalid(["targets"], "type invalide (liste attendu)"),
      targetsEmpty: [400, { detail: "Aucune cible : précisez « targets »" }],
      targetObject: TEXT("targets", 0),
      targetUnknown: TEXT("targets", 1),
      dryRunDefault: [200, true],
      dryRunZero: BOOLEAN("dry_run"),
      dryRunText: BOOLEAN("dry_run"),
      fromText: NUMBER("from"),
      fromNumericText: NUMBER("from"),
      fromTrue: NUMBER("from"),
      eventTypeNumber: TEXT("event_types", 0),
    });
  });

  it("automatic daily report: body bytes and the enabled field", async () => {
    const got: Record<string, unknown> = {};
    for (const [name, payload] of Object.entries({
      ...BODY_FORMS,
      emptyObject: "{}",
      enabledTrue: '{"enabled":true}',
      enabledOne: '{"enabled":1}',
      enabledText: '{"enabled":"false"}',
      enabledNull: '{"enabled":null}',
    })) {
      const [status, reply] = await send("POST", "/api/admin/report/daily/auto", payload);
      got[name] = status === 200 ? [200, (reply as { enabled: boolean }).enabled] : [status, reply];
    }
    expect(got).toEqual({
      absent: REQUIRED_BODY,
      empty: REQUIRED_BODY,
      null: NOT_OBJECT,
      emptyList: NOT_OBJECT,
      list: NOT_OBJECT,
      truncated: UNREADABLE,
      notUtf8: UNREADABLE,
      emptyObject: [200, false],
      enabledTrue: [200, true],
      enabledOne: BOOLEAN("enabled"),
      enabledText: BOOLEAN("enabled"),
      enabledNull: BOOLEAN("enabled"),
    });
    expect(storedConfig()["maintenance"]?.["daily_digest_enabled"]).toBe(true);
  });
});
