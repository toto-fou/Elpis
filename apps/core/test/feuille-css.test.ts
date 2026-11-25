// SPDX-License-Identifier: MIT
/** apps/core/test/feuille-css.test.ts — `css/style.css` est servi d'un seul tenant, octet pour octet comme avant le découpage, à l'empreinte de ses parties et en cache immuable. */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";

import { statServi } from "../src/interface/feuille-css";
import { Pages } from "../src/interface/pages";
import { empreinteFichier, servirStatique } from "../src/interface/statiques";
import { appTest } from "./aides";

/** SHA-256 of `frontend/css/style.css` before the split into parts. */
const SHA_AVANT_DECOUPAGE = "6a425d4cc01171d6beb1392a3b14c85be70010db65ebe3fef728e23a60468f37";
const REEL = new URL("../../../frontend", import.meta.url).pathname;
const IMMUABLE = "public, max-age=31536000, immutable";

async function appPour(frontend: string): Promise<FastifyInstance> {
  return appTest({
    familles: [
      {
        nom: "statiques",
        routes: [
          {
            methode: ["GET", "HEAD"],
            chemin: "/static/*",
            processus: ["main"],
            acces: "public",
            montage: true,
            traiter: servirStatique(frontend),
          },
        ],
      },
    ],
  });
}

describe("feuille principale réelle", () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await appPour(REEL);
  });
  afterAll(async () => {
    await app.close();
  });

  it("le corps servi est l'ancien style.css, octet pour octet, en une réponse immuable à son empreinte", async () => {
    const v = empreinteFichier(statServi(REEL, "css/style.css"));
    const r = await app.inject({ method: "GET", url: `/static/css/style.css?v=${v}` });
    expect([r.statusCode, r.headers["content-type"], r.headers["cache-control"]]).toEqual([
      200,
      "text/css; charset=utf-8",
      IMMUABLE,
    ]);
    expect(createHash("sha256").update(r.rawPayload).digest("hex")).toBe(SHA_AVANT_DECOUPAGE);
  });

  it("brotli : même contenu ; ETag : 304 ; autre version : revalidée", async () => {
    const v = empreinteFichier(statServi(REEL, "css/style.css"));
    const br = await app.inject({
      method: "GET",
      url: `/static/css/style.css?v=${v}`,
      headers: { "accept-encoding": "br" },
    });
    expect(br.headers["content-encoding"]).toBe("br");
    expect(createHash("sha256").update(brotliDecompressSync(br.rawPayload)).digest("hex")).toBe(
      SHA_AVANT_DECOUPAGE,
    );
    const r304 = await app.inject({
      method: "GET",
      url: `/static/css/style.css?v=${v}`,
      headers: { "accept-encoding": "br", "if-none-match": String(br.headers["etag"]) },
    });
    expect(r304.statusCode).toBe(304);
    const autre = await app.inject({ method: "GET", url: "/static/css/style.css?v=0" });
    expect(autre.headers["cache-control"]).toBe("no-cache, must-revalidate");
  });

  it("la page lie style.css à la version des parties, la même que celle servie en immuable", () => {
    const html = new Pages(REEL, "B1").rendre("index.html");
    const v = /static\/css\/style\.css\?v=([^"]+)"/.exec(html)?.[1];
    expect(v).toBe(empreinteFichier(statServi(REEL, "css/style.css")));
  });
});

describe("modification d'une partie", () => {
  const racine = mkdtempSync(join(tmpdir(), "elpis-feuille-"));
  let app: FastifyInstance;
  beforeAll(async () => {
    mkdirSync(join(racine, "css"), { recursive: true });
    writeFileSync(join(racine, "css/style.css"), '/* en-tête */\n@import "a.css";\n@import "b.css";\n');
    writeFileSync(join(racine, "css/a.css"), ".a{color:red}\n");
    writeFileSync(join(racine, "css/b.css"), ".b{color:blue}\n");
    app = await appPour(racine);
  });
  afterAll(async () => {
    await app.close();
    rmSync(racine, { recursive: true, force: true });
  });

  it("l'ancienne URL n'est plus immuable et le nouveau contenu part avec la nouvelle empreinte", async () => {
    const v1 = empreinteFichier(statServi(racine, "css/style.css"));
    const avant = await app.inject({ method: "GET", url: `/static/css/style.css?v=${v1}` });
    expect([avant.body, avant.headers["cache-control"]]).toEqual([
      ".a{color:red}\n.b{color:blue}\n",
      IMMUABLE,
    ]);
    writeFileSync(join(racine, "css/b.css"), ".b{color:green;margin:0}\n");
    const v2 = empreinteFichier(statServi(racine, "css/style.css"));
    expect(v2).not.toBe(v1);
    const vieux = await app.inject({ method: "GET", url: `/static/css/style.css?v=${v1}` });
    expect(vieux.headers["cache-control"]).toBe("no-cache, must-revalidate");
    const neuf = await app.inject({ method: "GET", url: `/static/css/style.css?v=${v2}` });
    expect([neuf.body, neuf.headers["cache-control"]]).toEqual([
      ".a{color:red}\n.b{color:green;margin:0}\n",
      IMMUABLE,
    ]);
  });
});
