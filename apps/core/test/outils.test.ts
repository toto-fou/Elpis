// SPDX-License-Identifier: MIT
/** apps/core/test/tools.test.ts — `POST /api/tools/extract-text` rejoué contre le routeur Python (vecteurs) ; garde avant le formulaire. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { HttpError } from "@elpis/common";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { familleOutils } from "../src/tools/routes";
import { appTest } from "./aides";

interface Partie {
  nom: string;
  fichier: string | null;
  type: string | null;
  hex: string | [string, number];
}

const V = JSON.parse(readFileSync(new URL("./vecteurs/outils.json", import.meta.url), "utf-8")) as {
  borne: string;
  etapes: Partie[][];
  reponses: { statut: number; corps?: string; empreinte?: string; taille?: number }[];
};

function corps(parties: Partie[]): Buffer {
  const morceaux: Buffer[] = [];
  for (const p of parties) {
    let entete = `Content-Disposition: form-data; name="${p.nom}"`;
    if (p.fichier !== null) entete += `; filename="${p.fichier}"`;
    if (p.type !== null) entete += `\r\nContent-Type: ${p.type}`;
    const motif = Buffer.from(Array.isArray(p.hex) ? p.hex[0] : p.hex, "hex");
    const contenu = Array.isArray(p.hex) ? Buffer.alloc(motif.length * p.hex[1], motif) : motif;
    morceaux.push(Buffer.from(`--${V.borne}\r\n${entete}\r\n\r\n`, "utf-8"), contenu, Buffer.from("\r\n"));
  }
  morceaux.push(Buffer.from(`--${V.borne}--\r\n`));
  return Buffer.concat(morceaux);
}

/** Retired case: the vectors count `size` in code points; the API counts UTF-16 units like the browser, so the response's `size` is rebased to code points before the byte-for-byte comparison. */
function tailleEnPointsDeCode(reponse: string): string {
  const debut = reponse.indexOf('"content":');
  const fin = reponse.lastIndexOf(',"size":');
  if (debut < 0 || fin < debut) return reponse;
  const contenu: unknown = JSON.parse(reponse.slice(debut + '"content":'.length, fin));
  if (typeof contenu !== "string") return reponse;
  return `${reponse.slice(0, fin)},"size":${[...contenu].length}}`;
}

describe("POST /api/tools/extract-text", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await appTest({
      familles: [familleOutils],
      gardes: {
        session: (req) => {
          if (req.headers["x-uid"] === undefined) throw new HttpError(401, "not logged in");
          req.utilisateur = { id: Number(req.headers["x-uid"]), username: null };
        },
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it("rend les mêmes réponses que FastAPI, au texte près (vecteurs)", async () => {
    for (const [i, parties] of V.etapes.entries()) {
      const r = await app.inject({
        method: "POST",
        url: "/api/tools/extract-text",
        headers: { "x-uid": "1", "content-type": `multipart/form-data; boundary=${V.borne}` },
        payload: corps(parties),
      });
      const attendu = V.reponses[i];
      expect(r.statusCode, `étape ${i}`).toBe(attendu?.statut);
      if (attendu?.statut === 422) {
        // 422 (D1): the native layer words the items its own way; the failing field stays the same.
        const locs = (corps: string): unknown[] =>
          (JSON.parse(corps) as { detail: { loc: unknown }[] }).detail.map((d) => d.loc);
        expect(locs(r.body), `étape ${i}`).toEqual(locs(attendu.corps ?? ""));
      } else if (attendu?.corps !== undefined)
        expect(tailleEnPointsDeCode(r.body), `étape ${i}`).toBe(attendu.corps);
      else {
        const octets = Buffer.from(tailleEnPointsDeCode(r.rawPayload.toString("utf-8")), "utf-8");
        expect(octets.length, `étape ${i}`).toBe(attendu?.taille);
        expect(createHash("sha256").update(octets).digest("hex"), `étape ${i}`).toBe(attendu?.empreinte);
      }
    }
  });

  it("size counts UTF-16 units, like the browser's string length", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/api/tools/extract-text",
      headers: { "x-uid": "1", "content-type": `multipart/form-data; boundary=${V.borne}` },
      payload: corps([
        {
          nom: "file",
          fichier: "a.txt",
          type: "text/plain",
          hex: Buffer.from("a😀", "utf-8").toString("hex"),
        },
      ]),
    });
    expect(r.json()).toMatchObject({ content: "a😀", size: 3 });
  });

  it("un anonyme est refusé avant la lecture du formulaire (E15)", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/api/tools/extract-text",
      headers: { "content-type": "multipart/form-data; boundary=x" },
      payload: "pas un formulaire",
    });
    expect(r.statusCode).toBe(401);
  });
});
