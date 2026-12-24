// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-images.ts — console of the image and video engines: test and models on the values of the form, state and saving of the image engine's key, kept in the vault for the origin of the engine. */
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
import {
  engineOrigin,
  getImageConfig,
  getVideoConfig,
  imageReady,
  PROVIDERS,
  retirerCleHeritee,
} from "../images/config";
import type { ConfigImage, EngineConfig } from "../images/config";
import { VIDEO_MODE } from "../images/engine-reply-schema";
import { forgetCapabilities, getProvider } from "../images/service";
import type { DefinitionRoute, Famille, Traitement } from "../routes";
import { refusEcritureCle } from "../llm/cle-coffre";
import { exactHttpOrigin } from "../secrets/scope";
import type { Acteur } from "../secrets/stockage";
import { acteurDe } from "../secrets/routes";
import type { CoreModule } from "../core-module";

interface DependancesAdminImages {
  readonly base: Base;
}

const log = journal("admin");

const KEY_MAX = 4096;
const CA_MAX = 64 * 1024;
const NO_ADDRESS = "Aucune adresse renseignée.";
const INTERNAL_ERROR = "Erreur interne (voir le journal).";

type ImageForm = z.infer<typeof schemaCorpsEssaiImages>;

/** Address without surrounding blanks nor final `/`. */
function normUrl(url: string): string {
  return trimEndChars(url.trim(), "/");
}

/** `verify` off when sent `false`, or as the text `false` or `0`. */
function verifyOf(v: boolean | string): boolean {
  return typeof v === "string" ? !["false", "0"].includes(v.trim().toLowerCase()) : v;
}

/** The saved configuration and what the form replaces in it; the key typed, else the vault's when its scope covers the tested address. */
async function merged(data: ImageForm, saved: ConfigImage, base: Base): Promise<EngineConfig> {
  const cfg: EngineConfig = { ...saved };
  const provider = (data.provider ?? "").trim().toLowerCase();
  if ((PROVIDERS as readonly string[]).includes(provider)) cfg.provider = provider;
  if (data.url != null) cfg.url = normUrl(data.url);
  if (data.model != null) cfg.model = data.model.trim();
  if (data.verify != null) cfg.verify = verifyOf(data.verify);
  if (data.ca_pem != null) cfg.ca_pem = safeSlice(data.ca_pem.trim(), 0, CA_MAX);
  const typed = (data.api_key ?? "").trim();
  cfg.api_key = typed || (await cleImages(cfg, base));
  cfg.timeout_sec = Math.min(cfg.timeout_sec, 30);
  return cfg;
}

/** Failure of the engine: its message (detail in the log); any other error: a generic message, its stack in the log. */
function failureText(route: string, e: unknown): string {
  if (e instanceof ImageError) {
    if (e.detail) log.info(`[admin/image/${route}] ${e.message} — ${e.detail}`);
    return e.message;
  }
  log.error({ err: e }, `[admin/image/${route}] unexpected error`);
  return INTERNAL_ERROR;
}

/** Tries the engine of the form; `mode`: what its sd-server must run. */
async function tryEngine(
  data: ImageForm,
  saved: ConfigImage,
  mode: "img_gen" | typeof VIDEO_MODE,
  base: Base,
): Promise<Dict> {
  const cfg = await merged(data, saved, base);
  const out: Dict = {
    ok: false,
    provider: cfg.provider,
    ...(await etatCleImages(saved, base)),
    enabled: saved.enabled,
    ready: imageReady(saved),
  };
  if (cfg.url === "") {
    out["error"] = NO_ADDRESS;
    return out;
  }
  forgetCapabilities();
  const t0 = performance.now();
  let caps: ImageCapabilities;
  try {
    caps = await getProvider(cfg).capabilities();
  } catch (e) {
    out["error"] = failureText("test", e);
    return out;
  }
  const warnings: string[] = [];
  out["ok"] = true;
  out["latency_ms"] = Math.trunc(performance.now() - t0);
  out["model"] = caps.model || cfg.model;
  out["mode"] = caps.mode;
  out["limits"] = caps.limits;
  out["defaults"] = caps.defaults;
  if (cfg.provider === "sdcpp" && caps.mode !== "" && caps.mode !== mode) {
    out["ok"] = false;
    out["error"] =
      mode === VIDEO_MODE
        ? `This sd-server runs in "${caps.mode}" mode: start it with a video model.`
        : `Ce sd-server est en mode « ${caps.mode} » : lancez-le avec un modèle d'images.`;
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

async function listModels(data: ImageForm, base: Base): Promise<Dict> {
  const cfg = await merged(data, getImageConfig(), base);
  if (cfg.url === "") return { ok: false, models: [], error: NO_ADDRESS };
  try {
    return { ok: true, models: await getProvider(cfg).listModels() };
  } catch (e) {
    return { ok: false, models: [], error: failureText("models", e) };
  }
}

/** The former key removed from config.json and config.json.bak once the new one is kept, best effort (the start of main tries again). */
async function removeFormerKey(): Promise<void> {
  try {
    await retirerCleHeritee();
  } catch (e) {
    log.warn(
      `[admin/image/key] former key of config.json not removed: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

/** `{api_key, url?}`: key kept in the vault for the origin of `url` (else of the saved address), `""` clears it. */
async function saveKey(data: z.infer<typeof schemaCorpsCleImages>, base: Base, actor: Acteur): Promise<Dict> {
  const key = data.api_key.trim();
  if (key.length > KEY_MAX) throw new HttpError(400, "Clé trop longue.");
  const url = data.url == null ? getImageConfig().url : normUrl(data.url);
  if (key && (!engineOrigin(url) || exactHttpOrigin(url) === null))
    throw new HttpError(400, "Renseignez d'abord l'adresse du moteur.");
  try {
    await enregistrerCleImages(base, key, url, actor);
  } catch (e) {
    const refusal = refusEcritureCle(e);
    if (refusal !== null) throw new HttpError(refusal.statut, refusal.message);
    throw e;
  }
  await removeFormerKey();
  forgetCapabilities();
  return { ok: true, ...(await etatCleImages(getImageConfig(), base)) };
}

function route(method: DefinitionRoute["methode"], path: string, handle: Traitement): DefinitionRoute {
  return { methode: method, chemin: path, processus: ["admin"], acces: "admin", traiter: handle };
}

/** Tests and models always answer 200 with `ok` (a failed test is not a failed request); the key is never sent back. */
export function creerFamilleAdminImages(dep: DependancesAdminImages): Famille {
  const base = dep.base;
  return {
    nom: "admin-images",
    routes: [
      route("POST", "/api/admin/image/test", (req) =>
        tryEngine(parseBody(req, schemaCorpsEssaiImages.optional()) ?? {}, getImageConfig(), "img_gen", base),
      ),
      route("POST", "/api/admin/video/test", (req) =>
        tryEngine(
          parseBody(req, schemaCorpsEssaiImages.optional()) ?? {},
          getVideoConfig().engine,
          VIDEO_MODE,
          base,
        ),
      ),
      route("POST", "/api/admin/image/models", (req) =>
        listModels(parseBody(req, schemaCorpsEssaiImages.optional()) ?? {}, base),
      ),
      route("GET", "/api/admin/image/key", () => etatCleImages(getImageConfig(), base)),
      route("PUT", "/api/admin/image/key", (req) =>
        saveKey(parseBody(req, schemaCorpsCleImages), base, acteurDe(req)),
      ),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-images",
  routes: (ctx) => creerFamilleAdminImages({ base: ctx.base }),
};
