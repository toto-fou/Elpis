// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-images.ts — console du moteur d'images : test et modèles sur les valeurs du formulaire, état et enregistrement de la clé, rangée dans le coffre pour l'origine du moteur (shared_infra/routes/admin/image.py). */
import { HttpError, safeSlice, trimEndChars } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { schemaCorpsCleImages, schemaCorpsEssaiImages } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import { parseBody } from "@elpis/http";
import type { z } from "zod";

import { journal } from "../journal";
import { ImageError } from "../images/base";
import type { ImageCapabilities } from "../images/base";
import { cleImages, enregistrerCleImages, etatCleImages } from "../images/cle";
import { engineOrigin, getImageConfig, imageReady, PROVIDERS, retirerCleHeritee } from "../images/config";
import type { EngineConfig } from "../images/config";
import { forgetCapabilities, getProvider } from "../images/service";
import type { DefinitionRoute, Famille, Traitement } from "../routes";
import { refusEcritureCle } from "../llm/cle-coffre";
import { origineExacte } from "../secrets/portee";
import type { Acteur } from "../secrets/stockage";
import { acteurDe } from "../secrets/routes";
import type { CoreModule } from "../core-module";

export interface DependancesAdminImages {
  readonly base: Base;
}

const log = journal("admin");

const KEY_MAX = 4096;
const CA_MAX = 64 * 1024;
const SANS_ADRESSE = "Aucune adresse renseignée.";
const ERREUR_INTERNE = "Erreur interne (voir le journal).";

type ImageForm = z.infer<typeof schemaCorpsEssaiImages>;

/** Address without surrounding blanks nor final `/`. */
function normUrl(url: string): string {
  return trimEndChars(url.trim(), "/");
}

/** `verify` off when sent `false`, or as the text `false` or `0`. */
function verifyOf(v: boolean | string): boolean {
  return typeof v === "string" ? !["false", "0"].includes(v.trim().toLowerCase()) : v;
}

/** Configuration enregistrée + surcharges du formulaire ; la clé saisie, sinon celle du coffre si sa portée couvre l'adresse testée. */
async function merged(data: ImageForm, base: Base): Promise<EngineConfig> {
  const cfg: EngineConfig = { ...getImageConfig() };
  const provider = (data.provider ?? "").trim().toLowerCase();
  if ((PROVIDERS as readonly string[]).includes(provider)) cfg.provider = provider;
  if (data.url != null) cfg.url = normUrl(data.url);
  if (data.model != null) cfg.model = data.model.trim();
  if (data.verify != null) cfg.verify = verifyOf(data.verify);
  if (data.ca_pem != null) cfg.ca_pem = safeSlice(data.ca_pem.trim(), 0, CA_MAX);
  const saisie = (data.api_key ?? "").trim();
  cfg.api_key = saisie || (await cleImages(cfg, base));
  cfg.timeout_sec = Math.min(cfg.timeout_sec, 30);
  return cfg;
}

/** Échec du moteur : son message (détail au journal) ; autre erreur : message générique, pile au journal. */
function echec(route: string, e: unknown): string {
  if (e instanceof ImageError) {
    if (e.detail) log.info(`[admin/image/${route}] ${e.message} — ${e.detail}`);
    return e.message;
  }
  log.error({ err: e }, `[admin/image/${route}] erreur inattendue`);
  return ERREUR_INTERNE;
}

