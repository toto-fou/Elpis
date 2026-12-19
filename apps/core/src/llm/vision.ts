// SPDX-License-Identifier: MIT
/** apps/core/src/llm/vision.ts — capacité vision d'un modèle (entrée `/v1/models` ou sonde de la cible) et dernière capture par chat. */
import { readFile } from "node:fs/promises";

import { estDict } from "@elpis/common";
import { dimensionsImage } from "@elpis/images";

import { journal } from "../journal";
import { cibleDuContexte } from "./cible";
import { ClientHttp, delais } from "./client-http";
import { metaHasProjector, parseLlamaProps, parseModelList } from "./engine-replies-schema";
import type { ModelEntry } from "./engine-replies-schema";
import {
  LAST_SCREENSHOT,
  VISION_CAPABILITY_CACHE,
  VISION_JPEG_QUALITY,
  VISION_MAX_WIDTH,
  VISION_MODEL_PATTERNS,
} from "./constantes";
import { builtinEngine, currentEngine } from "./moteurs";
import type { EngineRef } from "./moteurs";
import { images } from "./ports";
import { apiRoot, buildHeaders } from "./providers/anthropic";

const log = journal("vision");

/** Vision declared by a `/v1/models` entry (the successive forms of llama.cpp, and those of the providers). */
export function entryHasVision(entry: ModelEntry): boolean {
  return (
    entry.multimodal === true ||
    (entry.capabilities?.includes("vision") ?? false) ||
    (entry.modalities?.includes("image") ?? false) ||
    (entry.architecture?.input_modalities?.includes("image") ?? false) ||
    entry.supports_image_in === true ||
    metaHasProjector(entry.meta)
  );
}

/** L'entrée porte-t-elle des métadonnées de capacité (seulement pour un modèle chargé) ? */
export function entryHasCapabilityMeta(entry: ModelEntry): boolean {
  const raw = entry.raw;
  if (!estDict(raw)) return false;
  if (
    Object.hasOwn(raw, "multimodal") ||
    Object.hasOwn(raw, "capabilities") ||
    Object.hasOwn(raw, "modalities") ||
    Object.hasOwn(raw, "supports_image_in")
  )
    return true;
  return estDict(entry.meta) && Object.keys(entry.meta).length > 0;
}

function parNom(nom: string): boolean {
  const l = nom.toLowerCase();
  return VISION_MODEL_PATTERNS.some((p) => l.includes(p));
}

/** Vision d'un modèle depuis son entrée déjà téléchargée, sans réseau ; jamais de rétrogradation sans métadonnées. */
export function visionFlagFromEntry(entry: ModelEntry): boolean {
  const nom = entry.id;
  let vision = entryHasVision(entry);
  if (!vision) vision = parNom(nom);
  const avant = VISION_CAPABILITY_CACHE.get(nom);
  if (avant === true && !vision && !entryHasCapabilityMeta(entry)) vision = true;
  VISION_CAPABILITY_CACHE.set(nom, vision);
  if (vision && avant !== true) log.info(`Modèle ${nom} détecté comme vision-capable`);
  return vision;
}

/** Address and headers of the model list of the turn's server, in its dialect. */
function modelListRequest(eng: EngineRef): [string, Record<string, string>] {
  const target = cibleDuContexte();
  return target?.wire === "anthropic"
    ? [`${apiRoot(target)}/v1/models?limit=1000`, buildHeaders(target)]
    : [eng.url(eng.profil.chemins.modeles), eng.headerDict()];
}

