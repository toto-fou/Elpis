<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/images/ImageGrid.vue — results of an image generation: grid, per-image actions (enlarge, edit, download, delete), footer (description, variants). -->
<script setup lang="ts">
import { computed } from "vue";

import { imageCellStyle, imageFmtSec, imageSizeLabel } from "../../features/images/formats";
import { imagesApi } from "../../features/images/sharing";
import type { DisplayedImage } from "../../features/images/sharing";
import { t } from "../../platform/i18n";

const props = withDefaults(
  defineProps<{
    items?: readonly DisplayedImage[];
    prompt?: string;
    revised?: string;
    meta?: { model?: string; duration_s?: number } | null;
    tool?: boolean;
    reveal?: boolean;
    variants?: boolean;
  }>(),
  { items: () => [], prompt: "", revised: "", meta: null, tool: false, reveal: false, variants: false },
);
defineEmits<{ variants: [] }>();

const cellState = (): Record<string, string> => imagesApi()?.state ?? {};

const cells = computed(() => {
  const list = props.items || [];
  return list.map((ref, i) => ({
    ref,
    i,
    st: cellState()[ref.id] || "",
    style: imageCellStyle(ref.width, ref.height, list.length),
    src: ref.thumb_url || ref.url,
  }));
});
const text = computed(() => props.revised || props.prompt || "");
const metaText = computed(() => {
  const list = props.items || [];
  const m = props.meta || {};
  const first = list[0] || ({} as Partial<DisplayedImage>);
  const parts: string[] = [];
  if (m.model) parts.push(m.model);
  if (first.width && first.height) parts.push(imageSizeLabel({ w: first.width, h: first.height }));
  if (Number(m.duration_s) > 0) parts.push(imageFmtSec(m.duration_s));
  if (list.length === 1 && first.seed !== undefined && first.seed !== null)
    parts.push(t("images:grid.seed", { seed: first.seed }));
  return parts.join(" · ");
});
const canEdit = computed(() => !!imagesApi()?.canEdit.value);
const altText = computed(() => (text.value || t("images:grid.generated_image")).slice(0, 300));

function open(i: number): void {
  imagesApi()?.openViewer(props.items, i, { prompt: props.prompt, revised: props.revised, meta: props.meta });
}
function edit(ref: DisplayedImage): void {
  imagesApi()?.edit(ref);
}
function download(ref: DisplayedImage): void {
  imagesApi()?.download(ref, props.prompt || props.revised || "");
}
function remove(ref: DisplayedImage): void {
  imagesApi()?.remove(ref);
}
function expired(ref: DisplayedImage): void {
  imagesApi()?.markExpired(ref.id);
}
function copy(): void {
  imagesApi()?.copyText(text.value);
}
</script>

<template>
  <div class="elpis-img-result" :class="{ 'is-tool': tool }" data-image-grid>
    <div class="elpis-img-cells">
      <div
        v-for="c in cells"
        :key="c.ref.id"
        class="elpis-img-cell"
        :style="c.style"
        :data-image-id="c.ref.id"
      >
        <div v-if="c.st === 'expired' || c.st === 'deleted' || c.st === 'pending'" class="elpis-img-frame">
          <i class="ph" :class="c.st === 'expired' ? 'ph-image-broken' : 'ph-trash'" aria-hidden="true"></i>
          <span>{{ c.st === "expired" ? t("images:grid.expired") : t("images:grid.deleted") }}</span>
        </div>
        <template v-else>
          <button
            type="button"
            class="elpis-img-open"
            :aria-label="t('images:grid.enlarge', { n: c.i + 1 })"
            @click="open(c.i)"
          >
            <img
              :src="c.src"
              :alt="altText"
              loading="lazy"
              decoding="async"
              :width="c.ref.width || undefined"
              :height="c.ref.height || undefined"
              :class="{ 'elpis-img-reveal': reveal }"
              @error="expired(c.ref)"
            />
          </button>
          <div class="elpis-img-actions">
            <button
              v-if="canEdit"
              type="button"
              class="elpis-img-act"
              :title="t('common:actions.edit')"
              :aria-label="t('images:grid.edit_image')"
              @click.stop="edit(c.ref)"
            >
              <i class="ph ph-pencil-simple" aria-hidden="true"></i>
            </button>
            <button
              type="button"
              class="elpis-img-act"
              :title="t('common:actions.download')"
              :aria-label="t('images:grid.download_image')"
              @click.stop="download(c.ref)"
            >
              <i class="ph ph-download-simple" aria-hidden="true"></i>
            </button>
            <button
              type="button"
              class="elpis-img-act is-danger"
              :title="t('common:actions.delete')"
              :aria-label="t('images:grid.delete_image')"
              @click.stop="remove(c.ref)"
            >
              <i class="ph ph-trash" aria-hidden="true"></i>
            </button>
          </div>
          <span
            v-if="cells.length > 1 && c.ref.seed !== undefined && c.ref.seed !== null"
            class="elpis-img-seed"
            >{{ c.ref.seed }}</span
          >
        </template>
      </div>
    </div>
    <div class="elpis-img-foot">
      <span v-if="metaText" class="elpis-img-foot__meta">{{ metaText }}</span>
      <span class="elpis-img-foot__actions">
        <button
          v-if="text"
          type="button"
          class="elpis-img-link"
          :title="t('images:grid.copy_description')"
          @click="copy()"
        >
          <i class="ph ph-copy" aria-hidden="true"></i><span>{{ t("common:actions.copy") }}</span>
        </button>
        <button
          v-if="variants && !tool"
          type="button"
          class="elpis-img-link"
          :title="t('images:grid.variants_title')"
          data-image-variants
          @click="$emit('variants')"
        >
          <i class="ph ph-shuffle" aria-hidden="true"></i><span>{{ t("images:grid.variants") }}</span>
        </button>
      </span>
    </div>
    <details v-if="revised" class="elpis-img-revised">
      <summary>{{ t("images:grid.description_used") }}</summary>
      <p>{{ revised }}</p>
    </details>
  </div>
</template>
