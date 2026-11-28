// SPDX-License-Identifier: MIT
/** apps/core/test/llm/providers/characterization-llama-control.test.ts — reading of llama-server control replies (live stream lookup, end of reasoning) and of stream error events today, one form at a time. */
import "../environnement-fournisseurs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { nativeJsonSpelling } from "../../vecteurs-moteur";
import { FauxServeur } from "../faux-serveur";
import { moteurFrais, urlLlama } from "../moteur-frais";
import type { Moteur } from "../moteur-frais";

let m: Moteur;
let server: FauxServeur;

beforeAll(async () => {
  server = await FauxServeur.demarrer();
  m = await moteurFrais(urlLlama("http://127.0.0.1:1"));
});

afterAll(async () => {
  await m.fermer();
  await server.arreter();
});

function reply(route: string, status: number, body: string): void {
  server.route(route, (_q, rep) => {
    rep.writeHead(status, { "content-type": "application/json" });
    rep.end(body);
  });
}

/** Lookup reply → the live streams kept, as `[conversation id, row]` pairs. */
const LOOKUP: readonly [string, number, string, unknown[]][] = [
  [
    "rows",
    200,
    '[{"conversation_id": "c1", "total_bytes": 10, "is_done": false}]',
    [["c1", { conversation_id: "c1", total_bytes: 10, is_done: false }]],
  ],
  [
    "row with keys the reader ignores",
    200,
    '[{"conversation_id": "c1", "bytes": 10, "x": [1]}]',
    [["c1", { conversation_id: "c1", bytes: 10, x: [1] }]],
  ],
  [
    "counts as text",
    200,
    '[{"conversation_id": "c1", "total_bytes": "10", "is_done": "yes"}]',
    [["c1", { conversation_id: "c1", total_bytes: "10", is_done: "yes" }]],
  ],
  ["id empty", 200, '[{"conversation_id": ""}]', []],
  ["id null", 200, '[{"conversation_id": null}]', []],
  ["id absent", 200, '[{"total_bytes": 3}]', []],
  ["id a number", 200, '[{"conversation_id": 5}]', []],
  ["id true", 200, '[{"conversation_id": true}]', []],
  ["id an object", 200, '[{"conversation_id": {"a": 1}}]', []],
  [
    "the same id twice",
    200,
    '[{"conversation_id": "c1", "n": 1}, {"conversation_id": "c1", "n": 2}]',
    [["c1", { conversation_id: "c1", n: 2 }]],
  ],
  [
    "rows that are not objects",
    200,
    '["x", 5, null, [1], {"conversation_id": "c2"}]',
    [["c2", { conversation_id: "c2" }]],
  ],
  ["body an object", 200, '{"conversation_id": "c1"}', []],
  ["body an empty object", 200, "{}", []],
  ["body a text", 200, '"c1"', []],
  ["body a number", 200, "5", []],
  ["body null", 200, "null", []],
  ["body an empty list", 200, "[]", []],
  ["body not JSON", 200, "pas du json", []],
  ["status 404", 404, '[{"conversation_id": "c1"}]', []],
  ["status 500", 500, '[{"conversation_id": "c1"}]', []],
];

/** End-of-reasoning reply → whether the engine acknowledged it. */
const END_REASONING: readonly [string, number, string, boolean][] = [
  ["success true", 200, '{"success": true}', true],
  ["success false", 200, '{"success": false}', false],
  ["success absent", 200, "{}", false],
  ["success null", 200, '{"success": null}', false],
  ["success 1", 200, '{"success": 1}', false],
  ["success 0", 200, '{"success": 0}', false],
  ["success a text", 200, '{"success": "yes"}', false],
  ["success the text false", 200, '{"success": "false"}', false],
  ["success an empty text", 200, '{"success": ""}', false],
  ["success a list", 200, '{"success": [1]}', false],
  ["body a list", 200, '[{"success": true}]', false],
  ["body an empty list", 200, "[]", false],
  ["body a text", 200, '"ok"', false],
  ["body null", 200, "null", false],
  ["body true", 200, "true", false],
  ["body not JSON", 200, "ok", false],
  ["status 500 with success", 500, '{"success": true}', false],
  ["status 204", 204, "", false],
];

const PREFIX = "erreur du fournisseur en cours de flux";

