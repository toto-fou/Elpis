// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/creation.ts — creation bar of the Studio, for an image or a video: the description, its format and options, the image a video starts from, the account's preferences, one creation of each kind at a time. */
import { computed, ref, shallowRef } from "vue";
import type { Ref } from "vue";
import type { StoredImage, imageGenerateBodySchema } from "@elpis/contracts";
import type { z } from "zod";

import type { HttpClient } from "../../platform/http/client";
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import {
  IMAGE_BASE_RATIOS,
  IMAGE_RATIOS_ALL,
  imageBaseRatio,
  imageFlipRatio,
  imageIsPortrait,
  imagePickFixed,
  imageRatioName,
  imageSizeFor,
  normalizeImagePrefs,
  parseSize,
} from "../images/formats";
import type { ImagePreferences } from "../images/formats";
import type { ImageEditorHost } from "./editor/domain";
import type { ReadyImageStatus } from "./editor/editor";
import { JOB_SENT, runImageJob } from "./job";
import type { JobPhase } from "./job";
import { createVideoJob, isVideo } from "./video";
import type { VideoBody } from "./video";

type CreationKind = "image" | "video";
type GenerateBody = z.input<typeof imageGenerateBodySchema>;
type Size = { w: number; h: number };
/** The bar's open popover. */
type CreationMenu = "" | "format" | "recent" | "advanced";

interface CreationDeps {
  readonly http: HttpClient;
  readonly engine: Readonly<Ref<ReadyImageStatus | null>>;
  readonly settings: Ref<{ image_prefs?: unknown }>;
  readonly mainModel: ImageEditorHost["mainModel"];
  savePreferences(prefs: ImagePreferences): Promise<void>;
  /** A creation starts: the page shows where its images will land. */
  onStart(): void;
  onCreated(images: readonly StoredImage[]): void;
  findImage(id: string): StoredImage | undefined;
  showToast(message: string, type?: string): void;
}

const PREFERENCES_DELAY_MS = 600;
const VIDEO_SECONDS = 2;
/** What every sd-server video model understands. */
const VIDEO_FEATURES = { seed: true, steps: true, negative: true } as const;

/** The whole number typed in an option, or `undefined` when the field holds none from `min` up. */
function typedNumber(v: unknown, min: number): number | undefined {
  const n = v === "" || v === null ? NaN : Number(v);
  return Number.isInteger(n) && n >= min ? n : undefined;
}

