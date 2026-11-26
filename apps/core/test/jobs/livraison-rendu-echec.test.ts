// SPDX-License-Identifier: MIT
/** apps/core/test/jobs/livraison-rendu-echec.test.ts — job events taken for a tool result are not confirmed when their rendering fails: the model never saw them. */
import "../moteur-environnement";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { enAttente } from "../../src/jobs/magasin";
import { creerBanc, creerChat, ev, lancerJob, tourActif } from "./aides";
import type { Banc } from "./aides";

let b: Banc;

beforeEach(async () => {
  b = await creerBanc();
  await creerChat(b, 1, "c1", "Projet");
});

afterEach(async () => {
  vi.restoreAllMocks();
  await b.fermer();
});

it("a rendering failure releases the events: still pending after the turn is confirmed", async () => {
  const id = await lancerJob(b, 1, "c1");
  const fin = tourActif(1, "c1");
  await b.service.recevoir(1, [ev(id)], 0);
  vi.spyOn(b.service as unknown as { rendre: () => string }, "rendre").mockImplementationOnce(() => {
    throw new Error("render down");
  });
  await expect(b.service.prendrePourResultat(1, "c1")).rejects.toThrow("render down");
  b.service.finTour(1, "c1", "run-c1", { message: true, reponse: true, suffixe: true });
  fin();
  await b.service.calme();
  expect((await enAttente(b.t.base, 1, "c1")).map((e) => e.jobId)).toEqual([id]);
});
