// SPDX-License-Identifier: MIT
/** apps/core/test/ops/drain.test.ts — stop of the process with replies in progress: they finish, no new one opens, those left at the ceiling are stopped and what they wrote is saved. */
import "../moteur-environnement";

import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { creerFamilleChat } from "../../src/chat/routes";
import { getChat } from "../../src/chat/stockage";
import { planApprovals } from "../../src/loop/approvals";
import { installApprovals } from "../../src/loop/ports";
import { drainReplies } from "../../src/ops/drain";
import { viderAdmissionPourTests } from "../../src/turn/admission";
import { getActiveChatTask, viderEtatPourTests } from "../../src/turn/etat";
import { reglerExecutionPourTests } from "../../src/turn/execution";
import { reglerJournalPourTests } from "../../src/turn/journal-run";
import { appTest, journalMuet } from "../aides";
import { installDefaultApprovals } from "../loop/approval-state";

type Message = Record<string, unknown>;
type Loop = (o: { onEvent(e: Message): Promise<void>; signal: AbortSignal }) => Promise<unknown>;

let t: BaseDeTest;
let app: FastifyInstance;
let folder = "";
let finish: () => void = () => undefined;
let waiting = false;

beforeEach(async () => {
  waiting = false;
  folder = mkdtempSync(join(tmpdir(), "elpis-drain-"));
  chmodSync(folder, 0o700);
  reglerJournalPourTests({ dossier: join(folder, "runs"), balayage: false });
  t = ouvrirBaseDeTest("sqlite");
  await initDb(t.base);
  await t.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES('alice', 's', 'h', 0, 0)",
  );
  app = await appTest({
    familles: [creerFamilleChat({ base: t.base })],
    gardes: {
      session: async (req) => {
        req.utilisateur = { id: 1, username: "alice" };
      },
    },
  });
  // A reply that writes its first word, then waits for `finish`, or for the end of its turn.
  const loop: Loop = async ({ onEvent, signal }) => {
    await onEvent({ type: "content_token", text: "Once" });
    await new Promise<void>((ok, ko) => {
      finish = ok;
      waiting = true;
      signal.addEventListener("abort", () => ko(signal.reason as Error), { once: true });
    });
    return ["Once upon a time", [], {}];
  };
  reglerExecutionPourTests({
    etatFile: async () => ({ kind: "ready" }),
    contexteModele: async () => 0,
    boucle: loop as never,
    titre: async () => null,
  });
});

afterEach(async () => {
  installApprovals(null);
  await app.close();
  await t.fermer();
  reglerExecutionPourTests(null);
  reglerJournalPourTests(null);
  viderEtatPourTests();
  viderAdmissionPourTests();
  rmSync(folder, { recursive: true, force: true });
});

const send = (chat: string) =>
  app.inject({
    method: "POST",
    url: "/api/chat-saved-stream3",
    payload: { chat_id: chat, resumable: true, messages: [{ role: "user", content: "q" }] },
  });
const answer = async (chat: string): Promise<Message | undefined> =>
  ((await getChat(t.base, 1, chat))?.messages as Message[] | undefined)?.[1];
/** Starts a reply in chat `c` and waits for its first word; `response` ends with it. */
async function start(): Promise<{ response: ReturnType<typeof send> }> {
  const response = send("c");
  await vi.waitFor(() => expect(waiting).toBe(true));
  return { response };
}

it("lets the reply in progress finish; a new one is refused until the restart", async () => {
  const { response } = await start();
  let drained = false;
  const announce = vi.fn();
  const drain = drainReplies(journalMuet, announce).then(() => (drained = true));
  expect(announce.mock.calls).toEqual([
    [{ type: "restart_notice", at: expect.closeTo(Date.now() / 1000 + 120, 0) }],
  ]);
  const late = await send("other");
  expect([late.statusCode, late.json()]).toEqual([503, { detail: "server_restarting" }]);
  expect(await getChat(t.base, 1, "other")).toBeNull();
  expect(drained).toBe(false);
  finish();
  await drain;
  expect((await response).statusCode).toBe(200);
  expect(await answer("c")).toMatchObject({ content: "Once upon a time" });
});

it("stops the reply still in progress at the ceiling and keeps what it wrote", async () => {
  const { response } = await start();
  await drainReplies(journalMuet, () => undefined, 50);
  expect(await answer("c")).toMatchObject({ content: "Once", isTruncated: true });
  expect((await response).body).toContain('"persisted":true');
});

it("returns at once, and announces nothing, when nothing is in progress", async () => {
  const before = performance.now();
  const announce = vi.fn();
  await drainReplies(journalMuet, announce);
  expect(performance.now() - before).toBeLessThan(150);
  expect(announce).not.toHaveBeenCalled();
});

it("a reply that only waits for its user's approval is stopped at once and keeps what it wrote", async () => {
  installDefaultApprovals();
  const { response } = await start();
  const gate = await planApprovals(
    [{ call_id: "k", tool_name: "git_submit", final_args: { repo: "x" }, meta: null }],
    {
      offered: () => true,
      confirmations: new Map([["git_submit", { rule: "git_push" as const }]]),
      readOnlyTools: undefined,
      userId: 1,
      chatId: "c",
      askApprovals: true,
      cleared: new Set(),
      onEvent: () => undefined,
      signal: getActiveChatTask(1, "c")?.signal,
    },
  );
  const refused = expect(Promise.resolve(gate?.(0))).rejects.toThrow("User cancelled");
  const before = performance.now();
  await drainReplies(journalMuet, () => undefined, 60_000);
  expect(performance.now() - before).toBeLessThan(5_000);
  await refused;
  expect(await answer("c")).toMatchObject({ content: "Once", isTruncated: true });
  await response;
});
