// SPDX-License-Identifier: MIT
/** apps/core/test/turn/chat-save-surrogate.test.ts — a lone surrogate in a turn: refused in the body, escaped when the answer holds one; what the stream reports and what is stored. */
import "../moteur-environnement";

import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { brancherGardeUrl } from "@elpis/mcp";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { creerFamilleChat } from "../../src/chat/routes";
import { listChats } from "../../src/chat/stockage";
import { reglerExecutionPourTests } from "../../src/turn/execution";
import { reglerJournalPourTests } from "../../src/turn/journal-run";
import { viderAdmissionPourTests } from "../../src/turn/admission";
import { viderEtatPourTests } from "../../src/turn/etat";
import { appTest } from "../aides";

let t: BaseDeTest;
let app: FastifyInstance;
let dir = "";
let restoreConfig: () => void;

beforeAll(() => brancherGardeUrl(async () => null));
afterAll(() => brancherGardeUrl(null));

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "elpis-collision-"));
  chmodSync(dir, 0o700);
  restoreConfig = surchargerConfig({});
  reglerJournalPourTests({ dossier: join(dir, "runs"), balayage: false });
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  for (const nom of ["alice", "bob"])
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES(?, 's', 'h', 0, 0)",
      [nom],
    );
  app = await appTest({
    familles: [creerFamilleChat({ base: t.base, dormir: async () => undefined })],
    gardes: {
      session: async (req) => {
        req.utilisateur = { id: 1, username: "alice" };
      },
    },
  });
  reglerExecutionPourTests({
    etatFile: async () => ({ kind: "ready" }),
    contexteModele: async () => 0,
    admission: async (_o, fn) => fn(null),
    boucle: async () => ["ok", [], {}],
    titre: async () => null,
  });
});

afterEach(async () => {
  await app.close();
  await t.fermer();
  restoreConfig();
  reglerExecutionPourTests(null);
  reglerJournalPourTests(null);
  viderEtatPourTests();
  viderAdmissionPourTests();
  rmSync(dir, { recursive: true, force: true });
});

describe("text with a lone surrogate", () => {
  it("in the turn body: refused before the turn by the shared reader, nothing stored", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/api/chat-saved-stream3",
      headers: { "content-type": "application/json" },
      payload: '{"chat_id": "c-surrogate", "messages": [{"role": "user", "content": "q\\ud800"}]}',
    });
    expect([r.statusCode, r.json()]).toEqual([400, { detail: "Corps JSON invalide." }]);
    expect(await listChats(t.base, 1, 0)).toEqual([]);
  });

  it("in the answer: the turn is saved, the surrogate escaped in the stored text", async () => {
    reglerExecutionPourTests({
      etatFile: async () => ({ kind: "ready" }),
      contexteModele: async () => 0,
      admission: async (_o, fn) => fn(null),
      boucle: async () => ["ok\ud800", [], {}],
      titre: async () => null,
    });
    const r = await app.inject({
      method: "POST",
      url: "/api/chat-saved-stream3",
      headers: { "content-type": "application/json" },
      payload: '{"chat_id": "c-surrogate", "messages": [{"role": "user", "content": "q"}]}',
    });
    expect(r.statusCode).toBe(200);
    const last = JSON.parse(r.body.trim().split("\n").at(-1) as string) as Record<string, unknown>;
    expect([last["type"], last["persisted"], last["chat_id"]]).toEqual(["final", true, "c-surrogate"]);
    const row = await t.base.get<{ messages_json: string }>(
      "SELECT messages_json FROM chats WHERE id='c-surrogate'",
    );
    expect(row?.messages_json).toContain('"ok\\ud800"');
  });
});
