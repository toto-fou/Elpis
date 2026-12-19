// SPDX-License-Identifier: MIT
/** apps/core/src/images/service.ts — orchestration: configured engine, cached capabilities, validation, slots of the image queue, generation, store. */
import { createHash } from "node:crypto";

import { warnThrottled, safeSlice, fixedText, integerFromText, decimalFromText } from "@elpis/common";
import type { Base } from "@elpis/db";
import { prepareSource } from "@elpis/images";
import type { Dict } from "@elpis/common";

import { base as baseApp } from "../base";
import { journal } from "../journal";
import { LLMQueueAborted } from "../llm/scheduler";
import type { Priorite, Slot } from "../llm/scheduler";
import { HORLOGES_SYSTEME, ImageError, imageRequest, QUEUE_MAX_S } from "./base";
import type { Horloges, ImageProvider, ImageRequest, ImageResult, InfoProgres, SuiviProgres } from "./base";
import { cleImages } from "./cle";
import { effectiveMaxN, features, parseSize, roundStep } from "./config";
import type { ConfigImage, EngineConfig } from "./config";
import { readEngineLimits } from "./engine-reply-schema";
import { recentTimings, requestsAfter, saveImages } from "./magasin";
import type { ImageLineage, RefImage } from "./magasin";
import { OpenAIProvider } from "./openai";
import { fileImages, PREFIXE_SERVEUR_IMAGES, reglerCapacite } from "./ports";
import { SdcppProvider } from "./sdcpp";

const log = journal("image");

export const PROMPT_MAX = 4000;
export const NEGATIVE_MAX = 2000;
export { SOURCE_MAX_BYTES } from "@elpis/images";

const CAPS_TTL = 60.0;
const CAPS_FAIL_TTL = 10.0;
const capsCache = new Map<string, [number, Dict | ImageError]>();
/** The one model name of an image server in the queue: changing its model does not make the running jobs wait. */
const QUEUE_MODEL = "image";

const sec = (): number => performance.now() / 1000;

/** Client of the configured engine, with the key `cfg` carries (`api_key`: the console's form, or the vault's key set by `withKey`). */
export function getProvider(cfg: Readonly<EngineConfig>, horloges?: Horloges): ImageProvider {
  const common = {
    timeoutSec: cfg.timeout_sec,
    verify: cfg.verify,
    caPem: cfg.ca_pem,
    apiKey: cfg.api_key ?? "",
    ...(horloges === undefined ? {} : { horloges }),
  };
  if (cfg.provider === "openai") return new OpenAIProvider(cfg.url, { model: cfg.model, ...common });
  return new SdcppProvider(cfg.url, common);
}

/** `cfg` with the vault's key for its address, unless one is already given (the console's form). */
async function withKey(cfg: Readonly<EngineConfig>): Promise<Readonly<EngineConfig>> {
  return cfg.api_key !== undefined ? cfg : { ...cfg, api_key: await cleImages(cfg) };
}

function capsKey(cfg: Readonly<EngineConfig>): string {
  const ca = createHash("sha256").update(cfg.ca_pem, "utf-8").digest("hex").slice(0, 12);
  return JSON.stringify([cfg.url, cfg.provider, String(cfg.verify), ca]);
}

/** A sd-server's capabilities, kept 60 s (a failed connection 10 s); `{}` for an OpenAI service or an unexpected answer. */
export async function capabilities(cfg: Readonly<EngineConfig>, signal?: AbortSignal): Promise<Dict> {
  if (cfg.provider !== "sdcpp") return {};
  const k = capsKey(cfg);
  const now = sec();
  const known = capsCache.get(k);
  if (known !== undefined) {
    const age = now - known[0];
    if (known[1] instanceof ImageError) {
      if (age < CAPS_FAIL_TTL) throw known[1];
    } else if (age < CAPS_TTL) return known[1];
  }
  let caps: Dict;
  try {
    caps = await getProvider(await withKey(cfg)).capabilities(signal);
  } catch (e) {
    if (e instanceof ImageError) {
      if (e.code === "unavailable" || e.code === "timeout") {
        capsCache.set(k, [now, e]);
        throw e;
      }
      log.info(`capabilities unavailable: ${e.detail || e.message}`);
      return {};
    }
    throw e;
  }
  capsCache.set(k, [now, caps]);
  return caps;
}

/** The last capabilities a sd-server gave, however old, without asking it; `null` when there are none. */
export function knownCapabilities(cfg: Readonly<EngineConfig>): Dict | null {
  const known = capsCache.get(capsKey(cfg))?.[1];
  return known === undefined || known instanceof ImageError ? null : known;
}

