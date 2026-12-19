// SPDX-License-Identifier: MIT
/** apps/core/src/images/openai.ts — moteur « OpenAI-compatible » : `/v1/images/generations` et `/edits`, appel synchrone sans file visible. */
import { trimEndChars } from "@elpis/common";

import { CancelledError } from "../llm/client-http";
import { HINT_ADMIN, HORLOGES_SYSTEME, ImageError, toResult, unreadableImage } from "./base";
import type {
  Horloges,
  ImageCapabilities,
  ImageProvider,
  ImageRequest,
  ImageResult,
  ModeleImage,
  SuiviProgres,
} from "./base";
import { engineOrigin } from "./config";
import { parseImageEntry, parseImagesData, parseModelIds } from "./engine-reply-schema";
import { avecClient, fetch, jsonBody, LARGE_BYTES, raiseForStatus } from "./http";
import type { ClientImages } from "./http";

/** Case-insensitive `^gpt-image`: the `i` flag also matches "ı" and "İ". */
const SANS_RESPONSE_FORMAT = /^gpt-[iıİ]mage/iu;
/** Plafond d'une image téléchargée par URL. */
const MAX_DOWNLOAD = 40 * 1024 * 1024;

/** Base « http://h:port », « …/v1 » ou route complète. */
export function endpoint(base: string, suffix: string): string {
  const b = trimEndChars(base || "", "/");
  if (b.endsWith(suffix)) return b;
  if (b.endsWith("/v1")) return b + suffix.slice(3);
  return b + suffix;
}

type OptionsOpenAI = {
  model?: string;
  apiKey?: string;
  timeoutSec?: number;
  verify?: boolean;
  caPem?: string;
  horloges?: Horloges;
};

const annule = (): ImageError => new ImageError("Génération annulée.", { code: "cancelled" });

export class OpenAIProvider implements ImageProvider {
  readonly url: string;
  readonly model: string;
  readonly timeoutSec: number;
  readonly verify: boolean;
  readonly caPem: string;
  private readonly entetes: Record<string, string>;
  private readonly horloges: Horloges;

  constructor(url: string, options: OptionsOpenAI = {}) {
    this.url = trimEndChars(url || "", "/");
    this.model = options.model ?? "";
    this.timeoutSec = Math.trunc(options.timeoutSec ?? 180);
    this.verify = options.verify ?? true;
    this.caPem = options.caPem ?? "";
    this.entetes = options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {};
    this.horloges = options.horloges ?? HORLOGES_SYSTEME;
  }

  private avec<T>(timeout: number, fn: (c: ClientImages) => Promise<T>): Promise<T> {
    return avecClient(timeout, { verify: this.verify, caPem: this.caPem }, fn);
  }

  private endpoint(suffix: string): string {
    if (!this.url) throw new ImageError("Aucune adresse configurée. " + HINT_ADMIN, { code: "unavailable" });
    return endpoint(this.url, suffix);
  }

  async capabilities(signal?: AbortSignal): Promise<ImageCapabilities> {
    const models = await this.listModels(signal);
    return { model: this.model, mode: "img_gen", limits: {}, defaults: {}, models: models.map((m) => m.id) };
  }

  async listModels(signal?: AbortSignal): Promise<ModeleImage[]> {
    const r = await this.avec(10.0, (c) =>
      fetch(c, "GET", this.endpoint("/v1/models"), { headers: this.entetes, signal }),
    );
    raiseForStatus(r, "models");
    const ids = parseModelIds(jsonBody(r, "models"));
    if (ids === null) throw new ImageError("Liste de modèles illisible.", { code: "engine" });
    return ids.sort().map((id) => ({ id, label: id }));
  }

  /** Champs envoyés : `response_format` sauf pour gpt-image (base64 d'office). */
  buildPayload(req: ImageRequest): Record<string, string | number> {
    const p: Record<string, string | number> = {
      prompt: req.prompt,
      n: Math.max(1, req.n),
      size: `${req.width}x${req.height}`,
    };
    if (this.model) p["model"] = this.model;
    if (!SANS_RESPONSE_FORMAT.test(this.model || "")) p["response_format"] = "b64_json";
    return p;
  }

