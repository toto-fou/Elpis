// SPDX-License-Identifier: MIT
/** apps/core/test/turn/chat-id-collision.test.ts — a turn whose chat id belongs to another account is saved under a fresh server id; the other account's chat is untouched. */
import "../moteur-environnement";

import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { overrideConfig } from "@elpis/config";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { brancherGardeUrl } from "@elpis/mcp";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { creerFamilleChat } from "../../src/chat/routes";
import { archiveChat, getChat, listChats, upsertChat } from "../../src/chat/stockage";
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
  restoreConfig = overrideConfig({});
  reglerJournalPourTests({ dossier: join(dir, "runs"), balayage: false });
  t = ouvrirBaseDeTest("sqlite");
  await initDb(t.base);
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

describe("chat id owned by another account", () => {
  it("the turn completes and is saved under a new id; the other account's chat is untouched", async () => {
    await upsertChat(t.base, 2, "partage", "Chat de bob", [{ role: "user", content: "secret de bob" }], 5);
    const r = await app.inject({
      method: "POST",
      url: "/api/chat-saved-stream3",
      headers: { "content-type": "application/json" },
      payload: '{"chat_id": "partage", "messages": [{"role": "user", "content": "q"}]}',
    });
    expect(r.statusCode).toBe(200);
    const last = JSON.parse(r.body.trim().split("\n").at(-1) as string) as Record<string, unknown>;
    expect(last).toMatchObject({ type: "final", persisted: true, title: "q" });
    expect(last["chat_id"]).toMatch(/^[0-9a-f]{24}$/u);
    const bob = await getChat(t.base, 2, "partage");
    expect(bob?.["messages"]).toEqual([{ role: "user", content: "secret de bob" }]);
    expect(await getChat(t.base, 1, "partage")).toBeNull();
    const aliceChats = await listChats(t.base, 1, 0);
    expect(aliceChats.map((c) => [c.id, c.title])).toEqual([[last["chat_id"], "q"]]);
  });
});

describe("archived chat continued by its user", () => {
  it("comes back in the list", async () => {
    await upsertChat(t.base, 1, "old", "Old", [{ role: "user", content: "a" }], 5);
    await archiveChat(t.base, 1, "old");
    const r = await app.inject({
      method: "POST",
      url: "/api/chat-saved-stream3",
      headers: { "content-type": "application/json" },
      payload:
        '{"chat_id": "old", "messages": [{"role": "user", "content": "a"}, {"role": "assistant", "content": "b"}, {"role": "user", "content": "c"}]}',
    });
    expect(r.statusCode).toBe(200);
    expect((await listChats(t.base, 1, 0)).map((c) => c.id)).toEqual(["old"]);
  });
});