/** After a change of configuration (the console's test). */
export function forgetCapabilities(): void {
  capsCache.clear();
}

/** An integer option written as a number or as number text; anything else gives `fallback`. */
function wholeOr(v: unknown, fallback: number): number {
  const n =
    typeof v === "number"
      ? v
      : typeof v === "string"
        ? integerFromText(v, { zeroFraction: true })
        : undefined;
  return n !== undefined && Number.isSafeInteger(n) ? n : fallback;
}

const refusal = (message: string): ImageError => new ImageError(message, { code: "invalid", status: 400 });

/** Checks the request (`ImageError` invalid, 400); the options the engine does not understand are ignored. */
export async function buildRequest(
  cfg: Readonly<EngineConfig>,
  prompt: unknown,
  opts: Readonly<Dict>,
  caps: Readonly<Dict> | null = null,
  source: Uint8Array | null = null,
): Promise<ImageRequest> {
  const text = (typeof prompt === "string" ? prompt : "").trim();
  if (!text) throw refusal("Décrivez l'image à générer.");
  if (text.length > PROMPT_MAX) throw refusal(`Description trop longue (${PROMPT_MAX} caractères au plus).`);
  const side = cfg.default_side;
  const wh = parseSize(
    typeof opts["size"] === "string" && opts["size"] !== "" ? opts["size"] : `${side}x${side}`,
  );
  if (wh === null) throw refusal("Format d'image invalide.");
  let [w, h] = wh;
  if (cfg.size_policy === "fixed") {
    if (!cfg.sizes.includes(`${w}x${h}`))
      throw refusal("Taille non proposée par ce moteur : " + cfg.sizes.join(", ") + ".");
  } else {
    [w, h] = [roundStep(w), roundStep(h)];
    const maxSide = cfg.max_side;
    if (Math.max(w, h) > maxSide) throw refusal(`Image trop grande : ${maxSide} px au plus par côté.`);
  }
  const limits = readEngineLimits(caps);
  for (const [val, low, high, label] of [
    [w, limits.min_width, limits.max_width, "Largeur"],
    [h, limits.min_height, limits.max_height, "Hauteur"],
  ] as const) {
    if ((low && val < low) || (high && val > high))
      throw refusal(`${label} ${val} hors des limites du moteur (${low}–${high}).`);
  }
  const n = wholeOr(opts["n"] ?? null, 1);
  let maxN = effectiveMaxN(cfg);
  const batch = limits.max_batch_count;
  if (batch) maxN = Math.min(maxN, batch);
  if (!(1 <= n && n <= maxN)) throw refusal(`Nombre d'images entre 1 et ${maxN}.`);
  const req = imageRequest({ prompt: text, width: w, height: h, n });
  const traits = features(cfg, caps);
  if (source !== null && source.length > 0) {
    req.initImage = await prepareSource(source, w, h);
    req.editMode = traits.edit ? "ref" : "init";
    const given = opts["strength"];
    const st =
      typeof given === "number" ? given : typeof given === "string" ? (decimalFromText(given) ?? 0.0) : 0.0;
    req.strength = 0.05 <= st && st <= 1.0 ? st : 0.75;
  }
  if (traits.seed) {
    const chosen = wholeOr(opts["seed"] ?? null, -1);
    req.seed = 0 <= chosen && chosen < 2 ** 31 ? chosen : -1;
  }
  if (traits.negative) {
    const avoid = opts["negative_prompt"];
    req.negativePrompt = safeSlice((typeof avoid === "string" ? avoid : "").trim(), 0, NEGATIVE_MAX);
  }
  if (traits.steps) {
    const steps = wholeOr(opts["steps"] ?? null, 0);
    req.steps = 0 < steps && steps <= 200 ? steps : 0;
  }
  return req;
}

/** Slot of an OpenAI service in the image queue; kept after a Stop until the remote computation's estimated end. */
class QueueSlot {
  private released = false;
  private readonly slot: Slot;

  constructor(slot: Slot) {
    this.slot = slot;
  }

  release(): void {
    if (this.released) return;
    this.released = true;
    this.slot.release();
  }

  releaseAfter(seconds: number): void {
    if (seconds <= 0) {
      this.release();
      return;
    }
    this.released = true;
    setTimeout(() => this.slot.release(), seconds * 1000).unref();
  }
}

const cancelled = (): ImageError => new ImageError("Génération annulée.", { code: "cancelled" });

