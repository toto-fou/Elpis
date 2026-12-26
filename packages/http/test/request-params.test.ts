// SPDX-License-Identifier: MIT
/** packages/http/test/request-params.test.ts — `parseParams`: defaults, bounds, decoding, unknown keys, and one 422 for path and query together. */
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { boolParam, intParam, numberParam, parseParams, textParam } from "../src";
import { get, probeApp, route } from "./http-matrix";

let app: FastifyInstance;

beforeAll(async () => {
  app = await probeApp([
    route("GET", "/items/:id", (req) => {
      const { path, query } = parseParams(req, {
        path: { id: intParam({ min: 1 }) },
        query: {
          hours: intParam({ min: 1, max: 720 }).default(24),
          q: textParam({ max: 5 }).default(""),
          fresh: boolParam().default(false),
          before: numberParam().optional(),
        },
      });
      return { seen: JSON.stringify({ path, query, minusZero: Object.is(query.before, -0) }) };
    }),
  ]);
});

afterAll(async () => {
  await app.close();
});

describe("parseParams", () => {
  it("absent query keys take their default or stay undefined; unknown keys are ignored", async () => {
    expect(await get(app, "/items/3?other=1&__proto__=x&constructor=y")).toBe(
      '200 {"path":{"id":3},"query":{"hours":24,"q":"","fresh":false},"minusZero":false}',
    );
  });

  it("reads percent-encoded and plus-encoded text and the last of a repeated key", async () => {
    expect(await get(app, "/items/3?q=a%20b+c&hours=2&hours=5&fresh=YES&before=1.5e3")).toBe(
      '200 {"path":{"id":3},"query":{"hours":5,"q":"a b c","fresh":true,"before":1500},"minusZero":false}',
    );
  });

  it("applies the bounds of numbers and of text length", async () => {
    expect(await get(app, "/items/3?hours=0&q=abcdef", true)).toBe(
      '422 too_small@query.hours "out of bounds" too_big@query.q "out of bounds"',
    );
    expect(await get(app, "/items/3?hours=721", true)).toBe('422 too_big@query.hours "out of bounds"');
  });

  it("lists path and query failures in one 422, path first", async () => {
    expect(await get(app, "/items/0?hours=x&fresh=maybe&before=inf", true)).toBe(
      "422 " +
        [
          'too_small@path.id "out of bounds"',
          'invalid_type@query.hours "invalid type (integer expected)"',
          'invalid_type@query.fresh "invalid type (boolean expected)"',
          'invalid_type@query.before "invalid type (number expected)"',
        ].join(" "),
    );
  });

  it("reads -0 as 0 and an integer with leading zeros as its value", async () => {
    expect(await get(app, "/items/007?hours=-0", true)).toBe('422 too_small@query.hours "out of bounds"');
    expect(await get(app, "/items/007?before=-0")).toBe(
      '200 {"path":{"id":7},"query":{"hours":24,"q":"","fresh":false,"before":0},"minusZero":false}',
    );
  });
});
