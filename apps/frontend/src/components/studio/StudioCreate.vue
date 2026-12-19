<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/studio/StudioCreate.vue — creation bar at the bottom of the Studio: image or video, the description, the image a video starts from, format, size, count or duration, rewriting by the main model, recent prompts, advanced options, create or stop. -->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, useTemplateRef, watch } from "vue";

import { useStudioDomain } from "../../features/studio/domain";
import { t } from "../../platform/i18n";
import TransitionMenu from "../common/TransitionMenu.vue";

const d = useStudioDomain();
const c = computed(() => d.studioCreation);
const field = useTemplateRef<HTMLTextAreaElement>("field");

watch(
  () => c.value.focusRequests,
  () => void nextTick(() => field.value?.focus()),
);

/** Press outside the open popover and its button: closed. */
function outside(e: Event): void {
  if (!(e.target instanceof Element) || !e.target.closest("[data-studio-create-menu]")) c.value.closeMenu();
}
watch(
  () => c.value.menu !== "",
  (open) => {
    if (open) globalThis.document.addEventListener("pointerdown", outside, true);
    else globalThis.document.removeEventListener("pointerdown", outside, true);
  },
);
onBeforeUnmount(() => {
  globalThis.document.removeEventListener("pointerdown", outside, true);
  c.value.closeMenu();
});

/** Enter creates, Shift+Enter starts a new line; a composition (accents, CJK) keeps its Enter. */
function onEnter(e: KeyboardEvent): void {
  if (e.shiftKey || e.isComposing) return;
  e.preventDefault();
  void c.value.start();
}

const KINDS = [
  { id: "image", label: "studio:video.kind_image", icon: "ph-image" },
  { id: "video", label: "studio:video.kind_video", icon: "ph-film-strip" },
] as const;

/** A video started from an image has its format. */
const fromImage = computed(() => c.value.ofVideo && c.value.startImage !== null);

const valueOf = (e: Event): string => (e.target as HTMLSelectElement).value;

/** Thumbnail of a ratio, in a 14 px box. */
function ratioBox(ratio: string): { width: string; height: string } {
  const [w = 1, h = 1] = ratio.split(":").map(Number);
  const k = 14 / Math.max(w, h);
  return { width: `${Math.max(5, Math.round(w * k))}px`, height: `${Math.max(5, Math.round(h * k))}px` };
}
</script>

