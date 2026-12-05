// SPDX-License-Identifier: MIT
/** apps/core/test/turn/echec-worker.test.ts — a failure escaping the turn worker ends the stream with an error event instead of hanging. */
import "../moteur-environnement";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Dict } from "@elpis/common";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { upsertChat } from "../../src/chat/stockage";
import { viderAdmissionPourTests } from "../../src/turn/admission";
import { viderEtatPourTests } from "../../src/turn/etat";
import { reglerExecutionPourTests, runTurn } from "../../src/turn/execution";
import { reglerJournalPourTests } from "../../src/turn/journal-run";
import { ouvrirTour } from "../../src/turn/ouverture";
import type { clearChatCancellation as clearChatCancellationReel } from "../../src/turn/etat";

const panne = vi.hoisted(() => ({ active: false }));

vi.mock("../../src/turn/etat", async (importOriginal) => {
  const reel = await importOriginal<{ clearChatCancellation: typeof clearChatCancellationReel }>();
  return {
    ...reel,
    clearChatCancellation: (...a: Parameters<typeof reel.clearChatCancellation>): void => {
      if (panne.active) throw new Error("state store down");
      reel.clearChatCancellation(...a);
    },
  };
});

let t: BaseDeTest;
let dossier = "";

beforeEach(async () => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-echec-worker-"));
  reglerJournalPourTests({ dossier: join(dossier, "runs"), balayage: false });
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  await t.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES('alice', 's', 'h', 0, 0)",
  );
  await upsertChat(t.base, 1, "c1", "Nouveau chat", [], 100);
});

afterEach(async () => {
  panne.active = false;
  await t.fermer();
  reglerExecutionPourTests(null);
  reglerJournalPourTests(null);
  viderEtatPourTests();
  viderAdmissionPourTests();
  rmSync(dossier, { recursive: true, force: true });
});

describe("worker failure", () => {
  it("ends the stream with an error event", async () => {
    reglerExecutionPourTests({
      etatFile: async () => ({ kind: "ready" }),
      contexteModele: async () => 0,
      admission: async (_o, fn) => fn(null),
    });
    const ouvert = await ouvrirTour({ base: t.base }, 1, {
      chat_id: "c1",
      messages: [{ role: "user", content: "Bonjour" }],
    });
    panne.active = true;
    const evs: Dict[] = [];
    for await (const ev of runTurn(
      { base: t.base },
      ouvert.plan,
      ouvert.res,
      ouvert.base,
      new AbortController().signal,
    ))
      evs.push(ev as Dict);
    expect(evs.at(-1)).toMatchObject({ type: "error", text: "Flux interrompu : erreur interne du serveur." });
    expect(evs.filter((e) => e["type"] === "error")).toHaveLength(1);
  });
});
