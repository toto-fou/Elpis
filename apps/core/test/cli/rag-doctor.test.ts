// SPDX-License-Identifier: MIT
/** apps/core/test/cli/rag-doctor.test.ts — `exploitation.mjs rag` (./elpis doctor) : extracteur, jeton et magasin partagés, Qdrant, embeddings, OCR ; un message clair par cas. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { isErrno } from "@elpis/common";

import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { commandeDiagnosticRag, diagnosticRag } from "../../src/cli/rag";
import { dossiersRag } from "../../src/cli/diagnostic";
import { demarrerFauxEmbeddings } from "../rag/aides-indexation";
import type { FauxEmbeddings } from "../rag/aides-indexation";

const JETON = "jeton-doctor";
let dossier: string;
let magasin: string;
let restaurer: () => void;
let emb: FauxEmbeddings;
const serveurs: Server[] = [];
/** Faux extracteur : santé, puis extraction d'un fichier relu dans SA racine (qui peut différer de celle du core). */
const ext = { url: "", racine: "", jeton: JETON, sante: 200, isole: true, modes: [] as number[] };
const qdrant = {
  url: "",
  ok: true,
  liste: true,
  noms: ["elpis_3f9a1c2e5b7d4e8f9a0b1c2d3e4f5a6b", "documents"],
};

async function ecouter(s: Server): Promise<string> {
  serveurs.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}

function config(rag: Record<string, unknown> = {}, autres: Record<string, unknown> = {}): void {
  writeFileSync(
    join(dossier, "config.json"),
    JSON.stringify({
      ...autres,
      rag: {
        store_dir: magasin,
        service_url: ext.url,
        service_token: JETON,
        qdrant_url: qdrant.url,
        embed: { url: emb.url, model: "m1", timeout_s: 5 },
        ...rag,
      },
    }),
  );
  invalidateConfigCache();
}

beforeAll(async () => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-rag-doctor-"));
  magasin = join(dossier, "magasin");
  restaurer = surchargerConfig({
    CONFIG_JSON_PATH: join(dossier, "config.json"),
    DB_PATH: join(dossier, "user_db", "app.db"),
  });
  emb = await demarrerFauxEmbeddings();
  ext.url = await ecouter(
    createServer((req, res) => {
      if (req.url === "/api/health") {
        res.writeHead(ext.sante, { "content-type": "application/json" });
        res.end(
          JSON.stringify({ ok: true, version: "3.0.0", soffice: false, isolated: ext.isole, ocr: true }),
        );
        return;
      }
      let corps = "";
      req.on("data", (c: Buffer) => (corps += c.toString()));
      req.on("end", () => {
        if (req.headers["authorization"] !== `Bearer ${ext.jeton}`) return void res.writeHead(403).end();
        const { source } = JSON.parse(corps) as { source: string };
        let texte: string;
        try {
          ext.modes.push(statSync(join(ext.racine, source)).mode & 0o777);
          texte = readFileSync(join(ext.racine, source), "utf8");
        } catch (e) {
          if (!isErrno(e, "ENOENT")) throw e;
          return void res
            .writeHead(404, { "content-type": "application/json" })
            .end('{"detail":{"code":"not_found"}}');
        }
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        res.end(
          `${JSON.stringify({ type: "result", meta: {}, blocks: [{ kind: "paragraph", text: texte }] })}\n`,
        );
      });
    }),
  );
  qdrant.url = await ecouter(
    createServer((req, res) => {
      if (!qdrant.ok) return void res.writeHead(500).end();
      if (!qdrant.liste && req.url === "/collections") return void res.writeHead(500).end();
      res.writeHead(200, { "content-type": "application/json" });
      if (req.url === "/") res.end(JSON.stringify({ title: "qdrant", version: "1.16.3" }));
      else if (req.url === "/healthz") res.end("ok");
      else res.end(JSON.stringify({ result: { collections: qdrant.noms.map((name) => ({ name })) } }));
    }),
  );
});

afterAll(async () => {
  restaurer();
  await emb.arreter();
  for (const s of serveurs) await new Promise((r) => s.close(r));
  rmSync(dossier, { recursive: true, force: true });
});

beforeEach(() => {
  rmSync(magasin, { recursive: true, force: true });
  mkdirSync(magasin, { mode: 0o700 });
  Object.assign(ext, { racine: magasin, jeton: JETON, sante: 200, isole: true });
  qdrant.ok = true;
  qdrant.liste = true;
  emb.panne = false;
  config();
});

const niveaux = async (): Promise<string[]> =>
  (await diagnosticRag({ delaiMs: 2_000 })).map((l) => `${l.niveau} ${l.texte}`);