export function createImageCreation(deps: CreationDeps) {
  const { engine, settings } = deps;
  const kind = ref<CreationKind>("image");
  const text = ref("");
  const ratio = ref("1:1");
  const imageSide = ref(1024);
  const videoSide = ref(0);
  const seconds = ref(VIDEO_SECONDS);
  /** The image a video starts from, which gives it its format. */
  const startImage = shallowRef<StoredImage | null>(null);
  const count = ref(1);
  const enhance = ref(false);
  const fixedSize = ref("");
  /** Free dimensions, in place of the format; `null`: the format decides. */
  const custom = ref<Size | null>(null);
  const seed = ref<number | "">("");
  const steps = ref<number | "">("");
  const negative = ref("");
  const menu = ref<CreationMenu>("");
  const phase = shallowRef<JobPhase | null>(null);
  /** Images the running creation will give. */
  const expected = ref(0);
  const error = ref("");
  /** Raised when a prompt is put back in the bar: the field takes the focus. */
  const focusRequests = ref(0);
  let aborter: AbortController | null = null;

  const video = computed(() => engine.value?.video ?? null);
  const ofVideo = computed(() => kind.value === "video" && video.value !== null);
  const limits = computed(() => (ofVideo.value ? video.value : engine.value));
  const side = computed({
    get: () => (ofVideo.value ? videoSide.value : imageSide.value),
    set: (value: number) => void ((ofVideo.value ? videoSide : imageSide).value = value),
  });
  const maxSide = computed(() => limits.value?.max_side || 2048);
  const step = computed(() => limits.value?.step || 64);
  const maxCount = computed(() => Math.max(1, engine.value?.max_n ?? 1));
  const features = computed(() => (ofVideo.value ? VIDEO_FEATURES : (engine.value?.features ?? null)));
  const canEnhance = computed(() => engine.value?.enhance_enabled === true);
  const sides = computed(() => (limits.value?.sides ?? []).filter((s) => s <= maxSide.value));
  const fixedSizes = computed(() =>
    !ofVideo.value && engine.value?.size_policy === "fixed" ? engine.value.sizes.map(String) : [],
  );
  const baseRatios = computed(() => {
    const allowed = limits.value?.ratios.length ? limits.value.ratios : IMAGE_RATIOS_ALL;
    return IMAGE_BASE_RATIOS.filter((r) => allowed.includes(r) || allowed.includes(imageFlipRatio(r)));
  });
  const portrait = computed(() =>
    custom.value ? custom.value.h > custom.value.w : imageIsPortrait(ratio.value),
  );
  const size = computed<Size>(() => {
    if (ofVideo.value && startImage.value) {
      const { width, height } = startImage.value;
      const scale = Math.min(side.value, maxSide.value) / Math.max(width, height);
      const fitted = (v: number): number =>
        Math.max(step.value, Math.round((v * scale) / step.value) * step.value);
      return { w: fitted(width), h: fitted(height) };
    }
    if (fixedSizes.value.length) return parseSize(fixedSize.value) ?? { w: 1024, h: 1024 };
    if (!custom.value) return imageSizeFor(ratio.value, Math.min(side.value, maxSide.value), step.value);
    const bounded = (v: number): number =>
      Math.min(
        maxSide.value,
        Math.max(step.value, Math.round((Number(v) || 1024) / step.value) * step.value),
      );
    return { w: bounded(custom.value.w), h: bounded(custom.value.h) };
  });
  const formatLabel = computed(() =>
    custom.value ? `${size.value.w} × ${size.value.h}` : imageRatioName(ratio.value),
  );
  let sentVideo: VideoBody | null = null;
  const videoJob = createVideoJob({
    http: deps.http,
    onDone(images) {
      const [made] = images;
      if (made && text.value.trim() === made.prompt) {
        text.value = "";
        startImage.value = null;
      }
      finish(images, sentVideo?.enhance !== undefined);
      sentVideo = null;
    },
    onFailed(message) {
      sentVideo = null;
      error.value = message;
    },
  });
  const running = computed(() => (ofVideo.value ? videoJob.phase.value : phase.value) !== null);
  const canStart = computed(() => !running.value && engine.value !== null && text.value.trim() !== "");

  function pickFixedSize(): void {
    if (fixedSizes.value.length) fixedSize.value = imagePickFixed(fixedSizes.value, ratio.value, side.value);
  }

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  /** The account's preferences follow the bar, saved once the changes settle. */
  function savePreferences(): void {
    const prefs: ImagePreferences = {
      ratio: ratio.value,
      side: imageSide.value,
      n: count.value,
      enhance: enhance.value,
    };
    settings.value.image_prefs = prefs;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      deps.savePreferences(prefs).catch((err: unknown) => {
        log.warn("[studio] image preferences not saved", err);
        deps.showToast(t("studio:create.prefs_not_saved"), "error");
      });
    }, PREFERENCES_DELAY_MS);
  }

  /** The preferences the engine's status just gave, unless newer ones wait to be saved. */
  function applyPreferences(): void {
    if (video.value) {
      if (!video.value.sides.includes(videoSide.value)) videoSide.value = video.value.default_side;
      seconds.value = Math.min(seconds.value, video.value.max_seconds);
    } else kind.value = "image";
    if (!engine.value || saveTimer) return;
    const prefs = normalizeImagePrefs(engine.value.prefs, engine.value);
    ratio.value = prefs.ratio;
    imageSide.value = prefs.side;
    count.value = prefs.n;
    enhance.value = prefs.enhance;
    pickFixedSize();
  }

  function toggleMenu(name: Exclude<CreationMenu, "">): void {
    menu.value = menu.value === name ? "" : name;
  }

  function closeMenu(): void {
    menu.value = "";
  }

  function chooseKind(value: CreationKind): void {
    kind.value = value;
    custom.value = null;
    error.value = "";
    closeMenu();
  }

  function chooseRatio(base: string): void {
    ratio.value = portrait.value && base !== "1:1" ? imageFlipRatio(base) : base;
    custom.value = null;
    menu.value = "";
    savePreferences();
  }

  function flip(): void {
    if (custom.value) {
      custom.value = { w: custom.value.h, h: custom.value.w };
      return;
    }
    ratio.value = imageFlipRatio(ratio.value);
    savePreferences();
  }

  function chooseSide(value: number): void {
    side.value = value;
    if (!ofVideo.value) savePreferences();
  }

  /** One of the engine's fixed sizes: the closest ratio becomes the preference. */
  function chooseFixedSize(value: string): void {
    const s = parseSize(value);
    if (!s) return;
    fixedSize.value = value;
    const gap = (r: string): number => {
      const { w, h } = imageSizeFor(r, 4096, 1);
      return Math.abs(Math.log(s.w / s.h / (w / h)));
    };
    ratio.value = IMAGE_RATIOS_ALL.reduce((best, r) => (gap(r) < gap(best) ? r : best), "1:1");
    imageSide.value = Math.max(s.w, s.h);
    savePreferences();
  }

  function chooseCount(value: number): void {
    count.value = Math.max(1, Math.min(value, maxCount.value));
    savePreferences();
  }

  function toggleEnhance(): void {
    enhance.value = !enhance.value;
    savePreferences();
  }

  function toggleCustom(): void {
    custom.value = custom.value ? null : { ...size.value };
  }

  /** What an image and a video request share. */
  function request(prompt: string): Omit<GenerateBody, "n"> {
    const { w, h } = size.value;
    const chosenSeed = features.value?.seed ? typedNumber(seed.value, 0) : undefined;
    const chosenSteps = features.value?.steps ? typedNumber(steps.value, 1) : undefined;
    const avoid = features.value?.negative ? negative.value.trim() : "";
    return {
      prompt,
      size: `${w}x${h}`,
      ...(chosenSeed === undefined ? {} : { seed: chosenSeed }),
      ...(chosenSteps === undefined ? {} : { steps: chosenSteps }),
      ...(avoid ? { negative_prompt: avoid } : {}),
      ...(canEnhance.value && enhance.value ? { enhance: deps.mainModel() } : {}),
    };
  }

  function finish(images: readonly StoredImage[], asked: boolean): void {
    if (asked && !images[0]?.revised_prompt) deps.showToast(t("studio:create.sent_as_typed"));
    deps.onCreated(images);
  }

  async function start(): Promise<void> {
    if (!canStart.value) return;
    const prompt = text.value.trim();
    if (ofVideo.value) {
      const start = startImage.value;
      sentVideo = { ...request(prompt), seconds: seconds.value, ...(start ? { start_image: start.id } : {}) };
      closeMenu();
      error.value = "";
      deps.onStart();
      await videoJob.start(sentVideo);
      return;
    }
    const body: GenerateBody = { ...request(prompt), n: count.value };
    const controller = new AbortController();
    aborter = controller;
    menu.value = "";
    error.value = "";
    expected.value = count.value;
    phase.value = JOB_SENT;
    deps.onStart();
    const outcome = await runImageJob(
      deps.http,
      "/api/images/generate",
      body,
      controller.signal,
      (p) => (phase.value = p),
    );
    aborter = null;
    phase.value = null;
    if (outcome.type === "failed") error.value = outcome.message;
    if (outcome.type !== "done") return;
    if (text.value.trim() === prompt) text.value = "";
    finish(outcome.images, body.enhance !== undefined);
  }

  /** Stops the creation of the kind shown; dropping an image's request cancels its job on the server. */
  function stop(): void {
    if (ofVideo.value) void videoJob.stop();
    else aborter?.abort();
  }

  /** The account signs out: its image stops, its video goes on to its gallery, its text and options do not wait for the next one. */
  function reset(): void {
    aborter?.abort();
    videoJob.forget();
    startImage.value = null;
    chooseKind("image");
    for (const field of [text, seed, steps, negative, error]) field.value = "";
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
  }

  function fill(prompt: string): void {
    text.value = prompt;
    menu.value = "";
    error.value = "";
    focusRequests.value += 1;
  }

  /** A video that starts from this image: what is left to say is its movement. */
  function animate(image: StoredImage): void {
    chooseKind("video");
    startImage.value = image;
    focusRequests.value += 1;
  }

  /** Puts the prompt and the size of an image or a video back in the bar. */
  function reuse(image: StoredImage): void {
    if (isVideo(image) && !video.value) return fill(image.prompt);
    chooseKind(isVideo(image) ? "video" : "image");
    if (isVideo(image)) {
      startImage.value = deps.findImage(image.start_image ?? "") ?? null;
      seconds.value = Math.min(Math.max(1, Math.round(image.seconds ?? 0)), video.value?.max_seconds ?? 1);
    }
    const sameSize = (s: Size): boolean => s.w === image.width && s.h === image.height;
    const longest = Math.max(image.width, image.height);
    if (fixedSizes.value.length) {
      const known = fixedSizes.value.find((v) => sameSize(parseSize(v) ?? { w: 0, h: 0 }));
      if (known) chooseFixedSize(known);
    } else {
      const known = sides.value.includes(longest)
        ? IMAGE_RATIOS_ALL.find((r) => sameSize(imageSizeFor(r, longest, step.value)))
        : undefined;
      custom.value = known ? null : { w: image.width, h: image.height };
      if (known) {
        ratio.value = known;
        side.value = longest;
        if (!ofVideo.value) savePreferences();
      }
    }
    fill(image.prompt);
  }

  return {
    kind,
    video,
    ofVideo,
    videoJob,
    seconds,
    startImage,
    chooseKind,
    animate,
    text,
    ratio,
    side,
    count,
    enhance,
    fixedSize,
    custom,
    seed,
    steps,
    negative,
    menu,
    phase,
    expected,
    error,
    focusRequests,
    maxCount,
    maxSide,
    step,
    features,
    canEnhance,
    sides,
    fixedSizes,
    baseRatios,
    portrait,
    size,
    formatLabel,
    running,
    canStart,
    applyPreferences,
    toggleMenu,
    closeMenu,
    chooseRatio,
    flip,
    chooseSide,
    chooseFixedSize,
    chooseCount,
    toggleEnhance,
    toggleCustom,
    start,
    stop,
    reset,
    fill,
    reuse,
    baseRatio: imageBaseRatio,
    flipRatio: imageFlipRatio,
    ratioName: imageRatioName,
  };
}
