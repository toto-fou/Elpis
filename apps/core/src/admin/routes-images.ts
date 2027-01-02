// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-images.ts — console of the image and video engines: test and models on the values of the form, state and saving of the image engine's key, kept in the vault for the origin of the engine. */
import { errorMessage, HttpError, safeSlice, trimEndChars } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { schemaCorpsCleImages, schemaCorpsEssaiImages } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import { parseBody } from "@elpis/http";
import type { z } from "zod";

import { journal } from "../journal";
import { t } from "../language";
import { ImageError } from "../images/base";
import type { ImageCapabilities } from "../images/base";
import { cleImages, enregistrerCleImages, etatCleImages } from "../images/cle";
import { engineOrigin, getImageConfig, getVideoConfig, PROVIDERS, retirerCleHeritee } from "../images/config";
import type { ConfigImage, EngineConfig } from "../images/config";
import { VIDEO_MODE } from "../images/engine-reply-schema";
import { forgetCapabilities, getProvider } from "../images/service";
import { routesOf } from "../routes";
import type { Famille } from "../routes";
import { refusEcritureCle } from "../llm/cle-coffre";
import { exactHttpOrigin } from "../secrets/scope";
import type { Acteur } from "../secrets/stockage";
import type { CoreModule } from "../core-module";
import { requestActor } from "../audit-log/auditer";

interface DependancesAdminImages {
  readonly base: Base;
}

const log = journal("admin");

const KEY_MAX = 4096;
const CA_MAX = 64 * 1024;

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
  const provider = PROVIDERS.find((p) => p === (data.provider ?? "").trim().toLowerCase());
  if (provider !== undefined) cfg.provider = provider;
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
  return t("server:engine_test.see_log");
}

/** Tries the engine of the form; `mode`: what its sd-server must run. */
async function tryEngine(
  data: ImageForm,
  saved: ConfigImage,
  mode: "img_gen" | typeof VIDEO_MODE,
  base: Base,
): Promise<Dict> {
  const cfg = await merged(data, saved, base);
  if (cfg.url === "") return { ok: false, error: t("server:engine_test.no_address") };
  forgetCapabilities();
  const t0 = performance.now();
  let caps: ImageCapabilities;
  try {
    caps = await getProvider(cfg).capabilities();
  } catch (e) {
    return { ok: false, error: failureText("test", e) };
  }
  if (cfg.provider === "sdcpp" && caps.mode !== "" && caps.mode !== mode) {
    const wrong =
      mode === VIDEO_MODE ? "server:engine_test.sd_server_video" : "server:engine_test.sd_server_images";
    return { ok: false, error: t(wrong, { mode: caps.mode }) };
  }
  const warnings: string[] = [];
  const models = caps.models ?? [];
  if (cfg.provider === "openai" && cfg.model === "") warnings.push(t("server:engine_test.choose_model"));
  else if (cfg.provider === "openai" && models.length > 0 && !models.includes(cfg.model))
    warnings.push(t("server:engine_test.model_not_listed", { model: cfg.model }));
  return {
    ok: true,
    latency_ms: Math.trunc(performance.now() - t0),
    model: caps.model || cfg.model,
    limits: caps.limits,
    warnings,
  };
}

async function listModels(data: ImageForm, base: Base): Promise<Dict> {
  const cfg = await merged(data, getImageConfig(), base);
  if (cfg.url === "") return { ok: false, models: [], error: t("server:engine_test.no_address") };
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
    log.warn(`[admin/image/key] former key of config.json not removed: ${errorMessage(e)}`);
  }
}

/** `{api_key, url?}`: key kept in the vault for the origin of `url` (else of the saved address), `""` clears it. */
async function saveKey(data: z.infer<typeof schemaCorpsCleImages>, base: Base, actor: Acteur): Promise<Dict> {
  const key = data.api_key.trim();
  if (key.length > KEY_MAX) throw new HttpError(400, "The key is too long.");
  const url = data.url == null ? getImageConfig().url : normUrl(data.url);
  if (key && (!engineOrigin(url) || exactHttpOrigin(url) === null))
    throw new HttpError(400, "Enter the address of the engine first.");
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

const route = routesOf(["admin"], "admin");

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
        saveKey(parseBody(req, schemaCorpsCleImages), base, requestActor(req)),
      ),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-images",
  routes: (ctx) => creerFamilleAdminImages({ base: ctx.base }),
};