describe("./elpis doctor : RAG", () => {
  it("aperçus Office sans isolation : au rouge", async () => {
    expect((await niveaux()).join("\n")).not.toMatch(/aperçus Office/u);
    config({}, { office_preview: { isolation: "none" } });
    expect((await niveaux()).join("\n")).toMatch(/warn aperçus Office : SANS isolation/u);
    config({}, { office_preview: { isolation: " None\n" } });
    expect((await niveaux()).join("\n")).toMatch(/warn aperçus Office : SANS isolation/u);
    config({}, { office_preview: { isolation: ["none"] } });
    expect((await niveaux()).join("\n")).toMatch(/warn aperçus Office : SANS isolation/u);
  });

  it("tout va bien : extracteur, magasin partagé et jeton, Qdrant, embeddings ; aucun fichier témoin laissé", async () => {
    const l = await niveaux();
    expect(l.filter((x) => x.startsWith("warn"))).toEqual([]);
    expect(l.join("\n")).toMatch(/ok extracteur du RAG .* version 3\.0\.0/u);
    expect(l.join("\n")).toMatch(/info extracteur du RAG : LibreOffice absent/u);
    expect(l.join("\n")).toContain(`ok magasin partagé avec l'extracteur (${magasin}), jeton accepté`);
    expect(l.join("\n")).toMatch(/ok Qdrant .* version 1\.16\.3, 1 collection\(s\) du RAG/u);
    expect(l.join("\n")).toMatch(/info Qdrant : 1 collection\(s\) étrangère/u);
    expect(l.join("\n")).toMatch(/ok serveur d'embeddings .* modèle m1, vecteurs de 8 dimensions/u);
    // Comptes séparés : l'extracteur lit le témoin par le groupe du magasin.
    expect((ext.modes.at(-1) ?? 0) & 0o040).toBe(0o040);
    expect(readdirSync(magasin)).toEqual([]);
    const sortie: string[] = [];
    expect(await commandeDiagnosticRag({ sortie: (t) => sortie.push(t), erreur: () => undefined })).toBe(0);
    expect(sortie.every((t) => /^(ok|warn|info)\t[^\t\n]+\n$/u.test(t))).toBe(true);
  });

  it("jeton refusé, magasin différent, analyses non isolées, extracteur arrêté ou non configuré : un avertissement qui dit quoi faire", async () => {
    ext.jeton = "autre";
    expect((await niveaux()).join("\n")).toMatch(/warn jeton du service RAG : NON .*rag_service_token/u);
    ext.jeton = JETON;
    ext.racine = join(dossier, "ailleurs");
    expect((await niveaux()).join("\n")).toMatch(
      /warn magasin partagé avec l'extracteur : NON .*RAG_STORE_DIR/u,
    );
    ext.isole = false;
    expect((await niveaux()).join("\n")).toMatch(
      /warn analyses de l'extracteur du RAG : NON isolées, donc refusées .*bubblewrap/u,
    );
    ext.isole = true;
    ext.sante = 500;
    expect((await niveaux()).join("\n")).toMatch(
      /warn extracteur du RAG .* NON \(HTTP 500 ; \.\/elpis logs rag\)/u,
    );
    config({ service_url: "" });
    expect((await niveaux()).join("\n")).toContain("warn extracteur du RAG : NON (rag.service_url vide");
    expect(readdirSync(magasin)).toEqual([]);
  });

  it("sous root, rien n'est écrit dans le magasin ; magasin pas encore créé : dit sans échec", async () => {
    const l = (await diagnosticRag({ delaiMs: 2_000, uid: 0 })).map((x) => `${x.niveau} ${x.texte}`);
    expect(l.join("\n")).toContain("info magasin partagé avec l'extracteur : non vérifié sous root");
    rmSync(magasin, { recursive: true });
    expect((await niveaux()).join("\n")).toContain("pas encore créé");
  });

  it("liste des collections illisible alors que Qdrant est sain : info, sans changer le code de sortie", async () => {
    qdrant.liste = false;
    const l = (await niveaux()).join("\n");
    expect(l).toMatch(/info Qdrant : liste des collections illisible/u);
    expect(l).toMatch(/ok Qdrant \(.*\) : version 1\.16\.3/u);
  });

  it("Qdrant en panne, embeddings non configurés ou en panne, OCR configuré", async () => {
    qdrant.ok = false;
    emb.panne = true;
    let l = (await niveaux()).join("\n");
    expect(l).toMatch(/warn Qdrant .* NON .*\.\/elpis logs qdrant/u);
    expect(l).toMatch(/warn serveur d'embeddings .* NON/u);
    config({ embed: { url: "" }, ocr: { url: emb.url } });
    l = (await niveaux()).join("\n");
    expect(l).toContain("info RAG désactivé : aucun serveur d'embeddings");
    expect(l).toMatch(/OCR \(http:\/\/127\.0\.0\.1:\d+\)/u);
    const sortie: string[] = [];
    expect(await commandeDiagnosticRag({ sortie: (t) => sortie.push(t), erreur: () => undefined })).toBe(1);
  });

  it("dossiers donnés au lanceur : magasin de la configuration, cache à côté (RAG_CACHE_DIR prioritaire)", () => {
    expect(dossiersRag({})).toEqual({ magasin, cache: `${magasin}-cache` });
    expect(dossiersRag({ RAG_CACHE_DIR: "/srv/cache" }).cache).toBe("/srv/cache");
  });
});
