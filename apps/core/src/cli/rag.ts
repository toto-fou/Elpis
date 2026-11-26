// SPDX-License-Identifier: MIT
/** apps/core/src/cli/rag.ts — contrôles du RAG pour `./elpis doctor` : extracteur (santé, jeton, magasin partagé), Qdrant, embeddings, reclassement et OCR, lus dans la configuration du core. */
import { randomBytes } from "node:crypto";
import { closeSync, constants, existsSync, openSync, rmSync, writeSync } from "node:fs";
import path from "node:path";

import { configRag, liveConfigValue } from "@elpis/config";
import { ClientEmbeddings, ClientReranker } from "@elpis/rag";

import { getServiceToken, getServiceUrl } from "../rag/client";
import { estNomQdrantRag } from "../rag/magasin";
import { clientQdrant } from "../rag/qdrant";
import { modelesVision } from "../rag/vision";
import type { Sorties } from "./commun";

export type NiveauDiagnostic = "ok" | "warn" | "info";
export interface LigneDiagnostic {
  readonly niveau: NiveauDiagnostic;
  readonly texte: string;
}

export interface DependancesDiagnosticRag {
  readonly fetch?: typeof fetch;
  readonly delaiMs?: number;
  /** Compte du processus (root : aucun fichier n'est écrit dans le magasin). */
  readonly uid?: number;
}

const texteErreur = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 200);

/** Santé, jeton et magasin vus par l'extracteur : un fichier témoin du magasin du core doit lui être lisible. */
async function extracteur(dep: DependancesDiagnosticRag, l: LigneDiagnostic[]): Promise<void> {
  const f = dep.fetch ?? fetch;
  const delai = dep.delaiMs ?? 5_000;
  const url = getServiceUrl();
  if (url === "") {
    l.push({ niveau: "warn", texte: "extracteur du RAG : NON (rag.service_url vide ; ./elpis configure)" });
    return;
  }
  let sante: Record<string, unknown>;
  try {
    const r = await f(`${url}/api/health`, { signal: AbortSignal.timeout(delai) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    sante = (await r.json()) as Record<string, unknown>;
  } catch (e) {
    l.push({
      niveau: "warn",
      texte: `extracteur du RAG (${url}) : NON (${texteErreur(e)} ; ./elpis logs rag)`,
    });
    return;
  }
  const version = typeof sante["version"] === "string" ? ` ${sante["version"]}` : "";
  l.push({ niveau: "ok", texte: `extracteur du RAG (${url}) : version${version || " inconnue"}` });
  if (sante["isolated"] === false)
    l.push({
      niveau: "warn",
      texte:
        "analyses de l'extracteur du RAG : NON isolées, donc refusées (bubblewrap absent ou bloqué : apt install bubblewrap, user namespaces ; rag_app/README.md)",
    });
  if (sante["soffice"] === false)
    l.push({
      niveau: "info",
      texte:
        "extracteur du RAG : LibreOffice absent, pas de pages rendues pour Word, Excel et PowerPoint (paquets apt du groupe apercus-office)",
    });
  const magasin = configRag().store_dir;
  if (!existsSync(magasin)) {
    l.push({ niveau: "info", texte: `magasin du RAG (${magasin}) : pas encore créé (au premier dépôt)` });
    return;
  }
  if ((dep.uid ?? process.getuid?.() ?? -1) === 0) {
    l.push({
      niveau: "info",
      texte:
        "magasin partagé avec l'extracteur : non vérifié sous root (lancez doctor sous le compte de l'application)",
    });
    return;
  }
  const marque = randomBytes(8).toString("hex");
  const nom = `.sonde-doctor-${marque}.txt`;
  const chemin = path.join(magasin, nom);
  try {
    const fd = openSync(
      chemin,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW,
      0o640,
    );
    try {
      writeSync(fd, `sonde ${marque}\n`);
    } finally {
      closeSync(fd);
    }
    const jeton = getServiceToken();
    const r = await f(`${url}/api/extract`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(jeton ? { authorization: `Bearer ${jeton}` } : {}) },
      body: JSON.stringify({ source: nom, ext: ".txt" }),
      signal: AbortSignal.timeout(delai * 4),
    });
    const corps = await r.text();
    if (r.status === 401 || r.status === 403)
      l.push({
        niveau: "warn",
        texte: `jeton du service RAG : NON (refusé par l'extracteur, HTTP ${r.status} ; le core et l'extracteur doivent lire le même user_db/.rag_service_token, ou le même RAG_SERVICE_TOKEN)`,
      });
    else if (r.status === 404 || r.status === 503)
      l.push({
        niveau: "warn",
        texte: `magasin partagé avec l'extracteur : NON (il ne voit pas ${magasin} ; RAG_STORE_DIR différent : ./elpis restart, ou sudo ./elpis service install)`,
      });
    else if (!r.ok || !corps.includes(marque))
      l.push({ niveau: "warn", texte: `extraction d'essai : NON (HTTP ${r.status} ; ./elpis logs rag)` });
    else
      l.push({
        niveau: "ok",
        texte: `magasin partagé avec l'extracteur (${magasin}), jeton accepté, extraction d'essai lue`,
      });
  } catch (e) {
    l.push({ niveau: "warn", texte: `extraction d'essai : NON (${texteErreur(e)})` });
  } finally {
    rmSync(chemin, { force: true });
  }
}

