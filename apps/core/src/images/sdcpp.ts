// SPDX-License-Identifier: MIT
/** apps/core/src/images/sdcpp.ts — API native `/sdcpp/v1` de sd-server : soumission, sondage du job (file, avancée réelle), annulation. */
import { randomInt } from "node:crypto";

import { trimEndChars, fixedText } from "@elpis/common";

import { journal } from "../journal";
import { CancelledError } from "../llm/client-http";
import {
  dataUrl,
  HINT_ADMIN,
  HORLOGES_SYSTEME,
  ImageError,
  QUEUE_MAX_S,
  toResult,
  unreadableImage,
} from "./base";
import type {
  Horloges,
  ImageCapabilities,
  ImageProvider,
  ImageRequest,
  ImageResult,
  ModeleImage,
  SuiviProgres,
} from "./base";
import { parseJobId, parseJobState, parseResultImages, parseSdcppCapabilities } from "./engine-reply-schema";
import { avecClient, fetch, jsonBody, LARGE_BYTES, raiseForStatus } from "./http";
import type { ClientImages } from "./http";

const log = journal("image");
/** Sondage rapide au début (une image Turbo sort en quelques secondes), plus lâche ensuite. */
const POLL_FIRST = 0.5;
const POLL_MAX = 2.0;
const TERMINAUX = new Set(["completed", "failed", "cancelled"]);

/** Consecutive polls whose reply names no state: the job is then given up (about 40 s at the slowest polling pace). */
const UNREADABLE_POLLS_MAX = 20;

type OptionsSdcpp = {
  timeoutSec?: number;
  verify?: boolean;
  caPem?: string;
  apiKey?: string;
  horloges?: Horloges;
  /** Cadence de sondage (secondes) : première attente et plafond. */
  sondage?: { premier: number; max: number };
  /** Délais de lecture (secondes) : capacités 10, soumission et sondage 30, annulation 5. */
  delais?: Partial<DelaisSdcpp>;
  /** Graine tirée quand la demande n'en donne pas (1 à 2³¹ − 1). */
  tirerGraine?: () => number;
};

type DelaisSdcpp = { capacites: number; sondage: number; annulation: number };
const DELAIS: DelaisSdcpp = { capacites: 10.0, sondage: 30.0, annulation: 5.0 };

const annule = (): ImageError => new ImageError("Génération annulée.", { code: "cancelled" });

/** Attente interrompue par Stop. */
function dormir(s: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((ok, ko) => {
    if (signal?.aborted) {
      ko(annule());
      return;
    }
    const surStop = (): void => {
      clearTimeout(minuterie);
      ko(annule());
    };
    const minuterie = setTimeout(
      () => {
        signal?.removeEventListener("abort", surStop);
        ok();
      },
      Math.max(0, s * 1000),
    );
    signal?.addEventListener("abort", surStop, { once: true });
  });
}

export class SdcppProvider implements ImageProvider {
  readonly url: string;
  readonly timeoutSec: number;
  readonly verify: boolean;
  readonly caPem: string;
  private readonly entetes: Record<string, string>;
  private readonly horloges: Horloges;
  private readonly sondage: { premier: number; max: number };
  private readonly delais: DelaisSdcpp;
  private readonly tirerGraine: () => number;

  constructor(url: string, options: OptionsSdcpp = {}) {
    this.url = trimEndChars(url || "", "/");
    this.timeoutSec = Math.trunc(options.timeoutSec ?? 180);
    this.verify = options.verify ?? true;
    this.caPem = options.caPem ?? "";
    this.entetes = options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {};
    this.horloges = options.horloges ?? HORLOGES_SYSTEME;
    this.sondage = options.sondage ?? { premier: POLL_FIRST, max: POLL_MAX };
    this.delais = { ...DELAIS, ...options.delais };
    this.tirerGraine = options.tirerGraine ?? (() => randomInt(1, 2 ** 31));
  }

  private avec<T>(timeout: number, fn: (c: ClientImages) => Promise<T>): Promise<T> {
    return avecClient(timeout, { verify: this.verify, caPem: this.caPem }, fn);
  }

  private chemin(path: string): string {
    if (!this.url) throw new ImageError("Aucune adresse configurée. " + HINT_ADMIN, { code: "unavailable" });
    return this.url + path;
  }

  async capabilities(signal?: AbortSignal): Promise<ImageCapabilities> {
    const r = await this.avec(this.delais.capacites, (c) =>
      fetch(c, "GET", this.chemin("/sdcpp/v1/capabilities"), { headers: this.entetes, signal }),
    );
    raiseForStatus(r, "capabilities");
    const caps = parseSdcppCapabilities(jsonBody(r, "capabilities"));
    if (caps === null)
      throw new ImageError("Réponse illisible : est-ce bien un sd-server ?", { code: "engine" });
    return caps;
  }

  async listModels(signal?: AbortSignal): Promise<ModeleImage[]> {
    const nom = (await this.capabilities(signal)).model;
    return [{ id: nom, label: nom || "(modèle chargé)" }];
  }

  /** `img_gen` payload: steps and cfg stay the model's defaults unless the user changes them; a zone edit sends the source as init and reference image with its mask. */
  buildPayload(req: ImageRequest): Record<string, unknown> {
    const p: Record<string, unknown> = {
      prompt: req.prompt,
      width: req.width,
      height: req.height,
      seed: req.seed,
      batch_count: Math.max(1, req.n),
      output_format: "png",
    };
    if (req.negativePrompt) p["negative_prompt"] = req.negativePrompt;
    if (req.steps > 0) p["sample_params"] = { sample_steps: Math.min(req.steps, 200) };
    if (req.initImage && req.initImage.length > 0) {
      const source = dataUrl(req.initImage);
      if (req.maskImage !== null) {
        p["init_image"] = source;
        p["ref_images"] = [source];
        p["mask_image"] = dataUrl(req.maskImage);
        p["strength"] = req.strength;
      } else if (req.editMode === "ref") p["ref_images"] = [source];
      else {
        p["init_image"] = source;
        p["strength"] = Number(
          fixedText(Math.min(Math.max(req.strength !== 0 ? req.strength : 0.75, 0.05), 1.0), 2),
        );
      }
    }
    return p;
  }

