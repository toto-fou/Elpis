// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/creation.ts — creation bar of the Studio: the description, its format and options, the account's preferences, one creation at a time. */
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
  showToast(message: string, type?: string): void;
}

const PREFERENCES_DELAY_MS = 600;

/** The whole number typed in an option, or `undefined` when the field holds none from `min` up. */
function typedNumber(v: unknown, min: number): number | undefined {
  const n = v === "" || v === null ? NaN : Number(v);
  return Number.isInteger(n) && n >= min ? n : undefined;
}

export function createImageCreation(deps: CreationDeps) {
  const { engine, settings } = deps;
  const text = ref("");
  const ratio = ref("1:1");
  const side = ref(1024);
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

  const maxSide = computed(() => engine.value?.max_side || 2048);
  const step = computed(() => engine.value?.step || 64);
  const maxCount = computed(() => Math.max(1, engine.value?.max_n ?? 1));
  const features = computed(() => engine.value?.features ?? null);
  const canEnhance = computed(() => engine.value?.enhance_enabled === true);
  const sides = computed(() => (engine.value?.sides ?? []).filter((s) => s <= maxSide.value));
  const fixedSizes = computed(() =>
    engine.value?.size_policy === "fixed" ? engine.value.sizes.map(String) : [],
  );
  const baseRatios = computed(() => {
    const allowed = engine.value?.ratios.length ? engine.value.ratios : IMAGE_RATIOS_ALL;
    return IMAGE_BASE_RATIOS.filter((r) => allowed.includes(r) || allowed.includes(imageFlipRatio(r)));
  });
  const portrait = computed(() =>
    custom.value ? custom.value.h > custom.value.w : imageIsPortrait(ratio.value),
  );
  const size = computed<Size>(() => {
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
  const running = computed(() => phase.value !== null);
  const canStart = computed(() => !running.value && engine.value !== null && text.value.trim() !== "");

  function pickFixedSize(): void {
    if (fixedSizes.value.length) fixedSize.value = imagePickFixed(fixedSizes.value, ratio.value, side.value);
  }

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  /** The account's preferences follow the bar, saved once the changes settle. */
  function savePreferences(): void {
    const prefs: ImagePreferences = {
      ratio: ratio.value,
      side: side.value,
      n: count.value,
      enhance: enhance.value,
    };
    settings.value.image_prefs = prefs;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      deps.savePreferences(prefs).catch((err: unknown) => {
        log.warn("[studio] image preferences not saved", err);
        deps.showToast(t("images:toasts.prefs_not_saved"), "error");
      });
    }, PREFERENCES_DELAY_MS);
  }

  /** The preferences the engine's status just gave, unless newer ones wait to be saved. */
  function applyPreferences(): void {
    if (!engine.value || saveTimer) return;
    const prefs = normalizeImagePrefs(engine.value.prefs, engine.value);
    ratio.value = prefs.ratio;
    side.value = prefs.side;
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
    savePreferences();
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
    side.value = Math.max(s.w, s.h);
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

  function request(prompt: string): GenerateBody {
    const { w, h } = size.value;
    const chosenSeed = features.value?.seed ? typedNumber(seed.value, 0) : undefined;
    const chosenSteps = features.value?.steps ? typedNumber(steps.value, 1) : undefined;
    const avoid = features.value?.negative ? negative.value.trim() : "";
    return {
      prompt,
      size: `${w}x${h}`,
      n: count.value,
      ...(chosenSeed === undefined ? {} : { seed: chosenSeed }),
      ...(chosenSteps === undefined ? {} : { steps: chosenSteps }),
      ...(avoid ? { negative_prompt: avoid } : {}),
      ...(canEnhance.value && enhance.value ? { enhance: deps.mainModel() } : {}),
    };
  }

  async function start(): Promise<void> {
    if (!canStart.value) return;
    const prompt = text.value.trim();
    const body = request(prompt);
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
    if (body.enhance && !outcome.images[0]?.revised_prompt) deps.showToast(t("studio:create.sent_as_typed"));
    deps.onCreated(outcome.images);
  }

  /** Aborts the request; the server cancels the job when the connection drops. */
  function stop(): void {
    aborter?.abort();
  }

  /** The account signs out: its creation stops, its text and options do not wait for the next one. */
  function reset(): void {
    stop();
    for (const field of [text, seed, steps, negative, error]) field.value = "";
    custom.value = null;
    closeMenu();
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
  }

  function fill(prompt: string): void {
    text.value = prompt;
    menu.value = "";
    error.value = "";
    focusRequests.value += 1;
  }

  /** Puts an image's prompt and size back in the bar. */
  function reuse(image: StoredImage): void {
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
        savePreferences();
      }
    }
    fill(image.prompt);
  }

  return {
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