/** One of the server's `cap` slots; `onWait` once when they are all taken; Stop → cancelled; beyond `maxWaitS` → busy. */
export async function takeSlot(
  url: string,
  cap: number,
  priorite: Priorite,
  signal: AbortSignal | undefined,
  onWait: () => unknown,
  maxWaitS = QUEUE_MAX_S,
): Promise<QueueSlot> {
  const server = PREFIXE_SERVEUR_IMAGES + url;
  reglerCapacite(server, cap);
  const controller = new AbortController();
  let tooLong = false;
  const timer = setTimeout(() => {
    tooLong = true;
    controller.abort();
  }, maxWaitS * 1000);
  timer.unref();
  const relay = (): void => controller.abort(signal?.reason);
  signal?.addEventListener("abort", relay, { once: true });
  let waiting: Promise<Slot> | undefined;
  try {
    if (signal?.aborted) throw cancelled();
    waiting = fileImages().acquire({
      server,
      model: QUEUE_MODEL,
      priority: priorite,
      signal: controller.signal,
    });
    let taken = false;
    waiting.then(
      () => (taken = true),
      (e: unknown) => {
        if (!(e instanceof LLMQueueAborted)) warnThrottled("[images] queue slot wait failed", e);
      },
    );
    await new Promise<void>((ok) => setImmediate(ok));
    if (!taken) await onWait();
    return new QueueSlot(await waiting);
  } catch (e) {
    if (waiting !== undefined) {
      controller.abort();
      waiting.then(
        (s) => s.release(),
        (e2: unknown) => {
          if (e2 !== e && !(e2 instanceof LLMQueueAborted))
            warnThrottled("[images] queue slot release failed", e2);
        },
      );
    }
    if (e instanceof LLMQueueAborted)
      throw tooLong
        ? new ImageError("Moteur d'images occupé trop longtemps.", { code: "busy" })
        : cancelled();
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", relay);
  }
}

type GenerationOptions = { etaS?: number | null; priorite?: Priorite; horloges?: Horloges };

/** Generates `req.n` images; an OpenAI service goes through the image queue (sd-server keeps its own queue and publishes the position). */
export async function runGeneration(
  cfg: Readonly<EngineConfig>,
  req: ImageRequest,
  onProgress: SuiviProgres,
  signal?: AbortSignal,
  options: GenerationOptions = {},
): Promise<ImageResult[]> {
  const provider = getProvider(await withKey(cfg), options.horloges);
  if (cfg.provider !== "openai") return provider.generate(req, onProgress, signal);
  const slot = await takeSlot(cfg.url, cfg.max_concurrent, options.priorite ?? "high", signal, () =>
    onProgress("waiting", null),
  );
  const t0 = sec();
  try {
    return await provider.generate(req, onProgress, signal);
  } catch (e) {
    if (e instanceof ImageError && e.code === "cancelled") {
      const left = (options.etaS ? options.etaS : 30.0) - (sec() - t0);
      slot.releaseAfter(Math.min(Math.max(0.0, left), cfg.timeout_sec));
    }
    throw e;
  } finally {
    slot.release();
  }
}

/** Median of the seconds per megapixel × the megapixels asked (1 s at least); `null` without history. */
export function estimateFromHistory(
  hist: readonly (readonly [number, number])[],
  req: ImageRequest,
): number | null {
  if (hist.length === 0) return null;
  const rates = hist
    .filter(([, mp]) => mp > 0)
    .map(([d, mp]) => d / mp)
    .sort((a, b) => a - b);
  if (rates.length === 0) return null;
  const rate = rates[Math.trunc(rates.length / 2)] ?? 0;
  return Math.max(1.0, rate * ((req.width * req.height * Math.max(1, req.n)) / 1e6));
}

/** Computing time expected from the same model's earlier batches; `null` rather than an invented estimate. */
export async function estimateSeconds(base: Base, model: string, req: ImageRequest): Promise<number | null> {
  let hist: [number, number][];
  try {
    hist = await recentTimings(base, model, req.steps);
  } catch (e) {
    log.info(`timing history unreadable: ${String(e)}`);
    return null;
  }
  return estimateFromHistory(hist, req);
}

/** Progress of a generation for the chat's tile: a percentage only when it is real, else the time elapsed and expected. */
export class ProgressTracker {
  readonly w: number;
  readonly h: number;
  readonly n: number;
  readonly t0: number;
  state = "queued";
  qp: unknown = null;
  etaS: number | null;
  genT0: number | null = null;
  pctReal: number | null = null;
  preview: string | null = null;
  private previewSent: string | null = null;
  private readonly horloges: Horloges;

