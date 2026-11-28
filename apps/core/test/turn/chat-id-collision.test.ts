// SPDX-License-Identifier: MIT
/** apps/core/test/turn/chat-id-collision.test.ts — a turn whose chat id belongs to another account is saved under a fresh server id; the other account's chat is untouched. */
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
import { getChat, listChats, upsertChat } from "../../src/chat/stockage";
import { reglerExecutionPourTests } from "../../src/turn/execution";
import { reglerJournalPourTests } from "../../src/turn/journal-run";
import { viderAdmissionPourTests } from "../../src/turn/admission";
import { viderEtatPourTests } from "../../src/turn/etat";
import { appTest } from "../aides";

let t: BaseDeTest;
let app: FastifyInstance;
let dossier = "";
let restaurerConfig: () => void;

beforeAll(() => brancherGardeUrl(async () => null));
afterAll(() => brancherGardeUrl(null));

beforeEach(async () => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-collision-"));
  chmodSync(dossier, 0o700);
  restaurerConfig = surchargerConfig({});
  reglerJournalPourTests({ dossier: join(dossier, "runs"), balayage: false });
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
  restaurerConfig();
  reglerExecutionPourTests(null);
  reglerJournalPourTests(null);
  viderEtatPourTests();
  viderAdmissionPourTests();
  rmSync(dossier, { recursive: true, force: true });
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
    const dernier = JSON.parse(r.body.trim().split("\n").at(-1) as string) as Record<string, unknown>;
    expect(dernier).toMatchObject({ type: "final", persisted: true, title: "q" });
    expect(dernier["chat_id"]).toMatch(/^[0-9a-f]{24}$/u);
    const bob = await getChat(t.base, 2, "partage");
    expect(bob?.["messages"]).toEqual([{ role: "user", content: "secret de bob" }]);
    expect(await getChat(t.base, 1, "partage")).toBeNull();
    const chatsAlice = await listChats(t.base, 1, 0);
    expect(chatsAlice.map((c) => [c.id, c.title])).toEqual([[dernier["chat_id"], "q"]]);
  });
});
