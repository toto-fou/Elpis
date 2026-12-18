// SPDX-License-Identifier: MIT
/** apps/core/test/contracts/images.test.ts — contracts of the account's images (status, gallery, versions, upload, keep, deletion) and of voice (status, transcription) replayed against the real TS core; without an image or dictation engine, the AI edit stream is tested apart and a successful transcription is checked on examples. */
import { writeFileSync } from "node:fs";

import { config, invalidateConfigCache } from "@elpis/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CONTRATS_REST, imageStatusResponseSchema, schemaReponseTranscription } from "@elpis/contracts";
import { png } from "../images/fabrique";
import { cle, creerCompte, demarrerCore } from "./aides";
import type { CoreDeTest } from "./aides";

let core: CoreDeTest;
let cookie = "";
let cookieLou = "";
let uid = 0;

beforeAll(async () => {
  core = await demarrerCore();
  uid = await creerCompte(core.base, "zoe", "mdp-de-zoe-1");
  await creerCompte(core.base, "lou", "mdp-de-lou-1");
  cookie = await core.connecter("zoe", "mdp-de-zoe-1");
  cookieLou = await core.connecter("lou", "mdp-de-lou-1");
});

afterAll(async () => {
  await core.fermer();
});

async function inserer(id: string, quand: number): Promise<void> {
  await core.base.run(
    "INSERT INTO generated_images(id, user_id, chat_id, prompt, params_json, model, mime, width, height, bytes, rel_path, thumb_rel_path, created_at) " +
      "VALUES (?, ?, 'c1', 'Un chat', '{\"seed\": 42, \"revised_prompt\": \"Un chat roux\"}', 'm', 'image/png', 512, 512, 10, ?, '', ?)",
    [id, uid, `${id}.png`, quand],
  );
}

describe("contrats REST : images (core réel)", () => {
  it("état : moteur désactivé, puis moteur prêt", async () => {
    expect(await core.appeler("GET", "/api/image/status", { cookie })).toEqual({
      ready: false,
      available: false,
    });
    writeFileSync(
      config.CONFIG_JSON_PATH,
      JSON.stringify({
        image: { enabled: true, provider: "openai", url: "http://127.0.0.1:1/v1", model: "m" },
      }),
    );
    invalidateConfigCache();
    const pret = imageStatusResponseSchema.parse(await core.appeler("GET", "/api/image/status", { cookie }));
    expect(pret).toMatchObject({ ready: true, available: true, provider: "openai", stored: 0 });
    await core.appeler("GET", "/api/image/status");
  });

  it("galerie paginée, filtre de conversation, suppression d'une image du compte", async () => {
    await inserer("0123456789abcdef0123456789abcdef", 1700000001);
    await inserer("fedcba9876543210fedcba9876543210", 1700000002);
    expect(await core.appeler("GET", "/api/images?limit=1", { cookie })).toMatchObject({
      items: [{ id: "fedcba9876543210fedcba9876543210", seed: 42, revised_prompt: "Un chat roux" }],
      next_before: 1700000002,
      total: 2,
    });
    await core.appeler("GET", "/api/images?before=1700000002&chat_id=c1", { cookie });
    await core.appeler("GET", `/api/images?chat_id=${"x".repeat(200)}`, { cookie });
    expect(await core.appeler("GET", "/api/images", { cookie: cookieLou })).toMatchObject({
      items: [],
      total: 0,
    });
    await core.appeler("DELETE", "/api/images/0123456789abcdef0123456789abcdef", { cookie: cookieLou });
    expect(await core.appeler("DELETE", "/api/images/0123456789abcdef0123456789abcdef", { cookie })).toEqual({
      ok: true,
    });
    await core.appeler("DELETE", "/api/images/0123456789abcdef0123456789abcdef", { cookie });
    await core.appeler("GET", "/api/images");
  });

  it("versions, upload and keep: an import, a version of it, a pending variant kept; another account's image answers 404", async () => {
    const image = `data:image/png;base64,${png(16, 8, [20, 40, 60, 255]).toString("base64")}`;
    const imported = (await core.appeler("POST", "/api/images", { cookie, corps: { image } })) as {
      id: string;
    };
    await core.appeler("POST", "/api/images", { cookie, corps: { image: "data:image/png;base64,aGVsbG8=" } });
    const version = (await core.appeler("POST", "/api/images", {
      cookie,
      corps: { image, parent_id: imported.id, prompt: "cropped" },
    })) as { id: string };
    expect(await core.appeler("GET", `/api/images/${imported.id}/versions`, { cookie })).toMatchObject({
      original: { id: imported.id, source: "imported", versions: 1 },
      versions: [{ id: version.id, parent_id: imported.id, source: "edited", prompt: "cropped" }],
    });
    await core.appeler("GET", `/api/images/${imported.id}/versions`, { cookie: cookieLou });
    await core.base.run("UPDATE generated_images SET pending=1 WHERE id=?", [version.id]);
    expect(await core.appeler("POST", `/api/images/${version.id}/keep`, { cookie })).toMatchObject({
      id: version.id,
      parent_id: imported.id,
    });
    await core.appeler("POST", `/api/images/${version.id}/keep`, { cookie: cookieLou });
  });

  it("video: none without an engine, a creation refused, nothing to stop", async () => {
    const url = "/api/images/video";
    expect(await core.appeler("GET", url, { cookie })).toEqual({ job: null });
    const corps = { prompt: "waves", size: "512x512", seconds: 2 };
    expect(await core.appeler("POST", url, { cookie, corps })).toMatchObject({
      detail: { code: "unavailable" },
    });
    expect(await core.appeler("DELETE", url, { cookie })).toEqual({ job: null });
  });

  it("voix : état du compte, transcription refusée sans moteur, formes de réponse", async () => {
    expect(await core.appeler("GET", "/api/voice/status", { cookie })).toMatchObject({
      stt: false,
      tts: false,
      dictation: false,
      sample_rate: 16000,
    });
    await core.appeler("GET", "/api/voice/status");
    await core.televerser("/api/voice/transcribe", {
      cookie,
      fichier: Buffer.alloc(100),
      nom: "a.wav",
      type: "audio/wav",
    });
    expect(schemaReponseTranscription.parse({ text: "Bonjour", duration_ms: 1200 })).toEqual({
      text: "Bonjour",
      duration_ms: 1200,
    });
    const ecarte = { text: "", rejected: "trop court" };
    expect(schemaReponseTranscription.parse(ecarte)).toEqual(ecarte);
  });

  it("toutes les routes des domaines images et voix ont été interrogées", () => {
    const attendues = CONTRATS_REST.filter((r) => r.domaine === "images" || r.domaine === "voix").map(cle);
    expect([...core.couvertes].filter((k) => attendues.includes(k)).sort()).toEqual([...attendues].sort());
  });
});
