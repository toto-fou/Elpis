// SPDX-License-Identifier: MIT
// test/securite-enregistrement-identifiants.integration.test.ts — HAR et trace refusés pour une session liée à l'authentification HTTP du relais (ils garderaient sa clé) ; vidéo admise, liaison mal formée refusée.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startService, skipReason } from "./helpers/service.ts";
import type { Service } from "./helpers/service.ts";

const LIAISON = { key: "ab".repeat(16), origins: ["http://127.0.0.1:9"] };

// Champs des réponses lus par ces essais.
interface Corps {
  code: string;
  error: string;
  session_id: string;
  sessions?: unknown[];
}

let svc!: Service<Corps>;
let saut: string | false = false;
before(async () => {
  saut = await skipReason();
  if (!saut) svc = await startService<Corps>();
});
after(async () => {
  if (svc) await svc.stop();
});

test("record_har ou trace avec une liaison du relais : 400 recording_with_credentials, rien démarré", async (t) => {
  if (saut) return t.skip(saut);
  for (const option of ["record_har", "trace"]) {
    const r = await svc.post("/start", {
      owner: "essai",
      url: "about:blank",
      isolated: true,
      relay_binding: LIAISON,
      [option]: true,
    });
    assert.equal(r.status, 400, `${option} : ${r.text}`);
    assert.equal(r.body.code, "recording_with_credentials");
    assert.match(r.body.error, /^[\x20-\x7e]+$/, "message en anglais, ASCII");
  }
  for (const liaison of [
    { key: "court", origins: LIAISON.origins },
    { key: LIAISON.key, origins: [] },
    { key: LIAISON.key, origins: ["http://127.0.0.1:9/chemin"] },
    "x",
  ]) {
    const r = await svc.post("/start", {
      owner: "essai",
      url: "about:blank",
      isolated: true,
      relay_binding: liaison,
    });
    assert.equal(r.status, 400, r.text);
    assert.equal(r.body.code, "invalid_option");
  }
  assert.equal((await svc.get("/sessions?owner=essai")).body.sessions?.length ?? 0, 0);
});

test("record_video avec la liaison, ou HAR sans elle : démarrés", async (t) => {
  if (saut) return t.skip(saut);
  for (const corps of [{ record_video: true, relay_binding: LIAISON }, { record_har: true }]) {
    const r = await svc.post("/start", { owner: "essai", url: "about:blank", isolated: true, ...corps });
    assert.equal(r.status, 200, r.text);
    await svc.post("/stop", { owner: "essai", session_id: r.body.session_id });
  }
});
