// SPDX-License-Identifier: MIT
/** apps/core/test/images/http-forms-characterization.test.ts — how the image gallery routes read their query and path parameters: each form and its status and reply. */
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerFamilleImages } from "../../src/images/routes";
import { appTest } from "../aides";

let t: BaseDeTest;
let app: FastifyInstance;

beforeAll(async () => {
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  app = await appTest({
    familles: [creerFamilleImages({ base: t.base })],
    gardes: {
      session: (req) => {
        req.utilisateur = { id: 1, username: "alice" };
      },
    },
  });
});

afterAll(async () => {
  await app.close();
  await t.fermer();
});

async function get(url: string, method: "GET" | "DELETE" = "GET"): Promise<unknown> {
  const r = await app.inject({ method, url });
  const reply: unknown = r.json();
  const detail = reply !== null && typeof reply === "object" && "detail" in reply ? reply.detail : undefined;
  return [
    r.statusCode,
    Array.isArray(detail)
      ? detail.map((d: { type: string; loc: unknown[] }) => [d.type, d.loc.join(".")])
      : reply,
  ];
}

describe("GET /api/images: query forms", () => {
  it("before, limit, chat_id", async () => {
    const rows: Record<string, string> = {};
    for (const v of ["1.5", "10", "-1", "1e3", " 1", "+1", ".5", "inf", "nan", "abc", ""])
      rows[`before=${v}`] = `before=${encodeURIComponent(v)}`;
    for (const v of ["5", "0", "-3", "5.0", " 5", "+5", "1_0", "abc", "", "9007199254740993"])
      rows[`limit=${v}`] = `limit=${encodeURIComponent(v)}`;
    for (const v of ["c1", "", "x".repeat(191), "x".repeat(192)])
      rows[`chat_id=${v.length}`] = `chat_id=${v}`;
    rows["repeated"] = "limit=abc&limit=5";
    const got: Record<string, unknown> = {};
    for (const [label, query] of Object.entries(rows)) got[label] = await get(`/api/images?${query}`);
    expect(got).toEqual({
      "before=1.5": [200, { items: [], next_before: null, total: 0, keep: 50 }],
      "before=10": [200, { items: [], next_before: null, total: 0, keep: 50 }],
      "before=-1": [200, { items: [], next_before: null, total: 0, keep: 50 }],
      "before=1e3": [200, { items: [], next_before: null, total: 0, keep: 50 }],
      "before= 1": [200, { items: [], next_before: null, total: 0, keep: 50 }],
      "before=+1": [200, { items: [], next_before: null, total: 0, keep: 50 }],
      "before=.5": [200, { items: [], next_before: null, total: 0, keep: 50 }],
      "before=inf": [400, { detail: "Curseur invalide." }],
      "before=nan": [400, { detail: "Curseur invalide." }],
      "before=abc": [422, [["float_parsing", "query.before"]]],
      "before=": [422, [["float_parsing", "query.before"]]],
      "limit=5": [200, { items: [], next_before: null, total: 0, keep: 50 }],
      "limit=0": [200, { items: [], next_before: null, total: 0, keep: 50 }],
      "limit=-3": [200, { items: [], next_before: null, total: 0, keep: 50 }],
      "limit=5.0": [200, { items: [], next_before: null, total: 0, keep: 50 }],
      "limit= 5": [200, { items: [], next_before: null, total: 0, keep: 50 }],
      "limit=+5": [200, { items: [], next_before: null, total: 0, keep: 50 }],
      "limit=1_0": [200, { items: [], next_before: null, total: 0, keep: 50 }],
      "limit=abc": [422, [["int_parsing", "query.limit"]]],
      "limit=": [422, [["int_parsing", "query.limit"]]],
      "limit=9007199254740993": [400, { detail: "Paramètre hors bornes." }],
      "chat_id=2": [200, { items: [], next_before: null, total: 0, keep: 50 }],
      "chat_id=0": [400, { detail: "Conversation invalide." }],
      "chat_id=191": [200, { items: [], next_before: null, total: 0, keep: 50 }],
      "chat_id=192": [400, { detail: "Conversation invalide." }],
      repeated: [200, { items: [], next_before: null, total: 0, keep: 50 }],
    });
  });

  it("thumb of an image file, and the path id", async () => {
    const got: Record<string, unknown> = {};
    for (const v of ["1", "0", "yes", "1.0", " 1", ""])
      got[`thumb=${v}`] = await get(`/api/images/abc?thumb=${v}`);
    got["delete"] = await get("/api/images/abc", "DELETE");
    expect(got).toEqual({
      "thumb=1": [404, { detail: "Image introuvable ou expirée." }],
      "thumb=0": [404, { detail: "Image introuvable ou expirée." }],
      "thumb=yes": [422, [["int_parsing", "query.thumb"]]],
      "thumb=1.0": [404, { detail: "Image introuvable ou expirée." }],
      "thumb= 1": [404, { detail: "Image introuvable ou expirée." }],
      "thumb=": [422, [["int_parsing", "query.thumb"]]],
      delete: [404, { detail: "Image introuvable ou expirée." }],
    });
  });
});
