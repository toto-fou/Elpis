// SPDX-License-Identifier: MIT
/** apps/core/test/turn/erreur-enregistree.test.ts — échec du modèle signalé par la boucle (refus, panne après reprises) : gardé sur le message enregistré, relu après un rechargement. */
import "../moteur-environnement";

import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Dict } from "@elpis/common";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { getChat, upsertChat } from "../../src/chat/stockage";
import { viderAdmissionPourTests } from "../../src/turn/admission";
import { viderEtatPourTests } from "../../src/turn/etat";
import { reglerExecutionPourTests, runTurn } from "../../src/turn/execution";
import type { ReglagesExecution } from "../../src/turn/execution";
import { reglerJournalPourTests } from "../../src/turn/journal-run";
import { ouvrirTour } from "../../src/turn/ouverture";

let t: BaseDeTest;
let dossier = "";

beforeEach(async () => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-erreur-enregistree-"));
  chmodSync(dossier, 0o700);
  reglerJournalPourTests({ dossier: join(dossier, "runs"), balayage: false });
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  await t.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES('alice', 's', 'h', 0, 0)",
  );
  await upsertChat(t.base, 1, "c1", "Nouveau chat", [], 100);
});

afterEach(async () => {
  await t.fermer();
  reglerExecutionPourTests(null);
  reglerJournalPourTests(null);
  viderEtatPourTests();
  viderAdmissionPourTests();
  rmSync(dossier, { recursive: true, force: true });
});

/** One turn of chat `c1` with the loop `boucle`; the assistant message as stored. */
async function messageEnregistre(boucle: ReglagesExecution["boucle"]): Promise<Dict> {
  reglerExecutionPourTests({
    etatFile: async () => ({ kind: "ready" }),
    contexteModele: async () => 0,
    boucle,
  });
  const ouvert = await ouvrirTour({ base: t.base }, 1, {
    chat_id: "c1",
    resumable: true,
    messages: [{ role: "user", content: "Pousse un peu plus." }],
  });
  for await (const _ev of runTurn(
    { base: t.base },
    ouvert.plan,
    ouvert.res,
    ouvert.base,
    new AbortController().signal,
  ));
  const messages = (await getChat(t.base, 1, "c1"))?.["messages"] as Dict[];
  return messages.at(-1)!;
}

describe("a model failure the loop reports", () => {
  it("is stored on the message, in the shape the page reads back", async () => {
    const msg = await messageEnregistre(async (o) => {
      await o.onEvent?.({
        type: "error",
        text: "Le fournisseur du modèle a refusé de poursuivre cette demande.",
        detail: "ProviderRefusal: category cyber",
        kind: "refused",
      });
      return ["", [], { ended_with_error: true }];
    });
    expect(msg["role"]).toBe("assistant");
    expect(msg["error"]).toEqual({
      text: "Le fournisseur du modèle a refusé de poursuivre cette demande.",
      detail: "ProviderRefusal: category cyber",
      kind: "refused",
    });
  });

  it("a turn without failure stores no error", async () => {
    const msg = await messageEnregistre(async () => ["Bonjour.", [], {}]);
    expect(msg["content"]).toBe("Bonjour.");
    expect(msg).not.toHaveProperty("error");
  });
});