  /** Le délai couvre tout l'appel ; Stop abandonne la requête (le calcul distant continue). */
  async generate(req: ImageRequest, onProgress: SuiviProgres, signal?: AbortSignal): Promise<ImageResult[]> {
    return this.avec(this.timeoutSec, async (c) => {
      await onProgress("generating", null, { started_at: this.horloges.murale() });
      const what = req.initImage ? "images/edits" : "images/generations";
      const r = await this.appelBorne(c, req, signal);
      raiseForStatus(r, what);
      const items = parseImagesData(jsonBody(r, what));
      if (items === null || items.length === 0)
        throw new ImageError("Le moteur n'a renvoyé aucune image.", { code: "engine" });
      const out: ImageResult[] = [];
      for (const item of items.slice(0, Math.max(1, req.n))) {
        const entry = parseImageEntry(item);
        if (entry === null) continue;
        if (entry === "unreadable") throw unreadableImage("an image or its address is not text");
        let raw: Uint8Array | string;
        if (entry.b64 !== "") raw = entry.b64;
        else if (entry.url !== "") raw = await this.download(c, entry.url, signal);
        else continue;
        out.push(toResult(raw, [req.width, req.height], { revisedPrompt: entry.revisedPrompt }));
      }
      if (out.length === 0) throw new ImageError("Le moteur n'a renvoyé aucune image.", { code: "engine" });
      return out;
    });
  }

  /** Requête unique, abandonnée sur Stop ou au-delà du délai de l'administrateur. */
  private async appelBorne(c: ClientImages, req: ImageRequest, signal: AbortSignal | undefined) {
    if (signal?.aborted) throw annule();
    const controleur = new AbortController();
    const couper = (e: ImageError): void => controleur.abort(e);
    const surStop = (): void => couper(annule());
    signal?.addEventListener("abort", surStop, { once: true });
    const minuterie = setTimeout(
      () =>
        couper(new ImageError(`Génération trop longue (plus de ${this.timeoutSec} s).`, { code: "timeout" })),
      Math.max(1, this.timeoutSec * 1000),
    );
    try {
      const charge = this.buildPayload(req);
      if (req.initImage) {
        const champs = Object.entries(charge).map(([k, v]) => [k, String(v)] as const);
        return await fetch(c, "POST", this.endpoint("/v1/images/edits"), {
          headers: this.entetes,
          limit: LARGE_BYTES,
          multipart: {
            champs,
            fichiers: [
              { nom: "image", nomFichier: "source.png", type: "image/png", data: req.initImage },
              ...(req.maskImage === null
                ? []
                : [{ nom: "mask", nomFichier: "mask.png", type: "image/png", data: req.maskImage }]),
            ],
          },
          signal: controleur.signal,
        });
      }
      return await fetch(c, "POST", this.endpoint("/v1/images/generations"), {
        headers: this.entetes,
        limit: LARGE_BYTES,
        json: charge,
        signal: controleur.signal,
      });
    } catch (e) {
      const raison: unknown = controleur.signal.reason;
      if (raison instanceof ImageError && e instanceof CancelledError) throw raison;
      throw e;
    } finally {
      clearTimeout(minuterie);
      signal?.removeEventListener("abort", surStop);
    }
  }

  /** Image renvoyée par URL : téléchargée ici, sans la clé, et seulement sur l'origine du moteur configuré. */
  private async download(c: ClientImages, url: string, signal: AbortSignal | undefined): Promise<Uint8Array> {
    const origin = engineOrigin(url);
    if (!origin || origin !== engineOrigin(this.url))
      throw new ImageError("Adresse d'image invalide renvoyée par le moteur.", {
        code: "engine",
        detail: [...url].slice(0, 200).join(""),
      });
    try {
      const r = await fetch(c, "GET", url, { limit: MAX_DOWNLOAD, signal });
      if (r.statusCode !== 200)
        throw new ImageError("Image introuvable à l'adresse renvoyée.", {
          code: "engine",
          detail: `HTTP ${r.statusCode}`,
        });
      return r.content;
    } catch (e) {
      if (e instanceof CancelledError) throw annule();
      throw e;
    }
  }
}
