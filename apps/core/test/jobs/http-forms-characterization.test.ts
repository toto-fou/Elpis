// SPDX-License-Identifier: MIT
/** apps/core/test/jobs/http-forms-characterization.test.ts — how the jobs routes read their bodies and parameters (browser routes, `/api/internal/jobs*` of the tool host): each form, its status and reply, and what the service then receives. */
import "../moteur-environnement";

import { creerGardes, dependancesParDefaut, installerAuth } from "@elpis/auth";
import { surchargerConfig } from "@elpis/config";
import { creerIdentite, IDENTITY_HEADER, sign } from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { creerFamilleJobs } from "../../src/jobs/routes";
import { creerFamilleInterneJobs } from "../../src/jobs/routes-interne";
import { appTest } from "../aides";
import { creerBanc, creerChat } from "./aides";
import type { Banc } from "./aides";

const SVC = "jeton-de-service-des-jobs";
let b: Banc;
let internal: FastifyInstance;
let browser: FastifyInstance;
let restore: () => void;
/** The service methods the routes call; each spy calls through and records its arguments. */
const METHODS = [
  "enregistrer",
  "poserEtat",
  "marquerLivre",
  "recevoir",
  "liste",
  "arreterJobs",
  "poserReveil",
] as const;
let spies: { name: string; calls: () => unknown[][]; clear: () => void }[] = [];

beforeAll(async () => {
  restore = surchargerConfig({ LOCAL_MCP_TOKEN: SVC });
  b = await creerBanc();
  await creerChat(b, 1, "c1");
  spies = METHODS.map((name) => {
    const spy = vi.spyOn(b.service, name);
    return { name, calls: () => spy.mock.calls, clear: () => void spy.mockClear() };
  });
  const auth = { ...dependancesParDefaut(b.t.base, () => SVC) };
  internal = await appTest({
    familles: [creerFamilleInterneJobs({ auth, service: b.service })],
    gardes: creerGardes(auth),
    extensions: [(a) => installerAuth(a, auth)],
  });
  browser = await appTest({
    familles: [creerFamilleJobs({ service: b.service })],
    gardes: {
      session: (req) => {
        req.utilisateur = { id: 1, username: "alice" };
      },
    },
  });
});

afterAll(async () => {
  await internal.close();
  await browser.close();
  await b.fermer();
  restore();
});

/** Status, the reply (a 422 list as `[type, loc]` pairs), and the service calls the request made (account id left out). */
async function outcome(
  app: FastifyInstance,
  method: "GET" | "POST" | "PUT",
  url: string,
  body?: string,
): Promise<unknown> {
  for (const spy of spies) spy.clear();
  const r = await app.inject({
    method,
    url,
    headers: {
      authorization: `Bearer ${SVC}`,
      [IDENTITY_HEADER]: sign(creerIdentite({ user_id: 1, username: "alice" }), SVC),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { payload: body }),
  });
  let reply: unknown;
  try {
    reply = r.json();
  } catch {
    reply = r.body;
  }
  const detail = reply !== null && typeof reply === "object" && "detail" in reply ? reply.detail : undefined;
  const shown = Array.isArray(detail)
    ? detail.map((d: { type: string; loc: unknown[] }) => [d.type, d.loc.join(".")])
    : r.statusCode === 200
      ? "ok"
      : reply;
  const received = spies.flatMap((spy) => spy.calls().map((args) => [spy.name, ...args.slice(1)]));
  return [r.statusCode, shown, received];
}

async function table(
  app: FastifyInstance,
  rows: Record<string, [method: "GET" | "POST" | "PUT", url: string, body?: string]>,
) {
  const out: Record<string, unknown> = {};
  for (const [label, [method, url, body]] of Object.entries(rows))
    out[label] = await outcome(app, method, url, body);
  return out;
}

const REGISTER = {
  chat_id: "c1",
  call_id: "call-9",
  label: "serveur",
  command: "python -m http.server 8000",
  cwd: "app",
  wake_on: ["port:8000"],
  resume_note: "Query /health then stop it.",
  wake: true,
};
const withField = (field: string, raw: string): string =>
  JSON.stringify({ ...REGISTER, [field]: "§" }).replace('"§"', raw);

