// SPDX-License-Identifier: MIT
/** apps/core/test/turn/stale-page.test.ts — a page on a chat that went on without it (another tab or device, connection cut during an answer): its turn is refused before anything is written, a page up to date or a turn sent again after a lost answer goes through. */
import "../moteur-environnement";

import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { creerFamilleChat, ouvrirTour } from "../../src/chat/routes";
import { getChat, upsertChat } from "../../src/chat/stockage";
import { reclamerVerrou, viderAdmissionPourTests } from "../../src/turn/admission";
import { viderEtatPourTests } from "../../src/turn/etat";
import { reglerExecutionPourTests } from "../../src/turn/execution";
import { reglerJournalPourTests } from "../../src/turn/journal-run";
import { appTest } from "../aides";

type Message = Record<string, unknown>;

const [R1, R2, R3] = ["1", "2", "3"].map((d) => d.repeat(16)) as [string, string, string];
const user = (content: string): Message => ({ role: "user", content });
/** What a page knows: the end of the answer seen, or its question only. */
const seen = (...ids: string[]) => Object.fromEntries(ids.map((id) => [`chat-${id}`, true]));
const asked = (id: string) => ({ [`chat-${id}`]: false });

let t: BaseDeTest;
let app: FastifyInstance;
let folder = "";

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "elpis-stale-page-"));
  chmodSync(folder, 0o700);
  reglerJournalPourTests({ dossier: join(folder, "runs"), balayage: false });
  t = ouvrirBaseDeTest("sqlite");
  await initDb(t.base);
  for (const name of ["alice", "bob"])
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES(?, 's', 'h', 0, 0)",
      [name],
    );
  app = await appTest({
    familles: [creerFamilleChat({ base: t.base })],
    gardes: {
      session: async (req) => {
        req.utilisateur = { id: 1, username: "alice" };
      },
    },
  });
  answers();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await app.close();
  await t.fermer();
  reglerExecutionPourTests(null);
  reglerJournalPourTests(null);
  viderEtatPourTests();
  viderAdmissionPourTests();
  rmSync(folder, { recursive: true, force: true });
});

function answers(loop: () => Promise<[string, unknown[], Message]> = async () => ["ok", [], {}]): void {
  reglerExecutionPourTests({
    etatFile: async () => ({ kind: "ready" }),
    contexteModele: async () => 0,
    boucle: loop as never,
    titre: async () => null,
  });
}

const send = (run_id: string, known_runs: object | undefined, messages: Message[], more: object = {}) =>
  app.inject({
    method: "POST",
    url: "/api/chat-saved-stream3",
    payload: { chat_id: "c", resumable: true, run_id, known_runs, messages, ...more },
  });
const stored = async (): Promise<Message[]> => (await getChat(t.base, 1, "c"))!.messages as Message[];
const texts = async (): Promise<unknown[]> => (await stored()).map((m) => m["content"]);
const REFUSED = [409, { detail: "chat_changed" }];