/** What the server says of a model: its entry of the model list, then the `/props` of llama.cpp (read without loading the model); `null` when it does not say. */
async function declaredVision(eng: EngineRef, modelName: string): Promise<boolean | null> {
  const c = new ClientHttp({ delais: delais(3.0) });
  try {
    const [url, headers] = modelListRequest(eng);
    const list = await c.get(url, { headers });
    const entry =
      list.statusCode === 200 ? parseModelList(list.json())?.find((m) => m.id === modelName) : undefined;
    if (entry !== undefined && entryHasVision(entry)) return true;
    if (!eng.isLlamacpp) return entry === undefined ? null : false;
    const path = `/props?model=${encodeURIComponent(modelName)}&autoload=false`;
    const props = await c.get(eng.url(path), { headers });
    return props.statusCode === 200 ? (parseLlamaProps(props.json())?.modalities?.vision ?? null) : null;
  } catch (e) {
    log.debug(`model vision lookup failed: ${String(e)}`);
    return null;
  } finally {
    await c.aclose();
  }
}

/** Whether a model sees images: cache, then what its server says, then its name; a "no" the server did not confirm is asked again at the next turn. */
export async function modelSupportsVision(modelName: string): Promise<boolean> {
  if (!modelName) return false;
  let eng: EngineRef;
  try {
    eng = currentEngine();
  } catch {
    eng = builtinEngine();
  }
  const key = eng.cacheKey(modelName);
  const known = VISION_CAPABILITY_CACHE.get(key);
  if (known !== undefined) return known;
  const declared = await declaredVision(eng, modelName);
  const vision = declared === true || parNom(modelName);
  if (vision || declared === false) VISION_CAPABILITY_CACHE.set(key, vision);
  if (vision) log.info(`Modèle ${modelName} détecté comme vision-capable`);
  return vision;
}

/** PNG → JPEG réduit à `VISION_MAX_WIDTH` ; sans traitement d'images installé, le PNG passe tel quel (comme sans Pillow). */
export async function downscaleScreenshot(png: Uint8Array): Promise<Uint8Array | null> {
  let port;
  try {
    port = images();
  } catch {
    log.warn("traitement d'images non installé, capture non réduite");
    return png;
  }
  try {
    return await port.reduireCapture(png, VISION_MAX_WIDTH, VISION_JPEG_QUALITY);
  } catch (e) {
    log.warn(`Downscale échoué: ${String(e)}`);
    return null;
  }
}

/** Capture prête pour le modèle : un JPEG déjà réduit (vision du navigateur, par Chromium) passe tel quel, le reste est réduit. */
async function pourLaVision(octets: Uint8Array): Promise<Uint8Array | null> {
  const taille = dimensionsImage(octets, ["JPEG"]);
  return taille !== null && taille[0] <= VISION_MAX_WIDTH ? octets : downscaleScreenshot(octets);
}

const MAX_TRACKED = 32;

/** Garde la dernière capture d'un chat pour le prochain tour vision (LRU de 32). */
export async function trackLastScreenshotForVision(chatKey: string, pngPath: string): Promise<void> {
  try {
    const brut = await readFile(pngPath);
    const reduite = await pourLaVision(brut);
    if (reduite && reduite.length > 0) {
      LAST_SCREENSHOT.delete(chatKey);
      LAST_SCREENSHOT.set(chatKey, reduite);
      while (LAST_SCREENSHOT.size > MAX_TRACKED) {
        const ancienne = LAST_SCREENSHOT.keys().next().value;
        if (ancienne === undefined) break;
        LAST_SCREENSHOT.delete(ancienne);
      }
      log.debug(`Screenshot trackée pour ${chatKey}: ${brut.length} → ${reduite.length} bytes`);
    }
  } catch (e) {
    log.debug(`Track screenshot échoué: ${String(e)}`);
  }
}

/** Dernière capture en URL `data:` JPEG, `null` s'il n'y en a pas. */
export function getLastScreenshotB64(chatKey: string): string | null {
  const octets = LAST_SCREENSHOT.get(chatKey);
  if (!octets || octets.length === 0) return null;
  return `data:image/jpeg;base64,${Buffer.from(octets).toString("base64")}`;
}

export function clearLastScreenshotFor(chatKey: string): void {
  LAST_SCREENSHOT.delete(chatKey);
}
