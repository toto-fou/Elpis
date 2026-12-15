<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/modals/ImageViewer.vue — viewer of generated images: navigation between the images of a result, description, actions (edit, download, copy, delete); also the browser captures of a reply (step, download). -->
<script setup lang="ts">
import { ref } from "vue";

import { useModalsDomain } from "../../../features/chat/modals/domain";
import { t } from "../../../platform/i18n";

const m = useModalsDomain();
// Captures re-read from the server and gone since (browser session closed).
const lostUrls = ref<ReadonlySet<string>>(new Set());
function markLost(url: string | undefined): void {
  if (url && m.imageViewer?.captures) lostUrls.value = new Set([...lostUrls.value, url]);
}
</script>

<template>
  <!-- Viewer of generated images (features/images): ← → between the images
           of the same result, description, model, seed, actions. Escape: cascade
           of app.js; focus kept within the window (imageViewerKeydown). -->
  <Transition name="modal">
    <div
      v-if="m.imageViewer && m.imageViewerCurrent"
      class="elpis-img-viewer"
      role="dialog"
      aria-modal="true"
      :aria-label="
        m.imageViewer.captures ? t('chat:modals.viewer.capture') : t('chat:modals.viewer.generated_image')
      "
      tabindex="-1"
      data-image-viewer
      @click.self="m.closeImageViewer()"
      @keydown="m.imageViewerKeydown($event)"
    >
      <div class="elpis-img-viewer__stage" @click.self="m.closeImageViewer()">
        <span
          v-if="m.imageViewerCurrent.url && lostUrls.has(m.imageViewerCurrent.url)"
          class="text-[13px] text-slate-300"
          data-capture-expiree
          >{{ t("chat:modals.viewer.capture_expired") }}</span
        >
        <img
          v-else
          :src="m.imageViewerCurrent.url"
          :alt="m.imageViewerPrompt || t('chat:modals.viewer.generated_image')"
          :width="m.imageViewerCurrent.width || undefined"
          :height="m.imageViewerCurrent.height || undefined"
          @error="markLost(m.imageViewerCurrent.url)"
        />
        <button
          v-if="m.imageViewer.items.length > 1"
          type="button"
          class="elpis-img-viewer__nav is-prev"
          :aria-label="t('chat:modals.viewer.previous')"
          @click="m.imageViewerStep(-1)"
        >
          <i class="ph ph-caret-left" aria-hidden="true"></i>
        </button>
        <button
          v-if="m.imageViewer.items.length > 1"
          type="button"
          class="elpis-img-viewer__nav is-next"
          :aria-label="t('chat:modals.viewer.next')"
          @click="m.imageViewerStep(1)"
        >
          <i class="ph ph-caret-right" aria-hidden="true"></i>
        </button>
      </div>
      <aside class="elpis-img-viewer__panel">
        <div class="elpis-img-viewer__head">
          <span v-if="m.imageViewer.items.length > 1" class="elpis-img-viewer__count"
            >{{ m.imageViewer.idx + 1 }} / {{ m.imageViewer.items.length }}</span
          >
          <button
            type="button"
            class="elpis-img-viewer__close"
            :title="t('chat:modals.viewer.close_title')"
            :aria-label="t('common:actions.close')"
            @click="m.closeImageViewer()"
          >
            <i class="ph ph-x" aria-hidden="true"></i>
          </button>
        </div>
        <p v-if="m.imageViewerPrompt" class="elpis-img-viewer__prompt">{{ m.imageViewerPrompt }}</p>
        <p v-if="m.imageViewerInfo" class="elpis-img-viewer__meta">{{ m.imageViewerInfo }}</p>
        <div class="elpis-img-viewer__actions">
          <button
            v-if="m.imageCanEdit && !m.imageViewer.captures"
            type="button"
            class="elpis-img-btn"
            @click="
              m.editGeneratedImage(m.imageViewerCurrent);
              m.closeImageViewer();
            "
          >
            <i class="ph ph-pencil-simple" aria-hidden="true"></i>{{ t("common:actions.edit") }}
          </button>
          <button
            type="button"
            class="elpis-img-btn"
            @click="m.downloadImage(m.imageViewerCurrent, m.imageViewerNamePrompt)"
          >
            <i class="ph ph-download-simple" aria-hidden="true"></i>{{ t("common:actions.download") }}
          </button>
          <button
            v-if="m.imageViewerPrompt && !m.imageViewer.captures"
            type="button"
            class="elpis-img-btn"
            @click="m.copyImageText(m.imageViewerPrompt)"
          >
            <i class="ph ph-copy" aria-hidden="true"></i>{{ t("common:actions.copy") }}
          </button>
          <button
            v-if="m.imageViewerCurrent.chat_id && m.imageGallery"
            type="button"
            class="elpis-img-btn"
            data-image-goto-chat
            @click="m.openImageChat(String(m.imageViewerCurrent.chat_id))"
          >
            <i class="ph ph-chat-circle-text" aria-hidden="true"></i>{{ t("chat:modals.viewer.chat") }}
          </button>
          <button
            v-if="!m.imageViewer.captures"
            type="button"
            class="elpis-img-btn is-danger"
            @click="m.removeImage(m.imageViewerCurrent)"
          >
            <i class="ph ph-trash" aria-hidden="true"></i>{{ t("common:actions.delete") }}
          </button>
        </div>
      </aside>
    </div>
  </Transition>
</template>
