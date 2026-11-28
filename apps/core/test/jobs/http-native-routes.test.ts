// SPDX-License-Identifier: MIT
/** apps/core/test/jobs/http-native-routes.test.ts — the jobs write routes on the native HTTP layer: the keys each handler reads are in its body schema, a wrong-typed field is the 422 the interface decodes, an unreadable body is the one 400. */
import "../moteur-environnement";

import { creerGardes, dependancesParDefaut, installerAuth } from "@elpis/auth";
import { surchargerConfig } from "@elpis/config";
import { schemaCorpsArretJobs, schemaCorpsReveilChat, schemaErreur422 } from "@elpis/contracts";
import { creerIdentite, IDENTITY_HEADER, sign } from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerFamilleJobs } from "../../src/jobs/routes";
import { creerFamilleInterneJobs } from "../../src/jobs/routes-interne";
import { appTest } from "../aides";
import { creerBanc, creerChat } from "./aides";
import type { Banc } from "./aides";

const SVC = "jeton-de-service-des-jobs";
let b: Banc;
let app: FastifyInstance;
let restore: () => void;

beforeAll(async () => {
  restore = surchargerConfig({ LOCAL_MCP_TOKEN: SVC });
  b = await creerBanc();
  await creerChat(b, 1, "c1");
  const auth = { ...dependancesParDefaut(b.t.base, () => SVC) };
  const gardes = creerGardes(auth);
  app = await appTest({
    familles: [
      creerFamilleInterneJobs({ auth, service: b.service }),
      creerFamilleJobs({ service: b.service }),
    ],
    gardes: {
      ...gardes,
      session: (req) => {
        req.utilisateur = { id: 1, username: "alice" };
      },
    },
    extensions: [(a) => installerAuth(a, auth)],
  });
});

afterAll(async () => {
  await app.close();
  await b.fermer();
  restore();
});

async function send(method: "POST" | "PUT", url: string, payload?: string) {
  const r = await app.inject({
    method,
    url,
    headers: {
      authorization: `Bearer ${SVC}`,
      [IDENTITY_HEADER]: sign(creerIdentite({ user_id: 1, username: "alice" }), SVC),
      ...(payload === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: r.statusCode, json: r.json<unknown>() };
}

/** A write route, one field sent with the wrong type, and the 422 item it gives. */
const WRONG: Readonly<Record<string, [method: "POST" | "PUT", url: string, body: string, item: unknown]>> = {
  stop: [
    "POST",
    "/api/jobs/stop",
    '{"all":"yes"}',
    { type: "invalid_type", loc: ["body", "all"], msg: "type invalide (booléen attendu)", input: null },
  ],
  wake: [
    "PUT",
    "/api/saved/chats/c1/wake",
    '{"wake_disabled":1}',
    {
      type: "invalid_type",
      loc: ["body", "wake_disabled"],
      msg: "type invalide (booléen attendu)",
      input: null,
    },
  ],
  register: [
    "POST",
    "/api/internal/jobs",
    '{"chat_id":"c1","command":"ls","wake":"yes"}',
    { type: "invalid_type", loc: ["body", "wake"], msg: "type invalide (booléen attendu)", input: null },
  ],
  state: [
    "POST",
    "/api/internal/jobs/state",
    '{"job_id":"j-1","state":"running","pid":"99"}',
    { type: "invalid_type", loc: ["body", "pid"], msg: "type invalide (nombre attendu)", input: null },
  ],
  delivered: [
    "POST",
    "/api/internal/jobs/delivered",
    '{"job_id":1}',
    { type: "invalid_type", loc: ["body", "job_id"], msg: "type invalide (texte attendu)", input: null },
  ],
  events: [
    "POST",
    "/api/internal/jobs/events",
    '{"events":[],"last_seq":"3"}',
    { type: "invalid_type", loc: ["body", "last_seq"], msg: "type invalide (nombre attendu)", input: null },
  ],
};

describe("jobs write routes on the native HTTP layer", () => {
  it("consumer keys: every key the browser handlers read is in their contract body", () => {
    expect(Object.keys(schemaCorpsArretJobs.shape)).toEqual(
      expect.arrayContaining(["ids", "chat_id", "all"]),
    );
    expect(Object.keys(schemaCorpsReveilChat.shape)).toEqual(expect.arrayContaining(["wake_disabled"]));
  });

  it("a wrong-typed field is a 422 the interface decodes, with the French message and no input echoed", async () => {
    for (const [name, [method, url, body, item]] of Object.entries(WRONG)) {
      const r = await send(method, url, body);
      expect(r.status, name).toBe(422);
      expect(schemaErreur422.safeParse(r.json).success, name).toBe(true);
      expect(r.json, name).toEqual({ detail: [item] });
    }
  });

  it("an unreadable body is the one 400; an absent one is required", async () => {
    for (const [name, [method, url]] of Object.entries(WRONG)) {
      for (const unreadable of ['{"x":', '{"x":NaN}', '{"x":"\\ud800"}'])
        expect(await send(method, url, unreadable), `${name} ${unreadable}`).toEqual({
          status: 400,
          json: { detail: "Corps JSON invalide." },
        });
      expect(await send(method, url), name).toEqual({
        status: 422,
        json: { detail: [{ type: "invalid_type", loc: ["body"], msg: "champ requis", input: null }] },
      });
    }
  });
});
