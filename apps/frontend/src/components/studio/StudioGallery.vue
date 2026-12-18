<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/studio/StudioGallery.vue — Studio gallery under its creation bar: images and video being created, originals grid (a video shows its first image and its duration) with versions badge and "⋯" menu, expired or deleted cells, pages on scroll, empty state, files dropped to import. -->
<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from "vue";
import type { StoredImage } from "@elpis/contracts";

import { useStudioDomain } from "../../features/studio/domain";
import { jobLabel } from "../../features/studio/job";
import type { JobPhase } from "../../features/studio/job";
import { clock, isVideo } from "../../features/studio/video";
import { t } from "../../platform/i18n";
import TransitionMenu from "../common/TransitionMenu.vue";
import StudioCreate from "./StudioCreate.vue";
import StudioTileMenu from "./StudioTileMenu.vue";

const d = useStudioDomain();
const scroller = useTemplateRef<HTMLElement>("scroller");
const dropping = ref(false);
const anchor = ref<HTMLElement | null>(null);
const menuImage = computed(() => d.studioItems.find((it) => it.id === d.studioMenuFor) ?? null);

/** The running creations: one waiting cell per image, one for the video with the time it has taken. */
const creating = computed(() => {
  const { phase, expected, videoJob } = d.studioCreation;
  const cell = (p: JobPhase, note: string) => ({
    label: jobLabel(p),
    note,
    percent: p.phase === "running" ? p.percent : null,
  });
  return [
    ...(videoJob.phase ? [cell(videoJob.phase, clock(videoJob.elapsed))] : []),
    ...(phase ? Array.from({ length: expected }, () => cell(phase, "")) : []),
  ];
});
watch(
  () => creating.value.length,
  (now, before) => {
    if (now > before) scroller.value?.scrollTo({ top: 0 });
  },
);

const label = (it: StoredImage): string => it.prompt || t("studio:gallery.untitled");

/** Close to the bottom, or a page too short to scroll: the next page. */
function loadIfNearEnd(): void {
  const el = scroller.value;
  if (el && el.scrollTop + el.clientHeight >= el.scrollHeight - 240) void d.loadMoreStudio();
}
watch(
  () => d.studioItems.length,
  () => void nextTick(loadIfNearEnd),
);

function toggleMenu(id: string, e: MouseEvent): void {
  anchor.value = e.currentTarget as HTMLElement;
  d.toggleStudioMenu(id);
}

const carriesFiles = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes("Files");

function onDragOver(e: DragEvent): void {
  if (!carriesFiles(e)) return;
  e.preventDefault();
  dropping.value = true;
}

function onDragLeave(e: DragEvent): void {
  const zone = e.currentTarget as HTMLElement;
  if (!(e.relatedTarget instanceof Node) || !zone.contains(e.relatedTarget)) dropping.value = false;
}

function onDrop(e: DragEvent): void {
  if (!carriesFiles(e)) return;
  e.preventDefault();
  dropping.value = false;
  const files = [...(e.dataTransfer?.files ?? [])];
  if (files.length) void d.importStudioFiles(files);
}
</script>