describe("a page the chat went on without", () => {
  it("is refused and nothing is written; once up to date it goes on from both exchanges", async () => {
    expect((await send(R1, {}, [user("from tab A")])).statusCode).toBe(200);
    const late = await send(R2, {}, [user("from tab B")]);
    expect([late.statusCode, late.json()]).toEqual(REFUSED);
    expect(await texts()).toEqual(["from tab A", "ok"]);
    const again = await send(R2, seen(R1), [...(await stored()), user("from tab B")]);
    expect(again.statusCode).toBe(200);
    expect(await texts()).toEqual(["from tab A", "ok", "from tab B", "ok"]);
  });

  it("is refused when it misses an exchange before the last one", async () => {
    await send(R1, {}, [user("q1")]);
    await send(R2, seen(R1), [...(await stored()), user("q2")]);
    expect((await send(R3, seen(R2), [user("q3")])).statusCode).toBe(409);
    expect(await texts()).toEqual(["q1", "ok", "q2", "ok"]);
  });

  it("is refused when it has the question and not the end of its answer (connection cut)", async () => {
    await send(R1, {}, [user("q1")]);
    expect((await send(R2, asked(R1), [user("q1"), user("q2")])).statusCode).toBe(409);
    expect(await texts()).toEqual(["q1", "ok"]);
  });

  it("is refused when it misses what another page added to an answer with Continue", async () => {
    await send(R1, {}, [user("q")]);
    const thread = await stored();
    expect((await send(R2, seen(R1), thread, { is_continue: true })).statusCode).toBe(200);
    expect((await stored()).at(-1)).toMatchObject({ content: "okok", run_ids: [`chat-${R1}`, `chat-${R2}`] });
    expect((await send(R3, seen(R1), [...thread, user("q2")])).statusCode).toBe(409);
  });

  it("may edit or regenerate a message it has seen answered", async () => {
    await send(R1, {}, [user("q")]);
    expect((await send(R2, seen(R1), [user("edited")])).statusCode).toBe(200);
    expect(await texts()).toEqual(["edited", "ok"]);
  });

  it("is not looked for without the runs it knows (API client), nor in a chat older than run ids", async () => {
    await send(R1, {}, [user("q")]);
    expect((await send(R2, undefined, [user("client")])).statusCode).toBe(200);
    await upsertChat(t.base, 1, "c", "T", [user("old"), { role: "assistant", content: "old" }], 500);
    expect((await send(R3, {}, [user("q")])).statusCode).toBe(200);
  });

  it("is told to try again when the chat cannot be read; an API client goes on as before", async () => {
    await send(R1, {}, [user("q")]);
    const get = t.base.get.bind(t.base);
    vi.spyOn(t.base, "get").mockImplementation(((sql: string, p: never) =>
      sql.includes("messages_json") ? Promise.reject(new Error("locked")) : get(sql, p)) as never);
    expect((await send(R2, seen(R1), [user("q2")])).statusCode).toBe(503);
    expect((await send(R3, undefined, [user("client")])).statusCode).toBe(200);
  });
});

describe("the run id of the page", () => {
  it("is carried by the question from its first write and by the answer", async () => {
    let during: Message[] = [];
    answers(async () => {
      during = await stored();
      return ["ok", [], {}];
    });
    await send(R1, {}, [user("q")]);
    expect(during).toEqual([{ role: "user", content: "q", run_ids: [`chat-${R1}`] }]);
    expect((await stored()).map((m) => m["run_ids"])).toEqual([[`chat-${R1}`], [`chat-${R1}`]]);
  });

  it("sent again after a lost answer: refused once answered, replayed when the server stopped before any answer", async () => {
    await send(R1, asked(R1), [user("q")]);
    const answered = await send(R1, asked(R1), [user("q")]);
    expect([answered.statusCode, answered.json()]).toEqual(REFUSED);
    await upsertChat(t.base, 1, "c", "T", [{ ...user("q"), run_ids: [`chat-${R1}`] }], 500);
    expect((await send(R1, asked(R1), [user("q")])).statusCode).toBe(200);
    expect(await texts()).toEqual(["q", "ok"]);
  });

  it("already used by a run the thread does not hold: refused, its record untouched; malformed: 400", async () => {
    await t.base.run(
      "INSERT INTO runs(id, kind, user_id, chat_id, started_at, status) VALUES(?, 'chat', 2, 'other', 1, 'done')",
      [`chat-${R1}`],
    );
    const taken = await send(R1, {}, [user("q")]);
    expect([taken.statusCode, taken.json()]).toEqual(REFUSED);
    expect(await t.base.all("SELECT user_id, chat_id, status FROM runs")).toEqual([
      { user_id: 2, chat_id: "other", status: "done" },
    ]);
    await upsertChat(t.base, 1, "c", "T", [{ ...user("q"), run_ids: [`chat-${R1}`] }], 500);
    expect((await send(R1, asked(R1), [user("q")])).statusCode).toBe(409);
    expect((await send("../../x", {}, [user("q")])).statusCode).toBe(400);
    expect((await send(R2, { [`chat-${R1}`]: "yes" }, [user("q")])).statusCode).toBe(400);
  });

  it("a wake-up opened by the server has neither: never refused", async () => {
    await send(R1, {}, [user("q")]);
    const turn = { chat_id: "c", messages: [user("wake")] };
    const opened = await ouvrirTour({ base: t.base }, 1, turn, { wake: {}, depth: 1 } as never);
    expect(opened.plan.origin).toBe("job_wake");
    reclamerVerrou(1, "c");
  });
});