describe("POST /api/internal/jobs: body forms", () => {
  it("each form and what the service receives", async () => {
    const minimal = '{"chat_id":"c1","command":"ls"}';
    expect(
      await table(internal, {
        full: ["POST", "/api/internal/jobs", JSON.stringify({ ...REGISTER, extra: 1 })],
        minimal: ["POST", "/api/internal/jobs", minimal],
        absent: ["POST", "/api/internal/jobs"],
        null: ["POST", "/api/internal/jobs", "null"],
        list: ["POST", "/api/internal/jobs", "[1]"],
        invalid: ["POST", "/api/internal/jobs", "{"],
        noCommand: ["POST", "/api/internal/jobs", '{"chat_id":"c1"}'],
        emptyChat: ["POST", "/api/internal/jobs", withField("chat_id", '""')],
        chatNumber: ["POST", "/api/internal/jobs", withField("chat_id", "5")],
        wakeText: ["POST", "/api/internal/jobs", withField("wake", '"yes"')],
        wakeNumber: ["POST", "/api/internal/jobs", withField("wake", "0")],
        wakeNull: ["POST", "/api/internal/jobs", withField("wake", "null")],
        wakeOnText: ["POST", "/api/internal/jobs", withField("wake_on", '"exit"')],
        wakeOnEight: [
          "POST",
          "/api/internal/jobs",
          withField("wake_on", JSON.stringify(Array(8).fill("exit"))),
        ],
        wakeOnEmptyItem: ["POST", "/api/internal/jobs", withField("wake_on", '[""]')],
        noteTooLong: [
          "POST",
          "/api/internal/jobs",
          withField("resume_note", JSON.stringify("x".repeat(601))),
        ],
        noteAstral: [
          "POST",
          "/api/internal/jobs",
          withField("resume_note", JSON.stringify("😀".repeat(400))),
        ],
        commandNan: ["POST", "/api/internal/jobs", withField("label", "NaN")],
        textPlain: ["POST", "/api/internal/jobs", minimal],
      }),
    ).toEqual({
      full: [
        200,
        "ok",
        [
          [
            "enregistrer",
            {
              chat_id: "c1",
              call_id: "call-9",
              label: "serveur",
              command: "python -m http.server 8000",
              cwd: "app",
              wake_on: ["port:8000"],
              resume_note: "Query /health then stop it.",
              wake: true,
            },
            "",
          ],
        ],
      ],
      minimal: [
        200,
        "ok",
        [
          [
            "enregistrer",
            {
              chat_id: "c1",
              call_id: "",
              label: "",
              command: "ls",
              cwd: "",
              wake_on: [],
              resume_note: "",
              wake: true,
            },
            "",
          ],
        ],
      ],
      absent: [422, [["missing", "body"]], []],
      null: [422, [["missing", "body"]], []],
      list: [422, [["model_attributes_type", "body"]], []],
      invalid: [422, [["json_invalid", "body.1"]], []],
      noCommand: [422, [["missing", "body.command"]], []],
      emptyChat: [422, [["string_too_short", "body.chat_id"]], []],
      chatNumber: [422, [["string_type", "body.chat_id"]], []],
      wakeText: [
        200,
        "ok",
        [
          [
            "enregistrer",
            {
              chat_id: "c1",
              call_id: "call-9",
              label: "serveur",
              command: "python -m http.server 8000",
              cwd: "app",
              wake_on: ["port:8000"],
              resume_note: "Query /health then stop it.",
              wake: true,
            },
            "",
          ],
        ],
      ],
      wakeNumber: [
        200,
        "ok",
        [
          [
            "enregistrer",
            {
              chat_id: "c1",
              call_id: "call-9",
              label: "serveur",
              command: "python -m http.server 8000",
              cwd: "app",
              wake_on: ["port:8000"],
              resume_note: "Query /health then stop it.",
              wake: false,
            },
            "",
          ],
        ],
      ],
      wakeNull: [422, [["bool_type", "body.wake"]], []],
      wakeOnText: [422, [["list_type", "body.wake_on"]], []],
      wakeOnEight: [422, [["too_long", "body.wake_on"]], []],
      wakeOnEmptyItem: [422, [["string_too_short", "body.wake_on.0"]], []],
      noteTooLong: [422, [["string_too_long", "body.resume_note"]], []],
      noteAstral: [
        200,
        "ok",
        [
          [
            "enregistrer",
            {
              chat_id: "c1",
              call_id: "call-9",
              label: "serveur",
              command: "python -m http.server 8000",
              cwd: "app",
              wake_on: ["port:8000"],
              resume_note:
                "😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀",
              wake: true,
            },
            "",
          ],
        ],
      ],
      commandNan: [500, "Internal Server Error", []],
      textPlain: [
        200,
        "ok",
        [
          [
            "enregistrer",
            {
              chat_id: "c1",
              call_id: "",
              label: "",
              command: "ls",
              cwd: "",
              wake_on: [],
              resume_note: "",
              wake: true,
            },
            "",
          ],
        ],
      ],
    });
  });
});

