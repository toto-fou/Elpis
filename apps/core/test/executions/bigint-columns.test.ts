// SPDX-License-Identifier: MIT
/** apps/core/test/executions/bigint-columns.test.ts — rows read for runs and LLM traffic reach a response with their integer columns as numbers. */
import type { Executeur } from "@elpis/db";
import { describe, expect, it } from "vitest";

import { getLlmCall, listLlmCalls } from "../../src/admin/trafic-llm";
import { liste, parCompte } from "../../src/admin/routes-runs";
import { timeline } from "../../src/executions/chronologie";
import { getRun } from "../../src/executions/registre";

/** An executor answering every read with the given rows, as PostgreSQL does for an integer beyond the safe range. */
function executorOf(rows: Record<string, unknown>[]): Executeur {
  const stub = {
    all: () => Promise.resolve(rows),
    get: () => Promise.resolve(rows[0]),
  };
  return stub as unknown as Executeur;
}

const RUN = {
  id: "chat-1",
  user_id: 3n,
  chat_id: "c1",
  kind: "chat",
  status: "ok",
  started_at: 10,
  ended_at: 12,
  tool_families: "{}",
  input_tokens: 7n,
};

describe("integer columns of a response", () => {
  it("a run row", async () => {
    const run = await getRun(executorOf([RUN]), "chat-1");
    expect(run).toMatchObject({ user_id: 3, input_tokens: 7 });
    expect(JSON.stringify(run)).toContain('"input_tokens":7');
  });

  it("the events of a timeline", async () => {
    const usage = { ts: 11, source: "chat", duration_ms: 500n, input_tokens: 9n };
    const run = await getRun(executorOf([RUN]), "chat-1");
    const out = await timeline(executorOf([usage]), { ...run, user_id: null });
    expect(() => JSON.stringify(out)).not.toThrow();
    expect(JSON.stringify(out)).toContain('"input_tokens":9');
  });

  it("LLM traffic rows", async () => {
    const call = { id: 5n, status: "ok", request_json: null, response_json: null };
    const lignes = await listLlmCalls(executorOf([call]), {
      user_id: null,
      model: null,
      status: null,
      chat_id: null,
      limit: 0,
    });
    expect(lignes).toEqual([{ id: 5, status: "ok", request_json: null, response_json: null }]);
    expect(await getLlmCall(executorOf([call]), 5)).toMatchObject({ id: 5 });
  });

  it("the admin run lists", async () => {
    const row = { user_id: 1n, username: "a", runs: 4n };
    expect(await parCompte(executorOf([row]), 24)).toEqual([{ user_id: 1, username: "a", runs: 4 }]);
    const filtre = { hours: 24, userId: null, kind: "", status: "", limit: 10 };
    expect(await liste(executorOf([row]), filtre)).toEqual([{ user_id: 1, username: "a", runs: 4 }]);
  });
});