async function tester(data: ImageForm, base: Base): Promise<Dict> {
  const saved = getImageConfig();
  const cfg = await merged(data, base);
  const out: Dict = {
    ok: false,
    provider: cfg.provider,
    ...(await etatCleImages(saved, base)),
    enabled: saved.enabled,
    ready: imageReady(saved),
  };
  if (cfg.url === "") {
    out["error"] = SANS_ADRESSE;
    return out;
  }
  forgetCapabilities();
  const t0 = performance.now();
  let caps: ImageCapabilities;
  try {
    caps = await getProvider(cfg).capabilities();
  } catch (e) {
    out["error"] = echec("test", e);
    return out;
  }
  const warnings: string[] = [];
  out["ok"] = true;
  out["latency_ms"] = Math.trunc(performance.now() - t0);
  out["model"] = caps.model || cfg.model;
  out["mode"] = caps.mode;
  out["limits"] = caps.limits;
  out["defaults"] = caps.defaults;
  if (cfg.provider === "sdcpp" && caps.mode !== "" && caps.mode !== "img_gen") {
    out["ok"] = false;
    out["error"] = `Ce sd-server est en mode « ${caps.mode} » : lancez-le avec un modèle d'images.`;
  }
  if (cfg.provider === "openai") {
    const models = caps.models ?? [];
    if (cfg.model === "") warnings.push("Choisissez un modèle.");
    else if (models.length > 0 && !models.includes(cfg.model))
      warnings.push(`Modèle « ${cfg.model} » absent de la liste du service.`);
  }
  if (!saved.enabled) warnings.push("Génération désactivée.");
  if (cfg.url !== saved.url || cfg.provider !== saved.provider || cfg.model !== saved.model)
    warnings.push("Configuration non enregistrée : le test porte sur le formulaire.");
  out["warnings"] = warnings;
  return out;
}

async function modeles(data: ImageForm, base: Base): Promise<Dict> {
  const cfg = await merged(data, base);
  if (cfg.url === "") return { ok: false, models: [], error: SANS_ADRESSE };
  try {
    return { ok: true, models: await getProvider(cfg).listModels() };
  } catch (e) {
    return { ok: false, models: [], error: echec("models", e) };
  }
}

/** Ancienne clé retirée de config.json et de config.json.bak une fois la nouvelle rangée, au mieux (le démarrage de main réessaie). */
async function retirerAncienne(): Promise<void> {
  try {
    await retirerCleHeritee();
  } catch (e) {
    log.warn(
      `[admin/image/key] ancienne clé de config.json non retirée : ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

/** `{api_key, url?}` : clé rangée dans le coffre pour l'origine de `url` (sinon de l'adresse enregistrée), `""` l'efface. */
async function enregistrerCle(
  data: z.infer<typeof schemaCorpsCleImages>,
  base: Base,
  acteur: Acteur,
): Promise<Dict> {
  const key = data.api_key.trim();
  if (key.length > KEY_MAX) throw new HttpError(400, "Clé trop longue.");
  const url = data.url == null ? getImageConfig().url : normUrl(data.url);
  if (key && (!engineOrigin(url) || origineExacte(url) === null))
    throw new HttpError(400, "Renseignez d'abord l'adresse du moteur.");
  try {
    await enregistrerCleImages(base, key, url, acteur);
  } catch (e) {
    const refus = refusEcritureCle(e);
    if (refus !== null) throw new HttpError(refus.statut, refus.message);
    throw e;
  }
  await retirerAncienne();
  forgetCapabilities();
  return { ok: true, ...(await etatCleImages(getImageConfig(), base)) };
}

function route(methode: DefinitionRoute["methode"], chemin: string, traiter: Traitement): DefinitionRoute {
  return { methode, chemin, processus: ["admin"], acces: "admin", traiter };
}

/** Test et modèles répondent toujours 200 avec `ok` (un test raté n'est pas une requête ratée) ; la clé n'est jamais renvoyée. */
export function creerFamilleAdminImages(dep: DependancesAdminImages): Famille {
  const base = dep.base;
  return {
    nom: "admin-images",
    routes: [
      route("POST", "/api/admin/image/test", (req) =>
        tester(parseBody(req, schemaCorpsEssaiImages.optional()) ?? {}, base),
      ),
      route("POST", "/api/admin/image/models", (req) =>
        modeles(parseBody(req, schemaCorpsEssaiImages.optional()) ?? {}, base),
      ),
      route("GET", "/api/admin/image/key", () => etatCleImages(getImageConfig(), base)),
      route("PUT", "/api/admin/image/key", (req) =>
        enregistrerCle(parseBody(req, schemaCorpsCleImages), base, acteurDe(req)),
      ),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-images",
  routes: (ctx) => creerFamilleAdminImages({ base: ctx.base }),
};
