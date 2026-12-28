// SPDX-License-Identifier: MIT
/** apps/core/test/contracts/garde-console.test.ts — the GET routes of the console that write a trace refuse a request from another site, or without the header of the console, before any work and any trace. */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { configureAudit, forgetAuditConfiguration } from "@elpis/security";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerCompte, demarrerCore } from "./aides";
import type { CoreDeTest } from "./aides";

let core: CoreDeTest;
let cookie = "";
let audit = "";
let folder = "";

const HEADER = { "x-elpis-console": "1" };
const ROUTES = [
  { url: "/api/admin/export-metrics?target=usage_events", action: "admin.metrics.export" },
  { url: "/api/admin/runs/chat-a1/export", action: "admin.runs.export" },
  { url: "/api/admin/llm-traffic/1", action: "admin.llm_traffic.read" },
] as const;

/** Actions written, except `auth.forbidden`, which every 403 writes. */
const actions = (): string[] =>
  readdirSync(audit)
    .filter((f) => f.endsWith(".jsonl"))
    .flatMap((f) => readFileSync(join(audit, f), "utf8").split("\n").filter(Boolean))
    .map((l) => String((JSON.parse(l) as Record<string, unknown>)["action"]))
    .filter((a) => a !== "auth.forbidden");

const read = (url: string, headers: Record<string, string>) =>
  core.app.inject({ method: "GET", url, headers: { cookie, ...headers } });

beforeAll(async () => {
  core = await demarrerCore("admin");
  folder = mkdtempSync(join(tmpdir(), "elpis-console-guard-"));
  audit = join(folder, "audit");
  forgetAuditConfiguration();
  configureAudit({ service: "admin", auditDir: audit, hmacKeyPath: join(folder, "missing") });
  const uid = await creerCompte(core.base, "zoe", "password-of-zoe", 1);
  cookie = await core.connecter("zoe", "password-of-zoe");
  await core.base.run(
    "INSERT INTO runs(id, kind, user_id, chat_id, parent_id, model, engine, started_at, ended_at, status, input_tokens, tool_families) " +
      "VALUES ('chat-a1', 'chat', ?, 'c1', '', 'm', 'builtin', 1700000000, 1700000010, 'ok', 1000, '{}')",
    [uid],
  );
  await core.base.run(
    "INSERT INTO llm_calls(ts, req_id, user_id, chat_id, model, path, status, finish_reason, prompt_tokens, completion_tokens, duration_ms, n_messages, n_tool_calls, request_json, response_json) " +
      "VALUES (1700000000, 'r1', 1, 'c1', 'm', '/v1/chat/completions', 'ok', 'stop', 10, 5, 800, 2, 0, '{}', '{}')",
  );
});

afterAll(async () => {
  await core.fermer();
  forgetAuditConfiguration();
  rmSync(folder, { recursive: true, force: true });
});

describe("reads of the console that leave a trace", () => {
  for (const { url, action } of ROUTES)
    it(`${url.split("?")[0]}: refused without the header or from another site, without a trace; traced with it`, async () => {
      const before = actions();
      for (const headers of [
        {} as Record<string, string>,
        { "x-elpis-console": "0" },
        { ...HEADER, origin: "http://other.example", host: "elpis.lan" },
      ]) {
        const r = await read(url, headers);
        expect([url, r.statusCode]).toEqual([url, 403]);
        expect(r.json<{ detail: string }>().detail).toMatch(/^Read refused/u);
      }
      // The session is not even read for the page of another site.
      expect((await read(url, { ...HEADER, "sec-fetch-site": "cross-site" })).statusCode).toBe(401);
      expect(actions()).toEqual(before);
      expect((await read(url, HEADER)).statusCode).toBe(200);
      expect(actions()).toEqual([...before, action]);
    });

  it("archive of the backup: refused without the header, reached with it (none is ready: 404)", async () => {
    const url = "/api/admin/backup/job/archive";
    expect((await read(url, {})).statusCode).toBe(403);
    expect((await read(url, { ...HEADER, "sec-fetch-site": "cross-site" })).statusCode).toBe(401);
    expect((await read(url, HEADER)).statusCode).toBe(404);
  });
});