  constructor(req: ImageRequest, etaS: number | null = null, horloges: Horloges = HORLOGES_SYSTEME) {
    [this.w, this.h, this.n] = [req.width, req.height, req.n];
    this.horloges = horloges;
    this.t0 = horloges.monotone();
    this.etaS = etaS;
  }

  update(state: string, qp: unknown = null, info: InfoProgres | null = null): void {
    [this.state, this.qp] = [state, qp];
    if (state === "generating" && this.genT0 === null) {
      const started = info?.started_at;
      const lag = started ? Math.max(0.0, this.horloges.murale() - started) : 0.0;
      this.genT0 = this.horloges.monotone() - Math.min(lag, this.horloges.monotone() - this.t0);
    }
    if (info?.pct !== undefined) this.pctReal = info.pct;
    if (info?.preview) this.preview = info.preview;
  }

  /** The `image_progress` event; a preview is sent once per new image (it is heavy). */
  event(source?: string): Dict {
    const ev: Dict = {
      type: "image_progress",
      state: this.state,
      queue_position: this.qp,
      elapsed_s: Math.trunc(this.horloges.monotone() - this.t0),
      eta_s: this.etaS ? Number(fixedText(this.etaS, 0)) : null,
      pct: this.pctReal !== null ? Math.trunc(this.pctReal) : null,
      pct_real: this.pctReal !== null,
      width: this.w,
      height: this.h,
      n: this.n,
    };
    if (source) ev["source"] = source;
    if (this.preview && this.preview !== this.previewSent) {
      ev["preview"] = this.preview;
      this.previewSent = this.preview;
    }
    return ev;
  }

  genSeconds(): number | null {
    return this.genT0 === null ? null : this.horloges.monotone() - this.genT0;
  }
}

/** The model's name: the one a sd-server announces, else the configured one. */
export function modelName(cfg: Readonly<Pick<ConfigImage, "model">>, caps: Readonly<Dict> | null): string {
  const announced = caps?.["model"];
  return typeof announced === "string" && announced !== "" ? announced : cfg.model;
}

type StoreOptions = {
  userId: number;
  chatId: string | null;
  prompt: string;
  caps: Readonly<Dict> | null;
  onProgress: SuiviProgres;
  signal?: AbortSignal;
  tracker: ProgressTracker;
  extra?: Dict | null;
  priorite?: Priorite;
  base?: Base;
  /** Where the images go: generated originals when absent. */
  lineage?: ImageLineage;
  /** The requests of the image being edited; absent for a new image. */
  earlier?: readonly string[] | null;
};

/** Generates then stores the account's images (same engine, store and retention for the Studio and the chat's tool); a write under way ends even after a Stop. */
export async function generateAndStore(
  cfg: Readonly<EngineConfig>,
  req: ImageRequest,
  o: StoreOptions,
): Promise<{ refs: RefImage[]; meta: Dict }> {
  const base = o.base ?? baseApp();
  const model = modelName(cfg, o.caps);
  if (o.tracker.etaS === null) o.tracker.etaS = await estimateSeconds(base, model, req);
  const follow: SuiviProgres = async (state, qp = null, info = null) => {
    o.tracker.update(state, qp, info);
    await o.onProgress(state, qp, info);
  };
  const results = await runGeneration(cfg, req, follow, o.signal, {
    etaS: o.tracker.etaS,
    ...(o.priorite === undefined ? {} : { priorite: o.priorite }),
  });
  const gs = o.tracker.genSeconds();
  const duration = gs && gs > 0.2 ? Number(fixedText(gs, 2)) : null;
  const params: Dict = {
    size: `${req.width}x${req.height}`,
    provider: cfg.provider,
    negative_prompt: req.negativePrompt,
    steps: req.steps,
    edit: req.initImage !== null && req.initImage.length > 0,
  };
  if (o.extra) Object.assign(params, { ...o.extra });
  if (o.earlier) params["requests"] = requestsAfter(o.earlier, String(params["revised_prompt"] ?? o.prompt));
  const keep = cfg.keep_per_user;
  const refs = await saveImages(base, o.userId, o.chatId, o.prompt, {
    model,
    params,
    results,
    keep,
    steps: req.steps,
    durationS: duration,
    ...(o.lineage === undefined ? {} : { lineage: o.lineage }),
  });
  const meta: Dict = { model };
  if (duration !== null) meta["duration_s"] = Number(fixedText(duration, 1));
  return { refs, meta };
}
