// SPDX-License-Identifier: MIT
/** apps/core/test/llm/characterization-llm-rest.test.ts — Retry-After headers, stored engine policies and connector rows as the engine code reads them: each form with its outcome. */
import "./environnement-fournisseurs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { moteurFrais } from "./moteur-frais";
import type { Moteur } from "./moteur-frais";

type Rows<T = unknown> = [unknown, T][];

let m: Moteur;

beforeAll(async () => {
  m = await moteurFrais();
});

afterAll(async () => {
  await m.fermer();
});

function failure(headers: Record<string, string>) {
  const request = { method: "POST", url: "http://moteur.invalid/v1/chat/completions" };
  const response = new m.client.ReponseHttp({ statusCode: 429, request, text: "", headers });
  return new m.client.HTTPStatusError("HTTP 429", { request, response });
}

// prettier-ignore
const RETRY_AFTER: Rows<number | null> = [
  ["5", 5], ["  5  ", 5], ["5.5", 5.5], [".5", 0.5], ["5.", 5], ["1e2", 60], ["+5", 5], ["0", 0],
  ["-5", null], ["-inf", null], ["nan", null], ["NaN", null], ["inf", null], ["Infinity", null], ["1e400", null],
  ["1_0", null], ["0x10", null], ["abc", null], ["", null], ["1,5", null], ["5 10", null],
];

// prettier-ignore
const RETRY_AFTER_MS: Rows<number | null> = [
  ["1500", 1.5], ["500.5", 0.5005], ["1e3", 1], ["-500", null], ["nan", null], ["inf", null], ["1_0", null],
  ["abc", null], [" ", null], ["", null], ["999999", 60],
];

// prettier-ignore
const BOTH_HEADERS: [Record<string, string>, number | null][] = [
  [{ "retry-after-ms": "500", "retry-after": "5" }, 0.5],
  [{ "retry-after-ms": "abc", "retry-after": "5" }, 5],
  [{ "retry-after-ms": "nan", "retry-after": "5" }, 5],
  [{ "retry-after-ms": " ", "retry-after": "7" }, 7],
  [{ "retry-after-ms": "-1", "retry-after": "7" }, 7],
];

describe("Retry-After and retry-after-ms", () => {
  it("each header alone, then both", () => {
    for (const [text, seconds] of RETRY_AFTER)
      expect(m.reprises.retryAfterSeconds(failure({ "retry-after": String(text) })), String(text)).toBe(
        seconds,
      );
    for (const [text, seconds] of RETRY_AFTER_MS)
      expect(m.reprises.retryAfterSeconds(failure({ "retry-after-ms": String(text) })), String(text)).toBe(
        seconds,
      );
    for (const [headers, seconds] of BOTH_HEADERS)
      expect(m.reprises.retryAfterSeconds(failure(headers)), JSON.stringify(headers)).toBe(seconds);
  });

  it("no header, no delay; an error that is not an HTTP failure has none", () => {
    expect(m.reprises.retryAfterSeconds(failure({}))).toBeNull();
    expect(m.reprises.retryAfterSeconds(new Error("x"))).toBeNull();
  });
});

// prettier-ignore
const MANAGE_FLAG: Rows<boolean | null> = [
  [null, null], [undefined, null], [0, false], [1, true], [2, true], [-1, true], [NaN, false], [true, true],
  [false, false], [0n, false], [3n, true], ["0", false], ["1", false], ["", false], ["x", false], [[], false],
  [[1], false], [{}, false], [{ a: 1 }, false],
];

describe("stored engine policy: can_manage_models", () => {
  it("each stored form", async () => {
    const { decodeRow } = await import("../../src/llm/acces-moteurs");
    for (const [raw, flag] of MANAGE_FLAG)
      expect(decodeRow(null, raw).can_manage_models, String(raw)).toBe(flag);
  });
});

interface Row {
  enabled?: unknown;
  key_error?: unknown;
}

function row(extra: Row): Record<string, unknown> {
  return {
    scope: "shared",
    provider_type: "llamacpp",
    wire: "openai",
    base_url: "http://h:1/v1",
    api_key: "k",
    default_model: "m",
    ...extra,
  };
}

/** What the target resolution makes of a connector row: the target, or the reason the engine is unavailable. */
async function resolveRow(line: unknown): Promise<unknown> {
  m.ports.installerConnecteurs({
    getSecretForUser: () => Promise.resolve(line as never),
    bumpLastUsed: () => Promise.resolve(),
    getMeta: () => Promise.resolve(null),
    allowedProviderTypes: () => ["llamacpp"],
  });
  try {
    const t = await m.cible.resolveLlmTarget(5, 1, null, { strict: true, touch: false });
    return { providerType: t.providerType, model: t.model, baseUrl: t.baseUrl, connectorId: t.connectorId };
  } catch (e) {
    return { unavailable: e instanceof m.cible.EngineUnavailable ? e.reason : String(e) };
  }
}

const SERVED = { providerType: "llamacpp", model: "m", baseUrl: "http://h:1/v1", connectorId: 1 };

// prettier-ignore
const ENABLED: Rows = [
  [undefined, SERVED], [true, SERVED], [1, SERVED], [2, SERVED], [NaN, SERVED],
  [false, { unavailable: "disabled" }], [0, { unavailable: "disabled" }], [null, { unavailable: "disabled" }],
];

// prettier-ignore
const KEY_ERROR: Rows = [
  [undefined, SERVED], [null, SERVED], ["", SERVED], ["unreadable", { unavailable: "key" }],
];

describe("connector row resolved to a target", () => {
  it("enabled and key_error forms", async () => {
    for (const [enabled, outcome] of ENABLED)
      expect(await resolveRow(row({ enabled })), `enabled ${String(enabled)}`).toEqual(outcome);
    for (const [keyError, outcome] of KEY_ERROR)
      expect(await resolveRow(row({ key_error: keyError })), `key_error ${String(keyError)}`).toEqual(
        outcome,
      );
  });

  it("no row, an empty row", async () => {
    expect(await resolveRow(null)).toEqual({ unavailable: "missing" });
    expect(await resolveRow({})).toEqual({ providerType: "generic", model: "", baseUrl: "", connectorId: 1 });
  });
});
