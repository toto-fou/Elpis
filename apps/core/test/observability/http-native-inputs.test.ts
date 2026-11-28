// SPDX-License-Identifier: MIT
/** apps/core/test/observability/http-native-inputs.test.ts — the console metrics routes on the native HTTP layer: the keys the handlers read are in the contract schemas, each purge filter is read, failures are the 422 list the interface decodes. */
import {
  schemaCorpsJetonScrape,
  schemaCorpsPurgeMetriques,
  schemaCorpsRapportAuto,
  schemaErreur422,
} from "@elpis/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerCompte, demarrerCore } from "../contracts/aides";
import type { CoreDeTest } from "../contracts/aides";

let core: CoreDeTest;
let cookie = "";
const NOW = Date.now() / 1000;

beforeAll(async () => {
  core = await demarrerCore("admin");
  await creerCompte(core.base, "zoe", "mdp-de-zoe-1", 1);
  cookie = await core.connecter("zoe", "mdp-de-zoe-1");
  await core.base.run("INSERT INTO usage_events(ts, source, model) VALUES(?,?,?)", [NOW, "chat", "m"]);
  await core.base.run("INSERT INTO metric_events(event_type, value, created_at) VALUES(?,?,?)", [
    "rag_hit",
    1,
    NOW,
  ]);
});

afterAll(async () => {
  await core.fermer();
});

async function send(method: "GET" | "POST", url: string, payload?: string) {
  const r = await core.app.inject({
    method,
    url,
    headers: { cookie, ...(payload === undefined ? {} : { "content-type": "application/json" }) },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: r.statusCode, body: r.json<unknown>() };
}

async function counted(filters: Record<string, unknown>): Promise<unknown> {
  const r = await send(
    "POST",
    "/api/admin/metrics/purge",
    JSON.stringify({ targets: ["usage_events", "metric_events"], ...filters, extra: 1 }),
  );
  expect(r.status).toBe(200);
  return (r.body as { counted: unknown }).counted;
}

describe("console metrics routes on the native HTTP layer", () => {
  it("consumer keys: every key the handlers read is in the contract schemas", () => {
    expect(Object.keys(schemaCorpsJetonScrape.shape)).toEqual(["action"]);
    expect(Object.keys(schemaCorpsPurgeMetriques.shape)).toEqual(
      expect.arrayContaining(["targets", "dry_run", "from", "to", "event_types", "sources"]),
    );
    expect(Object.keys(schemaCorpsRapportAuto.shape)).toEqual(["enabled"]);
  });

  it("purge: each filter the interface sends is read; a dry run deletes nothing", async () => {
    expect(await counted({})).toEqual({ usage_events: 1, metric_events: 1 });
    expect(await counted({ dry_run: true, from: NOW + 60 })).toEqual({ usage_events: 0, metric_events: 0 });
    expect(await counted({ to: NOW - 60 })).toEqual({ usage_events: 0, metric_events: 0 });
    expect(await counted({ sources: ["webhook"], event_types: ["write_tps"] })).toEqual({
      usage_events: 0,
      metric_events: 0,
    });
    expect(await counted({ sources: ["chat"], event_types: ["rag_hit"], from: null, to: null })).toEqual({
      usage_events: 1,
      metric_events: 1,
    });
  });

  it("scrape token and automatic report: the field the interface sends is read", async () => {
    expect(await send("POST", "/api/admin/metrics/scrape-token", '{"action":"revoke","extra":1}')).toEqual({
      status: 200,
      body: { configured: false, token: null },
    });
    expect(await send("POST", "/api/admin/report/daily/auto", '{"enabled":true,"extra":1}')).toEqual({
      status: 200,
      body: { ok: true, enabled: true },
    });
  });

  it("a wrong-typed field is a 422 the interface decodes; unreadable bodies are the one 400", async () => {
    const r = await send("POST", "/api/admin/metrics/purge", '{"targets":["usage_events"],"dry_run":"no"}');
    expect(r.status).toBe(422);
    expect(schemaErreur422.safeParse(r.body).success).toBe(true);
    expect(r.body).toEqual({
      detail: [
        {
          type: "invalid_type",
          loc: ["body", "dry_run"],
          msg: "type invalide (booléen attendu)",
          input: null,
        },
      ],
    });
    for (const unreadable of ['{"targets":', '{"targets":NaN}', '{"targets":["\\ud800"]}'])
      expect(await send("POST", "/api/admin/metrics/purge", unreadable)).toEqual({
        status: 400,
        body: { detail: "Corps JSON invalide." },
      });
  });

  it("query forms: ASCII digits only, an unsafe integer is out of bounds", async () => {
    const query = (name: string, msg: string, type = "invalid_type") => ({
      status: 422,
      body: { detail: [{ type, loc: ["query", name], msg, input: null }] },
    });
    expect(await send("GET", "/api/admin/stats-dynamic?layout=1&scope_hours=%2B24")).toEqual(
      query("scope_hours", "type invalide (entier attendu)"),
    );
    expect(await send("GET", "/api/admin/observability/tool-summary?fresh=5.0")).toEqual(
      query("fresh", "type invalide (entier attendu)"),
    );
    expect(await send("GET", "/api/admin/report/daily/list?limit=9007199254740993")).toEqual(
      query("limit", "hors bornes", "too_big"),
    );
    expect((await send("GET", "/api/admin/stats-dynamic?layout=1&scope_hours=168")).status).toBe(200);
  });
});
