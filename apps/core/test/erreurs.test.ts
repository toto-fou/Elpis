// SPDX-License-Identifier: MIT
/** apps/core/test/erreurs.test.ts — error replies: `{"detail"}`, 400, 413 and a plain-text 500. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";

import type { DefinitionRoute } from "../src/routes";
import { appTest, lignesJournal } from "./aides";
import { HttpError } from "@elpis/common";

const route = (methode: DefinitionRoute["methode"], chemin: string, traiter: DefinitionRoute["traiter"]) => ({
  methode,
  chemin,
  processus: ["main"] as const,
  acces: "public" as const,
  traiter,
});

let app: FastifyInstance;

beforeAll(async () => {
  app = await appTest({
    limiteCorps: 1024,
    familles: [
      {
        nom: "essai",
        routes: [
          route("GET", "/introuvable", () => {
            throw new HttpError(404, "Chat introuvable");
          }),
          route("GET", "/conflit", () => {
            throw new HttpError(409, { code: "generation_running" });
          }),
          route("GET", "/occupe", () => {
            throw new HttpError(503, "Réessayer", { "Retry-After": "5" });
          }),
          route("GET", "/interdit", () => {
            throw new HttpError(403);
          }),
          route("GET", "/panne", () => {
            throw new Error("secret interne");
          }),
          route("GET", "/nom-trop-long", () => {
            throw Object.assign(new Error("ENAMETOOLONG: /srv/x"), { code: "ENAMETOOLONG" });
          }),
          route("GET", "/named-overflow", () => {
            throw Object.assign(new Error("the repetition number is too large"), { name: "OverflowError" });
          }),
          route("GET", "/disque-plein", () => {
            throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
          }),
          route("POST", "/sans-corps", () => ({ ok: true })),
          route("POST", "/brut", (req) => ({ taille: req.corpsBrut.length })),
        ],
      },
    ],
  });
});

afterAll(async () => {
  await app.close();
});

describe("erreurs HTTP", () => {
  it("HttpError donne {detail}", async () => {
    const r = await app.inject({ method: "GET", url: "/introuvable" });
    expect(r.statusCode).toBe(404);
    expect(r.json()).toEqual({ detail: "Chat introuvable" });
  });

  it("detail peut être un objet", async () => {
    const r = await app.inject({ method: "GET", url: "/conflit" });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toEqual({ detail: { code: "generation_running" } });
  });

  it("garde les en-têtes de l'erreur", async () => {
    const r = await app.inject({ method: "GET", url: "/occupe" });
    expect(r.statusCode).toBe(503);
    expect(r.headers["retry-after"]).toBe("5");
  });

  it("sans detail, le libellé du code comme FastAPI", async () => {
    const r = await app.inject({ method: "GET", url: "/interdit" });
    expect(r.json()).toEqual({ detail: "Forbidden" });
  });

  it("route inconnue : 404 Not Found", async () => {
    const r = await app.inject({ method: "GET", url: "/nulle-part" });
    expect(r.statusCode).toBe(404);
    expect(r.json()).toEqual({ detail: "Not Found" });
  });

  it("erreur inattendue : 500 en texte brut, sans fuite du message", async () => {
    const avant = lignesJournal.length;
    const r = await app.inject({ method: "GET", url: "/panne" });
    expect(r.statusCode).toBe(500);
    expect(r.headers["content-type"]).toContain("text/plain");
    expect(r.body).toBe("Internal Server Error");
    expect(lignesJournal.slice(avant).join("\n")).toContain("secret interne");
  });

  it("500 et 400 d'errno : le journal garde le chemin, jamais la chaîne de requête (jeton)", async () => {
    const avant = lignesJournal.length;
    expect((await app.inject({ method: "GET", url: "/panne?token=secret-abc&x=1" })).statusCode).toBe(500);
    expect((await app.inject({ method: "GET", url: "/nom-trop-long?token=secret-def" })).statusCode).toBe(
      400,
    );
    const journal = lignesJournal.slice(avant).join("\n");
    expect(journal).toContain("500 sur GET /panne");
    expect(journal).toContain("chemin inutilisable sur /nom-trop-long");
    expect(journal).not.toContain("secret-abc");
    expect(journal).not.toContain("secret-def");
    expect(journal).not.toContain("token=");
  });

  it("errno d'entrée invalide : 400 sans chemin dans la réponse", async () => {
    const r = await app.inject({ method: "GET", url: "/nom-trop-long" });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toEqual({ detail: "Chemin ou nom de fichier invalide." });
  });

  it("an error named OverflowError but untyped (the desktop regex engine's) stays a 500", async () => {
    const r = await app.inject({ method: "GET", url: "/named-overflow" });
    expect([r.statusCode, r.body]).toEqual([500, "Internal Server Error"]);
  });

  it("autre errno : panne serveur 500", async () => {
    const r = await app.inject({ method: "GET", url: "/disque-plein" });
    expect(r.statusCode).toBe(500);
  });
});

describe("corps des requêtes", () => {
  const J = { "content-type": "application/json" };

  it("route qui ne lit pas le corps : un JSON invalide ou absent ne la casse pas", async () => {
    const r1 = await app.inject({ method: "POST", url: "/sans-corps", payload: "{a", headers: J });
    const r2 = await app.inject({ method: "POST", url: "/sans-corps", headers: J });
    expect([r1.statusCode, r2.statusCode]).toEqual([200, 200]);
  });

  it("garde les octets bruts (signatures)", async () => {
    const r = await app.inject({ method: "POST", url: "/brut", payload: "é", headers: J });
    expect(r.json()).toEqual({ taille: 2 });
  });

  it("corps trop gros : 413 au format detail", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/brut",
      payload: "x".repeat(2048),
      headers: { "content-type": "text/plain" },
    });
    expect(r.statusCode).toBe(413);
    expect(r.json()).toHaveProperty("detail");
  });
});
