// SPDX-License-Identifier: MIT
/** apps/core/test/turn/stop-while-opening.test.ts — a stop asked while the turn it names is being prepared ends that turn at its start; one meant for another turn does not. */
import "../moteur-environnement";

import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CancelledError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { creerFamilleChatControle } from "../../src/chat/routes-controle";
import { getChat, upsertChat } from "../../src/chat/stockage";
import { viderAdmissionPourTests } from "../../src/turn/admission";
import { isChatCancelled, viderEtatPourTests } from "../../src/turn/etat";
import { reglerExecutionPourTests, runTurn } from "../../src/turn/execution";
import { reglerJournalPourTests } from "../../src/turn/journal-run";
import { ouvrirTour } from "../../src/turn/ouverture";
import { appTest } from "../aides";

const RUN = "00000000000000aa";

let t: BaseDeTest;
let app: FastifyInstance;
let folder = "";

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "elpis-stop-opening-"));
  chmodSync(folder, 0o700);
  reglerJournalPourTests({ dossier: join(folder, "runs"), balayage: false });
  t = ouvrirBaseDeTest("sqlite");
  await initDb(t.base);
  await t.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES('alice', 's', 'h', 0, 0)",
  );
  await upsertChat(t.base, 1, "c1", "Title", [], 100);
  app = await appTest({
    familles: [creerFamilleChatControle({ base: t.base, auth: {} as never })],
    gardes: { session: async (req) => void (req.utilisateur = { id: 1, username: "alice" }) },
  });
});

afterEach(async () => {
  await app.close();
  await t.fermer();
  reglerExecutionPourTests(null);
  reglerJournalPourTests(null);
  viderEtatPourTests();
  viderAdmissionPourTests();
  rmSync(folder, { recursive: true, force: true });
});

/** The turn `RUN`, stopped by `stop` once it is prepared, before it starts: its last event, whether the model was asked, and what is stored. */
async function turn(stop: Dict): Promise<[Dict | undefined, boolean, unknown[]]> {
  let asked = false;
  reglerExecutionPourTests({
    etatFile: async () => ({ kind: "ready" }),
    contexteModele: async () => 0,
    boucle: async ({ signal }) => {
      if (signal?.aborted) throw new CancelledError("stop");
      asked = true;
      return ["Answer", [], {}];
    },
  });
  const { plan, res, base } = await ouvrirTour({ base: t.base }, 1, {
    chat_id: "c1",
    run_id: RUN,
    resumable: true,
    messages: [{ role: "user", content: "Question" }],
  });
  const r = await app.inject({ method: "POST", url: "/api/chat/cancel", payload: stop });
  expect(r.json()).toEqual({ status: "cancelled" });
  let last: Dict | undefined;
  for await (const ev of runTurn({ base: t.base }, plan, res, base, new AbortController().signal)) last = ev;
  const stored = (await getChat(t.base, 1, "c1"))?.messages as Dict[];
  return [last, asked, stored.map((m) => m["role"])];
}

describe("stop asked while the turn is being prepared", () => {
  it("names its run: the model is not asked, the question stays with an interrupted answer", async () => {
    const [last, asked, roles] = await turn({ chat_id: "c1", run_id: RUN });
    expect(last).toMatchObject({ type: "final", cancelled: true, persisted: true });
    expect([asked, roles, isChatCancelled(1, "c1")]).toEqual([false, ["user", "assistant"], false]);
  });

  it("left by an earlier turn: this one goes to its end", async () => {
    for (const stop of [{ chat_id: "c1" }, { chat_id: "c1", run_id: "00000000000000bb" }]) {
      const [last, asked] = await turn(stop);
      expect([last?.["assistant"], asked]).toEqual(["Answer", true]);
      await t.base.run("DELETE FROM runs");
      await upsertChat(t.base, 1, "c1", "Title", [], 100);
    }
  });
});
