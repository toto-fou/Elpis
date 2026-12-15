<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/images/ImageTile.vue — running tile of an image generation: same box as the final image, progress, preview, stop and error. -->
<script setup lang="ts">
import { computed } from "vue";

import {
  imageCellStyle,
  imageErrorText,
  imageProgressText,
  imageStateText,
} from "../../features/images/formats";
import type { ImageProgress } from "../../features/images/formats";
import { tileTimer } from "../../features/images/tile";
import { t } from "../../platform/i18n";

interface Dimensions {
  w?: number;
  h?: number;
  n?: number;
}

type ImageError = { retryable?: boolean; message?: string; code?: string } | string | boolean | null;

const props = withDefaults(
  defineProps<{
    progress?: ImageProgress | null;
    dims?: Dimensions | null;
    error?: ImageError;
    stoppable?: boolean;
    live?: boolean;
  }>(),
  { progress: null, dims: null, error: null, stoppable: false, live: false },
);
defineEmits<{ stop: []; retry: [] }>();

const elapsed = tileTimer(
  () => props.progress,
  () => !!props.error,
);
const size = computed(() => {
  const p = props.progress || {};
  const d = props.dims || {};
  return {
    w: p.width || d.w || 1024,
    h: p.height || d.h || 1024,
    n: props.error ? 1 : Math.max(1, Math.min(4, p.n || d.n || 1)),
  };
});
const cells = computed(() => Array.from({ length: size.value.n }, (_, i) => i));
const cellStyle = computed(() => imageCellStyle(size.value.w, size.value.h, props.error ? 2 : size.value.n));
const label = computed(() => imageProgressText(props.progress || {}, elapsed.value));
const stateLabel = computed(() => imageStateText(props.progress));
const queued = computed(
  () => ["queued", "waiting", "enhancing"].indexOf((props.progress || {}).state ?? "") >= 0,
);
const preview = computed(() => {
  const p = (props.progress || {}).preview;
  return typeof p === "string" && p.indexOf("data:image/") === 0 ? p : "";
});
const pct = computed(() => {
  const p = props.progress || {};
  return p.pct_real && typeof p.pct === "number" ? Math.max(0, Math.min(100, p.pct)) : null;
});
const errorText = computed(() => imageErrorText(props.error));
const retryable = computed(
  () => !(props.error && typeof props.error === "object" && props.error.retryable === false),
);
</script>

<template>
  <div class="elpis-img-cells" data-image-progress>
    <span v-if="!error" class="sr-only" role="status" aria-live="polite">{{ stateLabel }}</span>
    <div
      v-for="k in cells"
      :key="k"
      class="elpis-img-cell elpis-img-tile"
      :class="{ 'is-queued': queued && !error, 'is-error': !!error }"
      :style="cellStyle"
    >
      <div v-if="error" class="elpis-img-tile__err" :role="live ? 'alert' : 'status'" data-image-error>
        <i class="ph ph-warning-circle" aria-hidden="true"></i>
        <span>{{ errorText }}</span>
        <button v-if="retryable" type="button" class="elpis-img-btn" @click="$emit('retry')">
          {{ t("common:actions.retry") }}
        </button>
      </div>
      <template v-else>
        <img
          v-if="k === 0 && preview"
          :src="preview"
          alt=""
          class="elpis-img-tile__preview"
          aria-hidden="true"
        />
        <div v-else class="elpis-img-tile__wash" aria-hidden="true"></div>
        <div
          v-if="pct !== null"
          class="elpis-img-tile__fill"
          :style="{ height: pct + '%' }"
          aria-hidden="true"
        ></div>
        <div v-if="k === 0" class="elpis-img-tile__foot">
          <span class="elpis-img-tile__label" aria-hidden="true">{{ label }}</span>
          <button
            v-if="stoppable"
            type="button"
            class="elpis-img-tile__stop"
            :title="t('images:tile.stop')"
            :aria-label="t('images:tile.stop_generation')"
            @click="$emit('stop')"
          >
            <i class="ph ph-stop" aria-hidden="true"></i>
          </button>
        </div>
      </template>
    </div>
  </div>
</template>
