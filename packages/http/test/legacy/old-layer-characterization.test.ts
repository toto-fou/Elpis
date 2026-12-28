// SPDX-License-Identifier: MIT
/** packages/http/test/legacy/old-layer-characterization.test.ts — what a returned value and `reponseJsonPy` give for the matrix of reply forms. */
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe as group, expect, it } from "vitest";

import { parametreChemin } from "../../src";
import { reponseJsonPy } from "../../src/legacy";
import { probeApp, REPLY_FORMS, route } from "../http-matrix";

let app: FastifyInstance;

beforeAll(async () => {
  app = await probeApp([
    route("GET", "/reply/:name", (req) => REPLY_FORMS[parametreChemin(req, "name")]?.()),
    route("GET", "/reply-py/:name", (req, rep) =>
      reponseJsonPy(rep, REPLY_FORMS[parametreChemin(req, "name")]?.()),
    ),
  ]);
});

afterAll(async () => {
  await app.close();
});

group("old HTTP layer: replies", () => {
  it("a returned value (the app's serializer) and reponseJsonPy, per payload", async () => {
    const table: Record<string, string[]> = {};
    for (const name of Object.keys(REPLY_FORMS)) {
      const direct = await app.inject({ method: "GET", url: `/reply/${encodeURIComponent(name)}` });
      const python = await app.inject({ method: "GET", url: `/reply-py/${encodeURIComponent(name)}` });
      table[name] = [`${direct.statusCode} ${direct.body}`, `${python.statusCode} ${python.body}`];
    }
    expect(table).toEqual(EXPECTED_REPLIES);
  });
});

const EXPECTED_REPLIES: Record<string, string[]> = {
  plain: ['200 {"a":1,"s":"é"}', '200 {"a":1,"s":"é"}'],
  NaN: ['200 {"x":null}', "500 Internal Server Error"],
  Infinity: ['200 {"x":[null]}', "500 Internal Server Error"],
  "lone surrogate": ['200 {"x":"\\ud800"}', "500 Internal Server Error"],
  bigint: ["500 Internal Server Error", '200 {"x":10}'],
  "float wrapper 1.0": ['200 {"x":1.0}', '200 {"x":1.0}'],
  "-0": ['200 {"x":0}', '200 {"x":0}'],
};
