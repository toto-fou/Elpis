<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/modals/ImageGallery.vue — library of generated images ("More › Library", Images mode, Settings): account or chat filter, pages on scroll, expired or deleted states. -->
<script setup lang="ts">
import { useModalsDomain } from "../../../features/chat/modals/domain";
import { t } from "../../../platform/i18n";

const m = useModalsDomain();
</script>

<template>
  <!-- Personal gallery (features/images): account images or the
           open chat, by pages on scroll; click = viewer. -->
  <Transition name="modal">
    <div
      v-if="m.imageGallery"
      class="elpis-img-gallery"
      role="dialog"
      aria-modal="true"
      :aria-label="t('chat:modals.gallery.label')"
      tabindex="-1"
      data-image-gallery
      @click.self="m.closeImageGallery()"
      @keydown="m.imageGalleryKeydown"
    >
      <div class="elpis-img-gallery__box">
        <header class="elpis-img-gallery__head">
          <h2 class="elpis-img-gallery__title">{{ t("chat:modals.gallery.title") }}</h2>
          <span
            v-if="m.imageGallery.keep"
            class="elpis-img-gallery__count"
            :title="t('chat:modals.gallery.keep_title')"
            >{{ m.imageGallery.total }}/{{ m.imageGallery.keep }}</span
          >
          <div class="elpis-img-gallery__filters" role="group" :aria-label="t('chat:modals.gallery.filter')">
            <button
              type="button"
              class="elpis-img-chip"
              :aria-pressed="m.imageGallery.filter === 'all' ? 'true' : 'false'"
              @click="m.setGalleryFilter('all')"
            >
              {{ t("chat:modals.gallery.all") }}
            </button>
            <button
              type="button"
              class="elpis-img-chip"
              :aria-pressed="m.imageGallery.filter === 'chat' ? 'true' : 'false'"
              :disabled="!m.currentChatId"
              :title="m.currentChatId ? '' : t('chat:modals.gallery.no_chat_open')"
              @click="m.setGalleryFilter('chat')"
            >
              {{ t("chat:modals.gallery.this_chat") }}
            </button>
          </div>
          <button
            type="button"
            class="elpis-img-viewer__close"
            :title="t('chat:modals.gallery.close_title')"
            :aria-label="t('chat:modals.gallery.close')"
            @click="m.closeImageGallery()"
          >
            <i class="ph ph-x" aria-hidden="true"></i>
          </button>
        </header>
        <div class="elpis-img-gallery__grid custom-scrollbar" @scroll="m.onGalleryScroll($event)">
          <div
            v-for="(it, i) in m.imageGallery.items"
            :key="it.id"
            class="elpis-img-gallery__cell"
            :data-image-id="it.id"
          >
            <div v-if="m.imageCellState(it.id)" class="elpis-img-frame">
              <i
                class="ph"
                :class="m.imageCellState(it.id) === 'expired' ? 'ph-image-broken' : 'ph-trash'"
                aria-hidden="true"
              ></i>
              <span>{{
                m.imageCellState(it.id) === "expired"
                  ? t("chat:modals.gallery.expired")
                  : t("chat:modals.gallery.deleted")
              }}</span>
            </div>
            <template v-else>
              <button
                type="button"
                class="elpis-img-open"
                :aria-label="
                  t('chat:modals.gallery.enlarge', { name: it.prompt || t('chat:modals.gallery.image') })
                "
                @click="m.openGalleryItem(i)"
              >
                <img
                  :src="it.thumb_url || it.url"
                  :alt="it.prompt || t('chat:modals.gallery.generated_image')"
                  loading="lazy"
                  decoding="async"
                  @error="m.markImageExpired(it.id)"
                />
              </button>
              <div class="elpis-img-actions">
                <button
                  type="button"
                  class="elpis-img-act"
                  :title="t('common:actions.download')"
                  :aria-label="t('chat:modals.gallery.download')"
                  @click.stop="m.downloadImage(it, it.prompt)"
                >
                  <i class="ph ph-download-simple" aria-hidden="true"></i>
                </button>
                <button
                  type="button"
                  class="elpis-img-act is-danger"
                  :title="t('common:actions.delete')"
                  :aria-label="t('chat:modals.gallery.delete')"
                  @click.stop="m.removeImage(it)"
                >
                  <i class="ph ph-trash" aria-hidden="true"></i>
                </button>
              </div>
            </template>
          </div>
          <p
            v-if="!m.imageGallery.loading && !m.imageGallery.items.length && !m.imageGallery.error"
            class="elpis-img-gallery__empty"
          >
            {{
              m.imageGallery.filter === "chat"
                ? t("chat:modals.gallery.empty_chat")
                : t("chat:modals.gallery.empty")
            }}
          </p>
          <p v-if="m.imageGallery.error" class="elpis-img-gallery__empty is-err">
            {{ m.imageGallery.error }}
          </p>
          <p v-if="m.imageGallery.loading" class="elpis-img-gallery__empty" role="status">
            <i class="ph ph-circle-notch animate-spin" aria-hidden="true"></i>
            {{ t("common:states.loading") }}
          </p>
        </div>
      </div>
    </div>
  </Transition>
</template>