describe("POST /api/internal/jobs/{state,delivered,events}: body forms", () => {
  it("each form and what the service receives", async () => {
    expect(
      await table(internal, {
        stateOk: ["POST", "/api/internal/jobs/state", '{"job_id":"j-1","state":"running","pid":99,"x":1}'],
        stateFailed: ["POST", "/api/internal/jobs/state", '{"job_id":"j-1","state":"failed","error":"boom"}'],
        stateOther: ["POST", "/api/internal/jobs/state", '{"job_id":"j-1","state":"done"}'],
        statePidText: ["POST", "/api/internal/jobs/state", '{"job_id":"j-1","state":"running","pid":"99"}'],
        statePidFloat: ["POST", "/api/internal/jobs/state", '{"job_id":"j-1","state":"running","pid":99.0}'],
        statePidNull: ["POST", "/api/internal/jobs/state", '{"job_id":"j-1","state":"running","pid":null}'],
        statePidHuge: [
          "POST",
          "/api/internal/jobs/state",
          '{"job_id":"j-1","state":"running","pid":9007199254740993}',
        ],
        stateLongId: ["POST", "/api/internal/jobs/state", `{"job_id":"${"j".repeat(33)}","state":"running"}`],
        stateAbsent: ["POST", "/api/internal/jobs/state"],
        deliveredOk: ["POST", "/api/internal/jobs/delivered", '{"job_id":"j-1"}'],
        deliveredEmpty: ["POST", "/api/internal/jobs/delivered", '{"job_id":""}'],
        deliveredNumber: ["POST", "/api/internal/jobs/delivered", '{"job_id":1}'],
        eventsOk: ["POST", "/api/internal/jobs/events", '{"events":[{"seq":1,"ts":1.0}],"last_seq":1}'],
        eventsNoSeq: ["POST", "/api/internal/jobs/events", '{"events":[]}'],
        eventsSeqText: ["POST", "/api/internal/jobs/events", '{"events":[],"last_seq":"3"}'],
        eventsSeqNegative: ["POST", "/api/internal/jobs/events", '{"events":[],"last_seq":-1}'],
        eventsNotList: ["POST", "/api/internal/jobs/events", '{"events":{}}'],
        eventsTooMany: ["POST", "/api/internal/jobs/events", JSON.stringify({ events: Array(501).fill({}) })],
        eventsMissing: ["POST", "/api/internal/jobs/events", '{"last_seq":0}'],
        listOk: ["GET", "/api/internal/jobs?chat_id=c1"],
        listAll: ["GET", "/api/internal/jobs"],
        listLong: ["GET", `/api/internal/jobs?chat_id=${"c".repeat(201)}`],
      }),
    ).toEqual({
      stateOk: [200, "ok", [["poserEtat", "j-1", "running", 99, ""]]],
      stateFailed: [200, "ok", [["poserEtat", "j-1", "failed", null, "boom"]]],
      stateOther: [422, [["literal_error", "body.state"]], []],
      statePidText: [200, "ok", [["poserEtat", "j-1", "running", 99, ""]]],
      statePidFloat: [200, "ok", [["poserEtat", "j-1", "running", 99, ""]]],
      statePidNull: [200, "ok", [["poserEtat", "j-1", "running", null, ""]]],
      statePidHuge: [400, { detail: "Paramètre hors bornes." }, []],
      stateLongId: [422, [["string_too_long", "body.job_id"]], []],
      stateAbsent: [422, [["missing", "body"]], []],
      deliveredOk: [200, "ok", [["marquerLivre", "j-1"]]],
      deliveredEmpty: [422, [["string_too_short", "body.job_id"]], []],
      deliveredNumber: [422, [["string_type", "body.job_id"]], []],
      eventsOk: [200, "ok", [["recevoir", [{ seq: 1, ts: 1 }], 1]]],
      eventsNoSeq: [200, "ok", [["recevoir", [], 0]]],
      eventsSeqText: [200, "ok", [["recevoir", [], 3]]],
      eventsSeqNegative: [422, [["greater_than_equal", "body.last_seq"]], []],
      eventsNotList: [422, [["list_type", "body.events"]], []],
      eventsTooMany: [422, [["too_long", "body.events"]], []],
      eventsMissing: [422, [["missing", "body.events"]], []],
      listOk: [200, "ok", []],
      listAll: [200, "ok", []],
      listLong: [422, [["string_too_long", "query.chat_id"]], []],
    });
  });
});