<template>
  <div
    class="relative flex-1 min-w-0 flex flex-col"
    data-studio-gallery
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <StudioCreate v-if="d.studioEngine?.available" class="relative z-10" />
    <div ref="scroller" class="flex-1 min-h-0 overflow-y-auto custom-scrollbar" @scroll="loadIfNearEnd">
      <div
        v-if="d.studioItems.length || creating.length"
        class="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-2.5 p-4"
        data-studio-grid
      >
        <div
          v-for="(job, k) in creating"
          :key="`creating-${k}`"
          class="aspect-square rounded-xl bg-slate-100 flex flex-col items-center justify-center gap-2 px-2 text-center text-[12.5px] text-slate-600"
          data-studio-creating
        >
          <i
            class="ph ph-circle-notch text-[22px] animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          ></i>
          <span :role="k === 0 ? 'status' : undefined">{{ job.label }}</span>
          <span v-if="job.note" class="tabular-nums" data-studio-creating-time>{{ job.note }}</span>
          <span
            v-if="job.percent !== null"
            class="w-24 h-1 rounded-full bg-slate-200 overflow-hidden"
            aria-hidden="true"
            ><span
              class="block h-full bg-blue-600 transition-[width] motion-reduce:transition-none"
              :style="{ width: `${job.percent}%` }"
            ></span
          ></span>
        </div>
        <div
          v-for="it in d.studioItems"
          :key="it.id"
          class="elpis-studio-cell relative aspect-square rounded-xl overflow-hidden bg-slate-100"
          :class="{ 'is-selected': d.studioSelected?.id === it.id, 'is-open': d.studioMenuFor === it.id }"
          :data-studio-cell="it.id"
        >
          <div
            v-if="d.studioCellState(it.id)"
            class="absolute inset-0 flex flex-col items-center justify-center gap-1 text-[12.5px] text-slate-500"
            data-studio-cell-state
          >
            <i
              class="ph text-[22px]"
              :class="d.studioCellState(it.id) === 'expired' ? 'ph-image-broken' : 'ph-trash'"
              aria-hidden="true"
            ></i>
            <span>{{
              d.studioCellState(it.id) === "expired"
                ? t("studio:gallery.expired")
                : t("studio:gallery.deleted")
            }}</span>
          </div>
          <template v-else>
            <button
              type="button"
              class="absolute inset-0 w-full h-full"
              :aria-label="t('studio:gallery.open', { name: label(it) })"
              :aria-current="d.studioSelected?.id === it.id ? 'true' : undefined"
              data-studio-open
              @click="d.selectStudioImage(it.id)"
            >
              <video
                v-if="isVideo(it)"
                :src="`${it.url}#t=0.1`"
                muted
                playsinline
                preload="metadata"
                tabindex="-1"
                class="w-full h-full object-cover"
                @error="d.markStudioExpired(it.id)"
              ></video>
              <img
                v-else
                :src="it.thumb_url || it.url"
                alt=""
                loading="lazy"
                decoding="async"
                class="w-full h-full object-cover"
                @error="d.markStudioExpired(it.id)"
              />
            </button>
            <span
              v-if="isVideo(it)"
              class="elpis-studio-badge absolute left-1.5 bottom-1.5 inline-flex items-center gap-1 h-5 px-1.5 rounded-md text-[11.5px] tabular-nums"
              :title="t('studio:video.badge')"
              data-studio-video-badge
            >
              <i class="ph ph-play" aria-hidden="true"></i>{{ clock(it.seconds ?? 0) }}
            </span>
            <span
              v-else-if="it.versions > 0"
              class="elpis-studio-badge absolute left-1.5 bottom-1.5 inline-flex items-center gap-1 h-5 px-1.5 rounded-md text-[11.5px] tabular-nums"
              :title="t('studio:gallery.versions', { count: it.versions })"
              data-studio-versions-badge
            >
              <i class="ph ph-stack" aria-hidden="true"></i>{{ it.versions + 1 }}
            </span>
            <div class="elpis-studio-cell__actions absolute right-1.5 top-1.5">
              <button
                type="button"
                class="elpis-studio-badge w-7 h-7 rounded-md flex items-center justify-center text-[15px]"
                :title="t('studio:menu.label')"
                :aria-label="t('studio:menu.label')"
                aria-haspopup="menu"
                :aria-expanded="d.studioMenuFor === it.id ? 'true' : 'false'"
                :data-studio-menu-button="it.id"
                @click="toggleMenu(it.id, $event)"
              >
                <i class="ph ph-dots-three" aria-hidden="true"></i>
              </button>
            </div>
          </template>
        </div>
      </div>

      <div
        v-else-if="!d.studioLoading && !d.studioError"
        class="mx-auto my-20 max-w-[360px] px-4 text-center text-slate-500"
        data-studio-empty
      >
        <i class="ph ph-images-square text-[40px] text-slate-400" aria-hidden="true"></i>
        <h3 class="mt-2.5 mb-1 text-[15px] font-semibold text-slate-800">
          {{ d.studioFilter === "chat" ? t("studio:gallery.empty_chat") : t("studio:gallery.empty") }}
        </h3>
        <p class="text-[13px]">{{ t("studio:gallery.empty_hint") }}</p>
      </div>

      <p
        v-if="d.studioError"
        role="alert"
        class="flex items-center justify-center gap-3 py-6 text-[13px] text-red-600"
        data-studio-error
      >
        {{ d.studioError }}
        <button
          type="button"
          class="h-7 px-2.5 rounded-md text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors"
          @click="d.loadMoreStudio()"
        >
          {{ t("common:actions.retry") }}
        </button>
      </p>
      <p
        v-if="d.studioLoading"
        role="status"
        class="flex items-center justify-center gap-2 py-6 text-[13px] text-slate-500"
      >
        <i class="ph ph-circle-notch animate-spin" aria-hidden="true"></i>{{ t("common:states.loading") }}
      </p>
    </div>

    <Transition name="fade">
      <div
        v-if="dropping"
        class="elpis-studio-drop absolute inset-2 rounded-xl flex items-center justify-center text-sm font-medium pointer-events-none"
        data-studio-drop
      >
        {{ t("studio:gallery.drop") }}
      </div>
    </Transition>

    <TransitionMenu>
      <StudioTileMenu v-if="menuImage && anchor" :key="menuImage.id" :image="menuImage" :anchor="anchor" />
    </TransitionMenu>
  </div>
</template>
