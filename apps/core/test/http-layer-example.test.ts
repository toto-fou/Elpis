// SPDX-License-Identifier: MIT
/** apps/core/test/http-layer-example.test.ts — a route written on the native HTTP layer (PUT /api/prompt-templates/:template_id, contract body), and the tests each converted route gets. */
import { schemaCorpsModelePrompt, schemaErreur422 } from "@elpis/contracts";
import { creerAppHttp, intParam, Journal, parseBody, parseParams } from "@elpis/http";
import type { DefinitionRoute } from "@elpis/http";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Every body key the handler reads (the store's `updateTemplate` reads these three). */
const KEYS_READ = ["name", "content", "title"] as const;

const seen: unknown[] = [];

/** The converted route: params and body parsed first, then the handler works on typed values only. */
const UPDATE_TEMPLATE: DefinitionRoute<"main", "public"> = {
  methode: "PUT",
  chemin: "/api/prompt-templates/:template_id",
  processus: ["main"],
  acces: "public",
  traiter: (req) => {
    const { template_id } = parseParams(req, { path: { template_id: intParam() } }).path;
    const body = parseBody(req, schemaCorpsModelePrompt);
    seen.push({ template_id, name: body.name, content: body.content, title: body.title });
    return { ok: true };
  },
};

let app: FastifyInstance;

beforeAll(async () => {
  app = await creerAppHttp<"main", "public">({
    mode: "main",
    journal: new Journal({ niveau: "silent", sortie: () => undefined }),
    familles: [{ nom: "example", routes: [UPDATE_TEMPLATE] }],
  });
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  seen.length = 0;
});

async function put(url: string, payload: string) {
  return app.inject({ method: "PUT", url, payload, headers: { "content-type": "application/json" } });
}

describe("a route on the native HTTP layer", () => {
  it("consumer keys: every key the handler reads is in the contract schema", () => {
    expect(Object.keys(schemaCorpsModelePrompt.shape)).toEqual(expect.arrayContaining([...KEYS_READ]));
  });

  it("every field the interface sends reaches the handler; an unknown key is dropped", async () => {
    const res = await put(
      "/api/prompt-templates/7",
      JSON.stringify({ name: "resume", content: "Résume : {{x}}", title: "Résumé", extra: 1 }),
    );
    expect(res.statusCode).toBe(200);
    expect(seen).toEqual([{ template_id: 7, name: "resume", content: "Résume : {{x}}", title: "Résumé" }]);
  });

  it("a wrong-typed field is a 422 the interface decodes, with the French message and no input echoed", async () => {
    const res = await put("/api/prompt-templates/7", JSON.stringify({ name: 5, content: "secret" }));
    expect(res.statusCode).toBe(422);
    expect(schemaErreur422.safeParse(res.json()).success).toBe(true);
    expect(res.json()).toEqual({
      detail: [
        { type: "invalid_type", loc: ["body", "name"], msg: "invalid type (text expected)", input: null },
      ],
    });
    expect(seen).toEqual([]);
  });

  it("an absent body is 'champ requis'; an unreadable one is the one 400", async () => {
    const absent = await put("/api/prompt-templates/7", "");
    expect(absent.statusCode).toBe(422);
    expect(absent.json()).toEqual({
      detail: [{ type: "invalid_type", loc: ["body"], msg: "field required", input: null }],
    });
    for (const unreadable of ['{"name":', '{"name":NaN}', '{"name":"\\ud800","content":""}']) {
      const res = await put("/api/prompt-templates/7", unreadable);
      expect([res.statusCode, res.json()]).toEqual([400, { detail: "Invalid JSON body." }]);
    }
  });

  it("path forms: ASCII digits only, an unsafe integer is out of bounds, the body is not read", async () => {
    const body = JSON.stringify({ name: "a", content: "b" });
    const outcomes: Record<string, unknown> = {};
    for (const id of ["abc", "5.0", "%2B5", "9007199254740993"]) {
      outcomes[id] = (await put(`/api/prompt-templates/${id}`, body)).json();
    }
    expect(outcomes).toEqual({
      abc: {
        detail: [
          {
            type: "invalid_type",
            loc: ["path", "template_id"],
            msg: "invalid type (integer expected)",
            input: null,
          },
        ],
      },
      "5.0": {
        detail: [
          {
            type: "invalid_type",
            loc: ["path", "template_id"],
            msg: "invalid type (integer expected)",
            input: null,
          },
        ],
      },
      "%2B5": {
        detail: [
          {
            type: "invalid_type",
            loc: ["path", "template_id"],
            msg: "invalid type (integer expected)",
            input: null,
          },
        ],
      },
      "9007199254740993": {
        detail: [{ type: "too_big", loc: ["path", "template_id"], msg: "out of bounds", input: null }],
      },
    });
    expect(seen).toEqual([]);
  });
});