<template>
  <form
    class="shrink-0 mx-4 mb-4 mt-2 rounded-2xl border border-slate-200 bg-white shadow-sm focus-within:border-blue-300 transition-colors"
    :aria-label="t('studio:create.label')"
    data-studio-create
    @submit.prevent="c.start()"
  >
    <p
      v-if="c.error"
      role="alert"
      class="flex items-start gap-2 px-3.5 pt-3 text-[13px] text-red-700"
      data-studio-create-error
    >
      <i class="ph ph-warning mt-0.5" aria-hidden="true"></i>{{ c.error }}
    </p>
    <textarea
      ref="field"
      v-model="c.text"
      rows="2"
      maxlength="4000"
      class="block w-full px-3.5 pt-3 pb-1 bg-transparent border-0 resize-none text-sm leading-relaxed text-slate-800 placeholder:text-slate-400 focus:outline-none"
      :placeholder="
        c.ofVideo
          ? c.startImage
            ? t('studio:video.placeholder_movement')
            : t('studio:video.placeholder')
          : t('studio:create.placeholder')
      "
      :aria-label="t('studio:create.description')"
      data-studio-create-text
      @keydown.enter="onEnter"
    ></textarea>
    <div class="flex flex-wrap items-center gap-1.5 px-2.5 pb-2.5 pt-1">
      <div
        v-if="c.video"
        class="inline-flex p-0.5 rounded-lg bg-slate-100"
        role="group"
        :aria-label="t('studio:video.kind')"
        data-studio-create-kind
      >
        <button
          v-for="k in KINDS"
          :key="k.id"
          type="button"
          class="inline-flex items-center gap-1.5 h-[26px] px-2.5 rounded-md text-xs font-medium transition-colors"
          :class="
            c.kind === k.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          "
          :aria-pressed="c.kind === k.id ? 'true' : 'false'"
          :data-studio-kind="k.id"
          @click="c.chooseKind(k.id)"
        >
          <i class="ph" :class="k.icon" aria-hidden="true"></i>{{ t(k.label) }}
        </button>
      </div>
      <span
        v-if="c.ofVideo && c.startImage"
        class="elpis-img-chip !cursor-default pl-1"
        :title="t('studio:video.start_image_title')"
        data-studio-create-start-image
      >
        <img :src="c.startImage.thumb_url" alt="" class="w-[22px] h-[22px] rounded object-cover" />
        <span>{{ t("studio:video.start_image") }}</span>
        <button
          type="button"
          class="w-5 h-5 rounded flex items-center justify-center hover:bg-slate-200 transition-colors"
          :aria-label="t('studio:video.remove_start_image')"
          data-studio-create-start-image-remove
          @click="c.startImage = null"
        >
          <i class="ph ph-x !text-[11px]" aria-hidden="true"></i>
        </button>
      </span>
      <select
        v-if="c.fixedSizes.length"
        class="elpis-img-chip elpis-img-select"
        :value="c.fixedSize"
        :aria-label="t('studio:create.size')"
        :title="t('studio:create.size')"
        data-studio-create-fixed
        @change="c.chooseFixedSize(valueOf($event))"
      >
        <option v-for="s in c.fixedSizes" :key="s" :value="s">{{ s.replace("x", " × ") }}</option>
      </select>
      <template v-else>
        <div v-if="!fromImage" class="relative" data-studio-create-menu>
          <button
            type="button"
            class="elpis-img-chip"
            aria-haspopup="true"
            :aria-expanded="c.menu === 'format' ? 'true' : 'false'"
            :title="t('studio:create.format_title', { w: c.size.w, h: c.size.h })"
            data-studio-create-format
            @click="c.toggleMenu('format')"
          >
            <span
              class="elpis-img-ratio"
              :style="ratioBox(c.custom ? `${c.size.w}:${c.size.h}` : c.ratio)"
              aria-hidden="true"
            ></span>
            <span>{{ c.formatLabel }}</span>
          </button>
          <TransitionMenu up>
            <div
              v-if="c.menu === 'format'"
              class="elpis-img-pop elpis-img-pop--ratio"
              role="group"
              :aria-label="t('studio:create.format')"
            >
              <button
                v-for="r in c.baseRatios"
                :key="r"
                type="button"
                class="elpis-img-opt"
                :aria-pressed="!c.custom && c.baseRatio(c.ratio) === r ? 'true' : 'false'"
                :data-studio-ratio="r"
                @click="c.chooseRatio(r)"
              >
                <span
                  class="elpis-img-ratio"
                  :style="ratioBox(c.portrait ? c.flipRatio(r) : r)"
                  aria-hidden="true"
                ></span>
                <span>{{ c.ratioName(c.portrait && r !== "1:1" ? c.flipRatio(r) : r) }}</span>
              </button>
            </div>
          </TransitionMenu>
        </div>
        <button
          v-if="!fromImage"
          type="button"
          class="elpis-img-chip elpis-img-chip--icon"
          :disabled="c.size.w === c.size.h"
          :aria-pressed="c.portrait ? 'true' : 'false'"
          :title="t('studio:create.flip_title')"
          :aria-label="t('studio:create.flip')"
          data-studio-create-flip
          @click="c.flip()"
        >
          <i class="ph ph-arrows-left-right" aria-hidden="true"></i>
        </button>
        <select
          v-if="c.sides.length > 1 && !c.custom"
          class="elpis-img-chip elpis-img-select"
          :value="c.side"
          :aria-label="t('studio:create.side')"
          :title="t('studio:create.side')"
          data-studio-create-side
          @change="c.chooseSide(Number(valueOf($event)))"
        >
          <option v-for="s in c.sides" :key="s" :value="s">
            {{ t("studio:create.side_px", { value: s }) }}
          </option>
        </select>
      </template>
      <select
        v-if="c.ofVideo"
        v-model.number="c.seconds"
        class="elpis-img-chip elpis-img-select"
        :aria-label="t('studio:video.duration')"
        :title="t('studio:video.duration')"
        data-studio-create-seconds
      >
        <option v-for="s in c.video?.max_seconds" :key="s" :value="s">
          {{ t("studio:video.seconds", { value: s }) }}
        </option>
      </select>
      <select
        v-else-if="c.maxCount > 1"
        class="elpis-img-chip elpis-img-select"
        :value="c.count"
        :aria-label="t('studio:create.count')"
        :title="t('studio:create.count')"
        data-studio-create-count
        @change="c.chooseCount(Number(valueOf($event)))"
      >
        <option v-for="k in c.maxCount" :key="k" :value="k">×{{ k }}</option>
      </select>
      <button
        v-if="c.canEnhance"
        type="button"
        class="elpis-img-chip"
        :aria-pressed="c.enhance ? 'true' : 'false'"
        :title="t('studio:create.enhance_title')"
        data-studio-create-enhance
        @click="c.toggleEnhance()"
      >
        <i class="ph ph-magic-wand" aria-hidden="true"></i
        ><span class="truncate max-w-[16rem]">{{
          c.enhance && d.studioModelLabel
            ? t("studio:create.enhance_with", { model: d.studioModelLabel })
            : t("studio:create.enhance")
        }}</span>
      </button>
      <div v-if="d.studioRecentPrompts.length" class="relative" data-studio-create-menu>
        <button
          type="button"
          class="elpis-img-chip"
          aria-haspopup="true"
          :aria-expanded="c.menu === 'recent' ? 'true' : 'false'"
          :title="t('studio:create.recent_title')"
          data-studio-create-recent
          @click="c.toggleMenu('recent')"
        >
          <i class="ph ph-clock-counter-clockwise" aria-hidden="true"></i
          ><span>{{ t("studio:create.recent") }}</span>
        </button>
        <TransitionMenu up>
          <div
            v-if="c.menu === 'recent'"
            class="elpis-img-pop elpis-img-pop--recent custom-scrollbar"
            role="group"
            :aria-label="t('studio:create.recent_title')"
          >
            <button
              v-for="p in d.studioRecentPrompts"
              :key="p"
              type="button"
              class="block w-full px-2.5 py-2 rounded-lg text-left text-[13px] leading-normal text-slate-800 hover:bg-slate-100 transition-colors"
              data-studio-recent-prompt
              @click="c.fill(p)"
            >
              <span class="line-clamp-2">{{ p }}</span>
            </button>
          </div>
        </TransitionMenu>
      </div>
      <div class="relative" data-studio-create-menu>
        <button
          type="button"
          class="elpis-img-chip elpis-img-chip--icon"
          aria-haspopup="true"
          :aria-expanded="c.menu === 'advanced' ? 'true' : 'false'"
          :title="t('studio:create.advanced')"
          :aria-label="t('studio:create.advanced')"
          data-studio-create-advanced
          @click="c.toggleMenu('advanced')"
        >
          <i class="ph ph-dots-three" aria-hidden="true"></i>
        </button>
        <TransitionMenu up>
          <div
            v-if="c.menu === 'advanced'"
            class="elpis-img-pop elpis-img-pop--more"
            role="group"
            :aria-label="t('studio:create.advanced')"
          >
            <template v-if="!c.fixedSizes.length && !fromImage">
              <button
                type="button"
                class="elpis-img-opt elpis-img-opt--row"
                :aria-pressed="c.custom ? 'true' : 'false'"
                :title="t('studio:create.custom_title')"
                data-studio-create-custom
                @click="c.toggleCustom()"
              >
                <i class="ph ph-arrows-out-simple" aria-hidden="true"></i
                ><span>{{ t("studio:create.custom") }}</span>
              </button>
              <div v-if="c.custom" class="elpis-img-dims">
                <input
                  v-model.number="c.custom.w"
                  type="number"
                  min="64"
                  :max="c.maxSide"
                  :step="c.step"
                  :aria-label="t('studio:create.width')"
                  class="elpis-img-input"
                />
                <span aria-hidden="true">×</span>
                <input
                  v-model.number="c.custom.h"
                  type="number"
                  min="64"
                  :max="c.maxSide"
                  :step="c.step"
                  :aria-label="t('studio:create.height')"
                  class="elpis-img-input"
                />
              </div>
            </template>
            <label v-if="c.features?.seed" class="elpis-img-field">
              <span>{{ t("studio:create.seed") }}</span>
              <input
                v-model.number="c.seed"
                type="number"
                min="0"
                :placeholder="t('studio:create.seed_placeholder')"
                class="elpis-img-input"
                data-studio-create-seed
              />
            </label>
            <label v-if="c.features?.steps" class="elpis-img-field">
              <span>{{ t("studio:create.steps") }}</span>
              <input
                v-model.number="c.steps"
                type="number"
                min="1"
                max="200"
                :placeholder="t('studio:create.steps_placeholder')"
                class="elpis-img-input"
              />
            </label>
            <label v-if="c.features?.negative" class="elpis-img-field elpis-img-field--col">
              <span>{{ t("studio:create.negative") }}</span>
              <textarea
                v-model="c.negative"
                rows="2"
                maxlength="2000"
                :placeholder="t('studio:create.negative_placeholder')"
                class="elpis-img-input"
              ></textarea>
            </label>
          </div>
        </TransitionMenu>
      </div>
      <button
        v-if="c.running"
        type="button"
        class="ml-auto inline-flex items-center justify-center h-8 min-w-[92px] px-3 rounded-lg text-[13px] font-medium bg-slate-100 text-slate-800 hover:bg-slate-200 transition-colors"
        data-studio-create-stop
        @click="c.stop()"
      >
        {{ t("studio:create.stop") }}
      </button>
      <button
        v-else
        type="submit"
        class="ml-auto inline-flex items-center justify-center gap-1.5 h-8 min-w-[92px] px-3 rounded-lg text-[13px] font-medium bg-blue-600 text-white hover:bg-blue-700 transition-colors disabled:opacity-45 disabled:pointer-events-none"
        :disabled="!c.canStart"
        data-studio-create-start
      >
        <i class="ph ph-sparkle text-[15px]" aria-hidden="true"></i>{{ t("studio:create.start") }}
      </button>
    </div>
  </form>
</template>