describe("browser jobs routes: body and parameter forms", () => {
  it("list, stop, wake", async () => {
    expect(
      await table(browser, {
        listChat: ["GET", "/api/jobs?chat_id=c1"],
        listAll: ["GET", "/api/jobs?scope=all"],
        listNone: ["GET", "/api/jobs"],
        listLong: ["GET", `/api/jobs?chat_id=${"c".repeat(201)}`],
        stopIds: ["POST", "/api/jobs/stop", '{"ids":["j-1"],"x":1}'],
        stopChat: ["POST", "/api/jobs/stop", '{"chat_id":"c1"}'],
        stopAll: ["POST", "/api/jobs/stop", '{"all":true,"chat_id":"c1"}'],
        stopNulls: ["POST", "/api/jobs/stop", '{"ids":null,"chat_id":null,"all":true}'],
        stopNothing: ["POST", "/api/jobs/stop", "{}"],
        stopAllText: ["POST", "/api/jobs/stop", '{"all":"yes"}'],
        stopIdsText: ["POST", "/api/jobs/stop", '{"ids":"j-1"}'],
        stopIdNumber: ["POST", "/api/jobs/stop", '{"ids":[1]}'],
        stopChatNumber: ["POST", "/api/jobs/stop", '{"chat_id":5}'],
        stopList: ["POST", "/api/jobs/stop", "[1]"],
        stopAbsent: ["POST", "/api/jobs/stop"],
        stopInvalid: ["POST", "/api/jobs/stop", "{"],
        wakeOk: ["PUT", "/api/saved/chats/c1/wake", '{"wake_disabled":true}'],
        wakeNumber: ["PUT", "/api/saved/chats/c1/wake", '{"wake_disabled":1}'],
        wakeMissing: ["PUT", "/api/saved/chats/c1/wake", "{}"],
        wakeAbsent: ["PUT", "/api/saved/chats/c1/wake"],
        wakeUnknown: ["PUT", "/api/saved/chats/nope/wake", '{"wake_disabled":false}'],
        wakeLongId: ["PUT", `/api/saved/chats/${"c".repeat(201)}/wake`, '{"wake_disabled":false}'],
        composing: ["POST", "/api/chat/c1/composing"],
      }),
    ).toEqual({
      listChat: [200, "ok", [["liste", "c1"]]],
      listAll: [200, "ok", [["liste", null]]],
      listNone: [400, { detail: "chat_id ou scope=all requis" }, []],
      listLong: [422, [["string_too_long", "query.chat_id"]], []],
      stopIds: [200, "ok", [["arreterJobs", { ids: ["j-1"], tous: false }]]],
      stopChat: [200, "ok", [["arreterJobs", { chatId: "c1", tous: false }]]],
      stopAll: [200, "ok", [["arreterJobs", { tous: true }]]],
      stopNulls: [200, "ok", [["arreterJobs", { tous: true }]]],
      stopNothing: [400, { detail: "ids, chat_id ou all requis" }, []],
      stopAllText: [400, { detail: "ids, chat_id ou all requis" }, []],
      stopIdsText: [422, { detail: "ids doit être une liste d'identifiants" }, []],
      stopIdNumber: [422, { detail: "ids doit être une liste d'identifiants" }, []],
      stopChatNumber: [422, { detail: "chat_id doit être un texte" }, []],
      stopList: [422, { detail: "corps JSON objet attendu" }, []],
      stopAbsent: [400, { detail: "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)" }, []],
      stopInvalid: [
        400,
        {
          detail:
            "Corps JSON invalide : Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
        },
        [],
      ],
      wakeOk: [200, "ok", [["poserReveil", "c1", true]]],
      wakeNumber: [422, { detail: "wake_disabled doit être un booléen" }, []],
      wakeMissing: [422, { detail: "wake_disabled doit être un booléen" }, []],
      wakeAbsent: [400, { detail: "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)" }, []],
      wakeUnknown: [404, { detail: "chat not found" }, [["poserReveil", "nope", false]]],
      wakeLongId: [422, [["string_too_long", "path.chat_id"]], []],
      composing: [200, "ok", []],
    });
  });
});
