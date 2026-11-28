// SPDX-License-Identifier: MIT
/** apps/core/test/events/revocation-sender.test.ts — the only sender of revocations to main, end to end: the admin process posts the account id as a JSON integer and main closes that account's streams. */
import type { AddressInfo } from "node:net";

import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CycleDeVie } from "../../src/cycle";
import { brancherEvenements } from "../../src/events/branchement";
import type { Evenements } from "../../src/events/branchement";
import { journalMuet } from "../aides";
import { appAuthentifiee, environnementAuth, SOURCE_TEST } from "./aides";
import type { EnvAuth } from "./aides";

let env: EnvAuth;
let main: FastifyInstance;
let admin: Evenements;
/** What main did for each event it received: terminals closed (uid, sid), executions stopped (uid). */
const closed: unknown[] = [];
/** The bodies the admin process posted to main. */
const posted: string[] = [];

beforeAll(async () => {
  env = await environnementAuth();
  const evtMain = brancherEvenements({
    mode: "main",
    cycle: new CycleDeVie(journalMuet),
    auth: env.dep,
    redemarrage: SOURCE_TEST,
    journal: journalMuet,
    pingMs: 60_000,
    fermerTerminaux: (uid, sid) => {
      closed.push(["close", uid, sid ?? null]);
      return 0;
    },
    arreterExecutions: (uid) => {
      closed.push(["stop", uid]);
      return 0;
    },
  });
  main = (await appAuthentifiee("main", evtMain.famille, env.dep)).app;
  await main.listen({ port: 0, host: "127.0.0.1" });
  const url = `http://127.0.0.1:${(main.server.address() as AddressInfo).port}`;
  admin = brancherEvenements({
    mode: "admin",
    cycle: new CycleDeVie(journalMuet),
    auth: env.dep,
    journal: journalMuet,
    pingMs: 60_000,
    canal: {
      url,
      delaisEssaiSuspensionMs: [],
      fetch: async (input, init) => {
        if (typeof init?.body === "string") posted.push(init.body);
        return fetch(input, init);
      },
    },
  });
});

afterAll(async () => {
  await main.close();
  await env.t.fermer();
});

describe("revocations sent by the admin process", () => {
  it("revoking and suspending an account: the id travels as a JSON integer and main closes that account", async () => {
    await admin.revoquer(2);
    await admin.revoquer(2, "s1");
    expect((await admin.suspendre(3)).propage).toBe(true);
    const events = posted.map((body): unknown => JSON.parse(body));
    expect(
      events.map((e) =>
        e !== null && typeof e === "object"
          ? [Reflect.get(e, "type"), Reflect.get(e, "uid"), Reflect.get(e, "sid")]
          : e,
      ),
    ).toEqual([
      ["session_revoked", 2, undefined],
      ["session_revoked", 2, "s1"],
      ["account_suspended", 3, undefined],
    ]);
    expect(posted.every((body) => /"uid":[0-9]+[,}]/.test(body))).toBe(true);
    expect(closed).toEqual([
      ["close", 2, null],
      ["close", 2, "s1"],
      ["close", 3, null],
      ["stop", 3],
    ]);
  });
});
