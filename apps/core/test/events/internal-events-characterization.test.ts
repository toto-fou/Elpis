// SPDX-License-Identifier: MIT
/** apps/core/test/events/internal-events-characterization.test.ts — how `POST /api/internal/events` reads its body: each form, its status and reply, and what main then does (broadcast, streams closed for an account). */
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { CanalInterne } from "../../src/events/canal";
import { EmpreinteDemarrage } from "../../src/events/redemarrage";
import { familleEvenements } from "../../src/events/routes";
import { SystemEvents } from "../../src/events/systeme";
import { appTest, journalMuet } from "../aides";
import { SOURCE_TEST } from "./aides";

const systemEvents = new SystemEvents();
/** What main did: `broadcast` messages, `close` calls of an account's terminals (uid, sid). */
const effects: unknown[] = [];
let app: FastifyInstance;

beforeAll(async () => {
  vi.spyOn(systemEvents, "broadcast").mockImplementation(
    (message) => void effects.push(["broadcast", message]),
  );
  const famille = familleEvenements({
    systemEvents,
    identite: () => ({ uid: 1, staff: false }),
    arret: new AbortController().signal,
    journal: journalMuet,
    main: {
      canal: new CanalInterne(),
      empreinte: new EmpreinteDemarrage(SOURCE_TEST),
      cibles: {
        systemEvents,
        fermerTerminaux: (uid, sid) => {
          effects.push(["close", uid, sid ?? null]);
          return 0;
        },
        arreterExecutions: (uid) => {
          effects.push(["stop", uid]);
          return 0;
        },
      },
    },
  });
  app = await appTest({
    familles: [famille],
    gardes: { interne: () => undefined, session: () => undefined },
  });
});

afterAll(async () => {
  await app.close();
});

async function post(body?: string): Promise<unknown> {
  effects.length = 0;
  const r = await app.inject({
    method: "POST",
    url: "/api/internal/events",
    headers: body === undefined ? {} : { "content-type": "application/json" },
    ...(body === undefined ? {} : { payload: body }),
  });
  return [r.statusCode, r.json(), [...effects]];
}

describe("POST /api/internal/events: body forms", () => {
  it("envelope forms", async () => {
    const rows: Record<string, string | undefined> = {
      absent: undefined,
      invalid: '{"type":',
      null: "null",
      list: "[1]",
      noType: '{"uid":1}',
      emptyType: '{"type":""}',
      typeNumber: '{"type":5}',
      refused: '{"type":"chat_delta"}',
      restart: '{"type":"restart","pending":["llama.ip"],"x":1}',
      restartNan: '{"type":"restart","v":NaN}',
      modelRefresh: '{"type":"model_cache_refresh"}',
      notificationBad: '{"type":"notification","data":{"user_id":"1"}}',
      notification: '{"type":"notification","data":{"user_id":2,"kind":"k","unread":1}}',
    };
    const got: Record<string, unknown> = {};
    for (const [label, body] of Object.entries(rows)) got[label] = await post(body);
    expect(got).toEqual({
      absent: [400, { detail: "Événement invalide : champ « type » requis." }, []],
      invalid: [400, { detail: "Corps JSON invalide." }, []],
      null: [400, { detail: "Événement invalide : champ « type » requis." }, []],
      list: [400, { detail: "Événement invalide : champ « type » requis." }, []],
      noType: [400, { detail: "Événement invalide : champ « type » requis." }, []],
      emptyType: [400, { detail: "Événement invalide : champ « type » requis." }, []],
      typeNumber: [400, { detail: "Événement invalide : champ « type » requis." }, []],
      refused: [400, { detail: "Type d'événement refusé sur ce canal : chat_delta" }, []],
      restart: [200, { ok: true }, [["broadcast", { type: "restart", pending: ["llama.ip"], x: 1 }]]],
      restartNan: [400, { detail: "Corps JSON invalide." }, []],
      modelRefresh: [200, { ok: true }, []],
      notificationBad: [400, { detail: "Événement invalide : notification mal formée." }, []],
      notification: [
        200,
        { ok: true },
        [["broadcast", { type: "notification", data: { user_id: 2, kind: "k", unread: 1 } }]],
      ],
    });
  });

  it("the account id of a revocation or a suspension", async () => {
    const got: Record<string, unknown> = {};
    for (const type of ["session_revoked", "account_suspended"])
      for (const uid of ["5", '"5"', '" 5"', '"abc"', "5.5", "-1", "null", "true", "9007199254740993", "[5]"])
        got[`${type} uid=${uid}`] = await post(`{"type":"${type}","uid":${uid}}`);
    got["session_revoked no uid"] = await post('{"type":"session_revoked"}');
    got["session_revoked sid"] = await post('{"type":"session_revoked","uid":5,"sid":"s1"}');
    got["session_revoked sid number"] = await post('{"type":"session_revoked","uid":5,"sid":7}');
    expect(got).toEqual({
      "session_revoked uid=5": [200, { ok: true }, [["close", 5, null]]],
      'session_revoked uid="5"': [400, { detail: "Événement invalide : champ « uid » entier attendu." }, []],
      'session_revoked uid=" 5"': [400, { detail: "Événement invalide : champ « uid » entier attendu." }, []],
      'session_revoked uid="abc"': [
        400,
        { detail: "Événement invalide : champ « uid » entier attendu." },
        [],
      ],
      "session_revoked uid=5.5": [400, { detail: "Événement invalide : champ « uid » entier attendu." }, []],
      "session_revoked uid=-1": [200, { ok: true }, [["close", -1, null]]],
      "session_revoked uid=null": [200, { ok: true }, [["close", null, null]]],
      "session_revoked uid=true": [400, { detail: "Événement invalide : champ « uid » entier attendu." }, []],
      "session_revoked uid=9007199254740993": [
        400,
        { detail: "Événement invalide : champ « uid » entier attendu." },
        [],
      ],
      "session_revoked uid=[5]": [400, { detail: "Événement invalide : champ « uid » entier attendu." }, []],
      "account_suspended uid=5": [
        200,
        { ok: true },
        [
          ["close", 5, null],
          ["stop", 5],
        ],
      ],
      'account_suspended uid="5"': [
        400,
        { detail: "Événement invalide : champ « uid » entier attendu." },
        [],
      ],
      'account_suspended uid=" 5"': [
        400,
        { detail: "Événement invalide : champ « uid » entier attendu." },
        [],
      ],
      'account_suspended uid="abc"': [
        400,
        { detail: "Événement invalide : champ « uid » entier attendu." },
        [],
      ],
      "account_suspended uid=5.5": [
        400,
        { detail: "Événement invalide : champ « uid » entier attendu." },
        [],
      ],
      "account_suspended uid=-1": [
        200,
        { ok: true },
        [
          ["close", -1, null],
          ["stop", -1],
        ],
      ],
      "account_suspended uid=null": [200, { ok: true }, [["close", null, null]]],
      "account_suspended uid=true": [
        400,
        { detail: "Événement invalide : champ « uid » entier attendu." },
        [],
      ],
      "account_suspended uid=9007199254740993": [
        400,
        { detail: "Événement invalide : champ « uid » entier attendu." },
        [],
      ],
      "account_suspended uid=[5]": [
        400,
        { detail: "Événement invalide : champ « uid » entier attendu." },
        [],
      ],
      "session_revoked no uid": [200, { ok: true }, [["close", null, null]]],
      "session_revoked sid": [200, { ok: true }, [["close", 5, "s1"]]],
      "session_revoked sid number": [200, { ok: true }, [["close", 5, null]]],
    });
  });
});