  /** Délai de calcul compté depuis le début du calcul ; attente en file bornée à part ; Stop annule le job (en file) ou l'abandonne (en cours). */
  async generate(req: ImageRequest, onProgress: SuiviProgres, signal?: AbortSignal): Promise<ImageResult[]> {
    if (req.seed < 0) req.seed = this.tirerGraine();
    const h = this.horloges;
    const tSubmit = h.monotone();
    return this.avec(this.delais.sondage, async (c) => {
      const r = await this.requete(c, "POST", "/sdcpp/v1/img_gen", { json: this.buildPayload(req) }, signal);
      raiseForStatus(r, "img_gen");
      const jobId = parseJobId(jsonBody(r, "img_gen"));
      if (jobId === null) throw new ImageError("Réponse de soumission illisible.", { code: "engine" });
      let terminal = false;
      let genT0: number | null = null;
      let dernier = "";
      let delai = this.sondage.premier;
      let pollsWithoutState = 0;
      try {
        for (;;) {
          if (signal?.aborted) throw annule();
          const maintenant = h.monotone();
          if (genT0 !== null && maintenant - genT0 > this.timeoutSec)
            throw new ImageError(`Génération trop longue (plus de ${this.timeoutSec} s).`, {
              code: "timeout",
            });
          if (genT0 === null && maintenant - tSubmit > QUEUE_MAX_S + this.timeoutSec)
            throw new ImageError("File d'attente du moteur trop longue.", { code: "busy" });
          const rj = await this.requete(
            c,
            "GET",
            `/sdcpp/v1/jobs/${encodeURIComponent(jobId)}`,
            { limit: LARGE_BYTES },
            signal,
          );
          if (rj.statusCode === 404 || rj.statusCode === 410) {
            terminal = true;
            throw new ImageError("Le moteur a perdu la génération (redémarré ?).", {
              code: "engine",
              status: rj.statusCode,
            });
          }
          raiseForStatus(rj, "jobs");
          const st = parseJobState(jsonBody(rj, "jobs"));
          if (st === null) throw new ImageError("État de génération illisible.", { code: "engine" });
          pollsWithoutState = st.status === null ? pollsWithoutState + 1 : 0;
          if (pollsWithoutState >= UNREADABLE_POLLS_MAX)
            throw new ImageError("État de génération illisible.", { code: "engine" });
          const status = st.status ?? "";
          if (TERMINAUX.has(status)) terminal = true;
          if (status === "completed") return this.resultats(st.result, req);
          if (status === "failed")
            throw new ImageError("Le moteur n'a pas pu générer l'image.", {
              code: "refused",
              detail: [...st.error].slice(0, 300).join(""),
            });
          if (status === "cancelled")
            throw new ImageError("Génération annulée par le moteur.", { code: "cancelled" });
          const info = st.info;
          if (status === "generating" && genT0 === null) {
            const started = info.started_at;
            let lag = started ? Math.max(0.0, h.murale() - started) : 0.0;
            lag = Math.min(lag, h.monotone() - tSubmit);
            genT0 = h.monotone() - lag;
          }
          const position = st.position;
          const cle = JSON.stringify([status, position, info.pct ?? null, info.preview_key ?? null]);
          if (cle !== dernier) {
            dernier = cle;
            delete info.preview_key;
            await onProgress(status || "queued", position, info);
          }
          await dormir(delai, signal);
          delai = Math.min(this.sondage.max, delai * 1.5);
        }
      } catch (e) {
        if (!terminal) await this.annuler(jobId);
        throw e;
      }
    });
  }

  /** Requête d'un job : Stop devient `ImageError` « cancelled ». */
  private async requete(
    c: ClientImages,
    methode: string,
    path: string,
    options: { json?: unknown; limit?: number },
    signal: AbortSignal | undefined,
  ) {
    try {
      return await fetch(c, methode, this.chemin(path), { ...options, headers: this.entetes, signal });
    } catch (e) {
      if (e instanceof CancelledError) throw annule();
      throw e;
    }
  }

  /** Libère le serveur après Stop, délai ou départ du client ; jamais interrompu par un second Stop. */
  private async annuler(jobId: string): Promise<void> {
    let r;
    try {
      r = await this.avec(this.delais.annulation, (c) =>
        fetch(c, "POST", this.chemin(`/sdcpp/v1/jobs/${encodeURIComponent(jobId)}/cancel`), {
          headers: this.entetes,
        }),
      );
    } catch (e) {
      const detail = e instanceof ImageError ? e.detail || e.message : String(e);
      log.info(`annulation du job ${jobId} impossible : ${detail}`);
      return;
    }
    if (r.statusCode === 409) log.info(`job ${jobId} déjà en calcul : abandonné, résultat ignoré`);
  }

  private resultats(result: unknown, req: ImageRequest): ImageResult[] {
    const images = parseResultImages(result);
    if (images === null || images.length === 0)
      throw new ImageError("Le moteur n'a renvoyé aucune image.", { code: "engine" });
    return images.map((raw, i) => {
      if (raw === null) throw unreadableImage("an image is not text");
      return toResult(raw, [req.width, req.height], { seed: req.seed >= 0 ? req.seed + i : null });
    });
  }
}