async function qdrant(dep: DependancesDiagnosticRag, l: LigneDiagnostic[]): Promise<void> {
  const url = configRag().qdrant_url;
  const client = clientQdrant(url, {
    delaiMs: dep.delaiMs ?? 5_000,
    ...(dep.fetch ? { fetch: dep.fetch } : {}),
  });
  const s = await client.sante();
  if (!s.ok) {
    l.push({
      niveau: "warn",
      texte: `Qdrant (${url}) : NON (${s.erreur ?? "injoignable"} ; ./elpis logs qdrant)`,
    });
    return;
  }
  let detail = "";
  try {
    const noms = await client.listerCollections();
    const rag = noms.filter((n) => estNomQdrantRag(n)).length;
    detail = `, ${rag} collection(s) du RAG`;
    const autres = noms.length - rag;
    if (autres)
      l.push({
        niveau: "info",
        texte: `Qdrant : ${autres} collection(s) étrangère(s) au RAG intégré`,
      });
  } catch (e) {
    l.push({ niveau: "warn", texte: `Qdrant : liste des collections illisible (${texteErreur(e)})` });
  }
  l.push({ niveau: "ok", texte: `Qdrant (${url}) : version ${s.version ?? "inconnue"}${detail}` });
}

async function embeddings(dep: DependancesDiagnosticRag, l: LigneDiagnostic[]): Promise<void> {
  const e = configRag().embed;
  if (e.url === "") {
    l.push({
      niveau: "info",
      texte: "RAG désactivé : aucun serveur d'embeddings (console › RAG › Embeddings, ou ./elpis configure)",
    });
    return;
  }
  try {
    const dim = await new ClientEmbeddings({
      url: e.url,
      modele: e.model,
      cleApi: e.api_key,
      delaiMs: dep.delaiMs ?? 10_000,
      reprises: 0,
      ...(dep.fetch ? { fetch: dep.fetch } : {}),
    }).sonderDimension({ reprises: 0 });
    l.push({
      niveau: "ok",
      texte: `serveur d'embeddings (${e.url}) : modèle ${e.model}, vecteurs de ${dim} dimensions`,
    });
  } catch (err) {
    l.push({
      niveau: "warn",
      texte: `serveur d'embeddings (${e.url}, modèle ${e.model}) : NON (${texteErreur(err)} ; les dépôts attendent ce serveur)`,
    });
  }
}

async function options(dep: DependancesDiagnosticRag, l: LigneDiagnostic[]): Promise<void> {
  const c = configRag();
  if (c.reranker.enabled && c.reranker.url !== "")
    try {
      await new ClientReranker({
        url: c.reranker.url,
        modele: c.reranker.model,
        delaiMs: dep.delaiMs ?? 10_000,
        ...(dep.fetch ? { fetch: dep.fetch } : {}),
      }).classer("sonde", ["premier", "second"], { topN: 2 });
      l.push({ niveau: "ok", texte: `reclassement (${c.reranker.url}) : modèle ${c.reranker.model}` });
    } catch (err) {
      l.push({ niveau: "warn", texte: `reclassement (${c.reranker.url}) : NON (${texteErreur(err)})` });
    }
  if (c.ocr.url !== "") {
    const vus = await modelesVision(c.ocr.url, c.ocr.api_key, dep.delaiMs ?? 10_000);
    if ("erreur" in vus) l.push({ niveau: "warn", texte: `OCR (${c.ocr.url}) : NON (${vus.erreur})` });
    else if (c.ocr.model !== "" && vus.modeles.length && !vus.modeles.includes(c.ocr.model))
      l.push({
        niveau: "warn",
        texte: `OCR (${c.ocr.url}) : NON (le modèle ${c.ocr.model} n'est pas servi)`,
      });
    else l.push({ niveau: "ok", texte: `OCR (${c.ocr.url}) : ${vus.modeles.length} modèle(s) annoncé(s)` });
  }
}

/** Aperçus Office sans isolation (`office_preview.isolation = "none"`) : à corriger. */
function office(l: LigneDiagnostic[]): void {
  if (String(liveConfigValue("office_preview.isolation", "auto")).trim().toLowerCase() === "none")
    l.push({
      niveau: "warn",
      texte:
        'aperçus Office : SANS isolation (office_preview.isolation = "none" : à retirer, bubblewrap requis)',
    });
}

/** Lignes du diagnostic, dans l'ordre : extracteur, Qdrant, embeddings, puis reclassement et OCR s'ils sont configurés. */
export async function diagnosticRag(dep: DependancesDiagnosticRag = {}): Promise<LigneDiagnostic[]> {
  const l: LigneDiagnostic[] = [];
  await extracteur(dep, l);
  await qdrant(dep, l);
  await embeddings(dep, l);
  await options(dep, l);
  office(l);
  return l;
}

/** `rag` : une ligne « niveau<TAB>texte » par contrôle ; code 1 si un contrôle a échoué. */
export async function commandeDiagnosticRag(s: Sorties, dep: DependancesDiagnosticRag = {}): Promise<number> {
  const lignes = await diagnosticRag(dep);
  for (const x of lignes) s.sortie(`${x.niveau}\t${x.texte.replace(/[\t\n]/gu, " ")}\n`);
  return lignes.some((x) => x.niveau === "warn") ? 1 : 0;
}
