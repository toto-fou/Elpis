// SPDX-License-Identifier: MIT
// test/captures_pas.test.ts — pas d'un appel : réservé une fois, jamais partagé par deux appels qui se chevauchent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { explicitScreenshotName, callStep } from "../src/captures.ts";

type Appel = Parameters<typeof explicitScreenshotName>[0];
const appel = (session: object): Appel => ({ session, sessionId: "sid" }) as Appel;

test("le pas d'un appel est réservé à sa première demande et ne change plus", () => {
  const session = { screenshotCounter: 4 };
  const a = appel(session);
  assert.equal(callStep(a), 5);
  assert.equal(callStep(a), 5);
  assert.equal(explicitScreenshotName(a), "shot_sid_5.png");
  assert.equal(session.screenshotCounter, 5);
});

test("deux appels en cours sur la même session n'ont ni le même pas ni le même fichier", () => {
  const session = { screenshotCounter: 0 };
  const lent = appel(session);
  const suivant = appel(session);
  // L'appel lent a nommé sa capture et n'a pas encore répondu quand le suivant nomme la sienne.
  assert.equal(explicitScreenshotName(lent), "shot_sid_1.png");
  assert.equal(explicitScreenshotName(suivant), "shot_sid_2.png");
  assert.equal(callStep(lent), 1);
});