/** Error event value → status, message text after the prefix, body of the provider error. */
const STREAM_ERRORS: readonly [string, unknown, number, string, string][] = [
  ["message an object", { message: { a: 1 } }, 500, '{"a":1}', '{"error": {"message": {"a": 1}}}'],
  ["message a number", { message: 5 }, 500, "5", '{"error": {"message": 5}}'],
  ["message true", { message: true }, 500, "true", '{"error": {"message": true}}'],
  [
    "message empty, type text",
    { message: "", type: "t" },
    500,
    "t",
    '{"error": {"message": "", "type": "t"}}',
  ],
  ["type a number", { type: 5 }, 500, "5", '{"error": {"type": 5}}'],
  ["type a list", { type: ["x"] }, 500, '["x"]', '{"error": {"type": ["x"]}}'],
  ["code a fraction", { code: 429.5 }, 500, "erreur de flux", '{"error": {"code": 429.5}}'],
  [
    "code in Arabic-Indic digits",
    { code: "\u0664\u0662\u0669" },
    500,
    "erreur de flux",
    '{"error": {"code": "\u0664\u0662\u0669"}}',
  ],
  ["code a superscript digit", { code: "\u00b2" }, 500, "erreur de flux", '{"error": {"code": "\u00b2"}}'],
  ["code text with a leading space", { code: " 429" }, 500, "erreur de flux", '{"error": {"code": " 429"}}'],
  ["code text with a sign", { code: "+429" }, 500, "erreur de flux", '{"error": {"code": "+429"}}'],
  ["code text in exponent form", { code: "4e2" }, 500, "erreur de flux", '{"error": {"code": "4e2"}}'],
  ["code negative", { code: -429 }, 500, "erreur de flux", '{"error": {"code": -429}}'],
  ["code below 400", { code: 399 }, 500, "erreur de flux", '{"error": {"code": 399}}'],
  ["code text above 599", { code: "600" }, 500, "erreur de flux", '{"error": {"code": "600"}}'],
  [
    "code a 400-digit text",
    { code: `1${"0".repeat(400)}` },
    500,
    "erreur de flux",
    `{"error": {"code": "1${"0".repeat(400)}"}}`,
  ],
  [
    "every field null",
    { code: null, type: null, message: null },
    500,
    "erreur de flux",
    '{"error": {"code": null, "type": null, "message": null}}',
  ],
  [
    "code an error type",
    { code: "rate_limit_exceeded" },
    429,
    "erreur de flux",
    '{"error": {"code": "rate_limit_exceeded"}}',
  ],
  [
    "code and type disagree",
    { code: 503, type: "rate_limit_error" },
    503,
    "rate_limit_error",
    '{"error": {"code": 503, "type": "rate_limit_error"}}',
  ],
  ["a list", [1, 2], 500, "[1,2]", '{"error": {"message": "[1,2]"}}'],
  ["true", true, 500, "true", '{"error": {"message": "true"}}'],
  ["an empty object", {}, 500, "erreur de flux", '{"error": {}}'],
];

describe("llama-server control replies today", () => {
  for (const [name, status, body, kept] of LOOKUP)
    it(`stream lookup: ${name}`, async () => {
      reply("POST /v1/streams/lookup", status, body);
      const client = new m.client.ClientHttp();
      try {
        const live = await m.flux.lookupStreams(client, server.url, ["c1", "c2"], "q");
        expect([...live.entries()]).toEqual(kept);
      } finally {
        await client.aclose();
      }
    });

  for (const [name, status, body, acknowledged] of END_REASONING)
    it(`end of reasoning: ${name}`, async () => {
      reply("POST /v1/chat/completions/control", status, body);
      const client = new m.client.ClientHttp();
      try {
        expect(await m.flux.endReasoning(client, server.url, "cmpl-1", "q")).toBe(acknowledged);
      } finally {
        await client.aclose();
      }
    });
});

describe("stream error events today", () => {
  for (const [name, event, status, text, body] of STREAM_ERRORS)
    it(name, () => {
      const error = m.llamacpp.sseError(structuredClone(event));
      expect({
        status: error.response.statusCode,
        message: error.message,
        body: nativeJsonSpelling(error.response.text),
      }).toEqual({
        status,
        message: `${PREFIX} (${status}) : ${text}`,
        body: nativeJsonSpelling(body),
      });
    });
});
