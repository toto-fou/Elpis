// SPDX-License-Identifier: MIT
/** apps/frontend/test/images/api.test.ts — REST access to images: contract validation, gallery parameters, versions, upload, deletion, preferences. */
import { describe, expect, it } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { createImagesApi } from "../../src/features/images/api";
import { HttpClient } from "../../src/platform/http/client";
import { json } from "../aides";

const STORED = {
  id: "a1",
  url: "/api/images/a1",
  thumb_url: "/api/images/a1/thumb",
  width: 1024,
  height: 768,
  mime: "image/png",
  chat_id: null,
  prompt: "",
  model: "",
  created_at: 1765000000.5,
  source: "imported",
  parent_id: null,
  versions: 1,
};

function api(fetch: (u: string, i?: RequestInit) => Promise<Response>) {
  return createImagesApi(new HttpClient(new SessionManager(), fetch));
}

describe("api images", () => {
  it("lit le statut du moteur indisponible", async () => {
    const a = api(() => Promise.resolve(json({ ready: false, available: false })));
    expect(await a.status()).toEqual({ ready: false, available: false });
  });

  it("rend null pour un statut hors contrat ou une erreur", async () => {
    expect(await api(() => Promise.resolve(json({ ready: "oui" }))).status()).toBeNull();
    expect(await api(() => Promise.resolve(json({ detail: "x" }, 500))).status()).toBeNull();
  });

  it("construit la requête de galerie (limite, curseur, conversation)", async () => {
    const urls: string[] = [];
    const a = api((u) => {
      urls.push(u);
      return Promise.resolve(json({ items: [], next_before: null, total: 0, keep: 0 }));
    });
    await a.gallery({ limit: 48 });
    await a.gallery({ limit: 48, before: 900.5, chat: "c42" });
    expect(urls).toEqual(["/api/images?limit=48", "/api/images?limit=48&before=900.5&chat_id=c42"]);
  });

  it("returns a gallery failure typed, with its status", async () => {
    const r = await api(() => Promise.resolve(json({ detail: "down" }, 503))).gallery({ limit: 48 });
    expect(r.type).toBe("server");
  });

  it("reads an original and its versions, the id encoded in the path", async () => {
    const urls: string[] = [];
    const a = api((u) => {
      urls.push(u);
      return Promise.resolve(
        json({ original: STORED, versions: [{ ...STORED, id: "v1", parent_id: "a 1" }] }),
      );
    });
    const r = await a.versions("a 1");
    expect(urls).toEqual(["/api/images/a%201/versions"]);
    expect(r.type === "ok" && r.value.versions.map((v) => v.id)).toEqual(["v1"]);
  });

  it("refuses a versions answer outside the contract", async () => {
    const r = await api(() => Promise.resolve(json({ original: { id: "a1" }, versions: [] }))).versions("a1");
    expect(r.type).toBe("invalid");
  });

  it("posts an upload as JSON and keeps the server's reason when refused", async () => {
    const calls: Array<[string, RequestInit | undefined]> = [];
    const answers = [json(STORED), json({ detail: "Image too large" }, 413)];
    const a = api((u, i) => {
      calls.push([u, i]);
      return Promise.resolve(answers.shift() ?? json({}, 500));
    });
    const ok = await a.upload({ image: "data:image/png;base64,AAAA", parent_id: "a0" });
    expect(calls[0]?.[0]).toBe("/api/images");
    expect(calls[0]?.[1]?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.[1]?.body))).toEqual({
      image: "data:image/png;base64,AAAA",
      parent_id: "a0",
    });
    expect(ok.type === "ok" && ok.value.id).toBe("a1");
    const refused = await a.upload({ image: "data:image/png;base64,AAAA" });
    expect(refused.type === "rejected" && refused.error.detail).toBe("Image too large");
  });

  it("distingue suppression réussie, image absente et échec", async () => {
    const statuts = [200, 404, 500];
    const a = api(() => {
      const s = statuts.shift() ?? 200;
      return Promise.resolve(s === 200 ? json({ ok: true }) : json({ detail: "non" }, s));
    });
    expect(await a.delete("a1")).toBe("ok");
    expect(await a.delete("a1")).toBe("absente");
    expect(await a.delete("a1")).toBe("echec");
  });

  it("enregistre les préférences par un PUT ciblé", async () => {
    const appels: Array<[string, RequestInit | undefined]> = [];
    const a = api((u, i) => {
      appels.push([u, i]);
      return Promise.resolve(json({ ok: true }));
    });
    await a.savePreferences({ ratio: "4:3", side: 1024, n: 2, enhance: true });
    expect(appels[0]?.[0]).toBe("/api/settings");
    expect(appels[0]?.[1]?.method).toBe("PUT");
    expect(JSON.parse(String(appels[0]?.[1]?.body))).toEqual({
      image_prefs: { ratio: "4:3", side: 1024, n: 2, enhance: true },
    });
  });
});
