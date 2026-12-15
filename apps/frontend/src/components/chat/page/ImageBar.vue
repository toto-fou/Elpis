<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ImageBar.vue — Images mode bar: format, size, count, enhance, seed, library, advanced options. -->
<script setup lang="ts">
import { IMAGE_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";
import TransitionMenu from "../../common/TransitionMenu.vue";

const img = useDomain(IMAGE_DOMAIN_KEY);

function readValue(e: Event): string {
  return (e.target as HTMLSelectElement).value;
}
</script>

<template>
  <div v-if="img.imageMode" class="elpis-img-bar" data-image-bar>
    <button
      type="button"
      class="elpis-img-chip is-on"
      :title="t('chat:page.image_bar.exit_title')"
      :aria-label="t('chat:page.image_bar.exit')"
      @click="img.closeImageMode()"
    >
      <i class="ph ph-image" aria-hidden="true"></i><span>{{ t("chat:page.image_bar.images") }}</span>
      <i class="ph ph-x elpis-img-chip__x" aria-hidden="true"></i>
    </button>
    <select
      v-if="img.imageFixedSizes.length"
      class="elpis-img-chip elpis-img-select"
      :value="img.imageOpts.fixed"
      :aria-label="t('chat:page.image_bar.size')"
      :title="t('chat:page.image_bar.size')"
      @change="img.setImageFixed(readValue($event))"
    >
      <option v-for="sz in img.imageFixedSizes" :key="sz" :value="sz">{{ img.imageSizeLabel(sz) }}</option>
    </select>
    <template v-else>
      <div class="relative" data-image-pop>
        <button
          type="button"
          class="elpis-img-chip"
          data-image-format
          aria-haspopup="true"
          :aria-expanded="img.imagePop === 'ratio' ? 'true' : 'false'"
          :title="t('chat:page.image_bar.format_title', { w: img.imageSize().w, h: img.imageSize().h })"
          @click="img.toggleImagePop('ratio')"
        >
          <span
            class="elpis-img-ratio"
            :style="
              img.ratioBox(
                img.imageOpts.custom
                  ? img.imageOpts.cw >= img.imageOpts.ch
                    ? '3:2'
                    : '2:3'
                  : img.imageOpts.ratio,
              )
            "
            aria-hidden="true"
          ></span>
          <span>{{ img.imageFormatLabel() }}</span>
        </button>
        <TransitionMenu up>
          <div
            v-if="img.imagePop === 'ratio'"
            class="elpis-img-pop elpis-img-pop--ratio"
            role="group"
            :aria-label="t('chat:page.image_bar.format')"
          >
            <button
              v-for="r in img.imageBaseRatios"
              :key="r"
              type="button"
              class="elpis-img-opt"
              :aria-pressed="
                !img.imageOpts.custom && img.imageBaseRatio(img.imageOpts.ratio) === r ? 'true' : 'false'
              "
              @click="img.setImageRatio(r)"
            >
              <span
                class="elpis-img-ratio"
                :style="img.ratioBox(img.imageIsPortrait(img.imageOpts.ratio) ? img.imageFlipRatio(r) : r)"
                aria-hidden="true"
              ></span>
              <span>{{
                r === "1:1"
                  ? t("chat:page.image_bar.square")
                  : img.imageIsPortrait(img.imageOpts.ratio)
                    ? img.imageFlipRatio(r)
                    : r
              }}</span>
            </button>
          </div>
        </TransitionMenu>
      </div>
      <button
        type="button"
        class="elpis-img-chip elpis-img-chip--icon"
        data-image-flip
        :disabled="!img.imageOpts.custom && img.imageOpts.ratio === '1:1'"
        :aria-pressed="img.imageIsPortrait(img.imageOpts.ratio) ? 'true' : 'false'"
        :title="t('chat:page.image_bar.flip_title')"
        :aria-label="t('chat:page.image_bar.flip')"
        @click="img.flipImageRatio()"
      >
        <i class="ph ph-arrows-left-right" aria-hidden="true"></i>
      </button>
      <select
        v-if="img.imageSides.length > 1 && !img.imageOpts.custom"
        class="elpis-img-chip elpis-img-select"
        :value="img.imageOpts.side"
        :aria-label="t('chat:page.image_bar.size')"
        :title="t('chat:page.image_bar.longest_side')"
        @change="img.setImageSide(readValue($event))"
      >
        <option v-for="v in img.imageSides" :key="v" :value="v">
          {{ t("chat:page.image_bar.side_px", { value: v }) }}
        </option>
      </select>
    </template>
    <select
      v-if="img.imageMaxN > 1"
      class="elpis-img-chip elpis-img-select"
      :value="img.imageOpts.n"
      :aria-label="t('chat:page.image_bar.count')"
      :title="t('chat:page.image_bar.count')"
      @change="img.setImageN(readValue($event))"
    >
      <option v-for="k in img.imageMaxN" :key="k" :value="k">×{{ k }}</option>
    </select>
    <button
      v-if="img.imageStatus && img.imageStatus.enhance_enabled !== false"
      type="button"
      class="elpis-img-chip"
      :class="{ 'is-on': img.imageOpts.enhance }"
      :aria-pressed="img.imageOpts.enhance ? 'true' : 'false'"
      :title="t('chat:page.image_bar.enhance_title')"
      @click="img.toggleImageEnhance()"
    >
      <i class="ph ph-magic-wand" aria-hidden="true"></i><span>{{ t("chat:page.image_bar.enhance") }}</span>
    </button>
    <button
      v-if="img.imageSeedSet"
      type="button"
      class="elpis-img-chip is-on"
      :title="t('chat:page.image_bar.seed_title')"
      :aria-label="t('chat:page.image_bar.seed_clear')"
      data-image-seed
      @click="img.clearImageSeed()"
    >
      <span>{{ t("chat:page.image_bar.seed_chip", { value: img.imageOpts.seed }) }}</span><i
        class="ph ph-x elpis-img-chip__x"
        aria-hidden="true"
      ></i>
    </button>
    <button
      type="button"
      class="elpis-img-chip elpis-img-chip--icon"
      data-image-gallery-open
      :title="t('chat:page.image_bar.library_title')"
      :aria-label="t('chat:page.image_bar.library')"
      @click="img.openImageGallery('all')"
    >
      <i class="ph ph-images" aria-hidden="true"></i>
    </button>
    <div class="relative" data-image-pop>
      <button
        type="button"
        class="elpis-img-chip elpis-img-chip--icon"
        data-image-more
        aria-haspopup="true"
        :aria-expanded="img.imagePop === 'more' ? 'true' : 'false'"
        :title="t('chat:page.image_bar.advanced')"
        :aria-label="t('chat:page.image_bar.advanced')"
        @click="img.toggleImagePop('more')"
      >
        <i class="ph ph-dots-three" aria-hidden="true"></i>
      </button>
      <TransitionMenu up>
        <div
          v-if="img.imagePop === 'more'"
          class="elpis-img-pop elpis-img-pop--more"
          role="group"
          :aria-label="t('chat:page.image_bar.advanced')"
        >
          <template v-if="!img.imageFixedSizes.length">
            <button
              type="button"
              class="elpis-img-opt elpis-img-opt--row"
              :aria-pressed="img.imageOpts.custom ? 'true' : 'false'"
              :title="t('chat:page.image_bar.custom_title')"
              @click="img.setImageCustom(!img.imageOpts.custom)"
            >
              <i class="ph ph-arrows-out-simple" aria-hidden="true"></i
              ><span>{{ t("chat:page.image_bar.custom") }}</span>
            </button>
            <div v-if="img.imageOpts.custom" class="elpis-img-dims">
              <input
                v-model.number="img.imageOpts.cw"
                type="number"
                min="64"
                :max="(img.imageStatus && img.imageStatus.max_side) || 2048"
                :step="(img.imageStatus && img.imageStatus.step) || 64"
                :aria-label="t('chat:page.image_bar.width')"
                :placeholder="t('chat:page.image_bar.width')"
                class="elpis-img-input"
              />
              <span aria-hidden="true">×</span>
              <input
                v-model.number="img.imageOpts.ch"
                type="number"
                min="64"
                :max="(img.imageStatus && img.imageStatus.max_side) || 2048"
                :step="(img.imageStatus && img.imageStatus.step) || 64"
                :aria-label="t('chat:page.image_bar.height')"
                :placeholder="t('chat:page.image_bar.height')"
                class="elpis-img-input"
              />
            </div>
          </template>
          <label v-if="img.imageFeatures.seed" class="elpis-img-field">
            <span>{{ t("chat:page.image_bar.seed") }}</span>
            <input
              v-model="img.imageOpts.seed"
              type="number"
              min="0"
              :placeholder="t('chat:page.image_bar.seed_placeholder')"
              class="elpis-img-input"
            />
          </label>
          <label v-if="img.imageFeatures.steps" class="elpis-img-field">
            <span>{{ t("chat:page.image_bar.steps") }}</span>
            <input
              v-model="img.imageOpts.steps"
              type="number"
              min="1"
              max="200"
              :placeholder="t('chat:page.image_bar.steps_placeholder')"
              class="elpis-img-input"
            />
          </label>
          <label v-if="img.imageFeatures.negative" class="elpis-img-field elpis-img-field--col">
            <span>{{ t("chat:page.image_bar.negative") }}</span>
            <textarea
              v-model="img.imageOpts.negative_prompt"
              rows="2"
              :placeholder="t('chat:page.image_bar.negative_placeholder')"
              class="elpis-img-input"
            ></textarea>
          </label>
          <label
            v-if="
              img.imageFeatures.strength && (img.imageEditRef || img.attachedFiles.some((f) => f.isImage))
            "
            class="elpis-img-field elpis-img-field--col"
            :title="t('chat:page.image_bar.strength_title')"
          >
            <span>{{
              t("chat:page.image_bar.strength", { value: Number(img.imageOpts.strength).toFixed(2) })
            }}</span>
            <input
              v-model.number="img.imageOpts.strength"
              type="range"
              min="0.1"
              max="1"
              step="0.05"
              :aria-label="t('chat:page.image_bar.strength_label')"
            />
          </label>
        </div>
      </TransitionMenu>
    </div>
  </div>
</template>
