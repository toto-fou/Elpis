<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/studio/StudioPanel.vue — open image or video of the Studio: preview (full screen on click) or player, edit, start a video from it, reuse of its prompt, prompt typed and sent, details, versions, download, copy, delete confirmed in place, previous and next. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from "vue";

import { useStudioDomain } from "../../features/studio/domain";
import { clock, isVideo } from "../../features/studio/video";
import { formatDateTime } from "../../platform/format";
import { t } from "../../platform/i18n";

const d = useStudioDomain();
const shown = computed(() => d.studioShown);
const original = computed(() => d.studioSelected);
const armed = computed(() => !!shown.value && d.isStudioArmed("panel", shown.value.id));
/** The image the shown video starts from, while it is in the gallery. */
const start = computed(() => d.studioItems.find((it) => it.id === shown.value?.start_image));
const chatTitle = computed(() => {
  const id = shown.value?.chat_id;
  return d.chats.find((c) => c.id === id)?.title || t("studio:panel.open_chat");
});

/** Press outside the armed button: disarmed. */
function outside(e: Event): void {
  if (!(e.target instanceof Element) || !e.target.closest("[data-studio-delete]")) d.disarmStudioDelete();
}
watch(armed, (on) => {
  if (on) globalThis.document.addEventListener("pointerdown", outside, true);
  else globalThis.document.removeEventListener("pointerdown", outside, true);
});
onBeforeUnmount(() => globalThis.document.removeEventListener("pointerdown", outside, true));

/** Focus leaving the armed button for another control: disarmed. */
function onDeleteBlur(e: FocusEvent): void {
  if (armed.value && e.relatedTarget) d.disarmStudioDelete();
}

const BUTTON =
  "inline-flex items-center gap-1.5 h-[30px] px-3 rounded-lg text-[13px] font-medium whitespace-nowrap transition-colors";
const SECONDARY = "bg-slate-100 text-slate-800 hover:bg-slate-200";
const ICON =
  "w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 flex items-center justify-center transition-colors disabled:opacity-40 disabled:pointer-events-none";
</script>

<template>
  <aside
    class="w-[340px] lg:w-[380px] shrink-0 border-l border-slate-200 flex flex-col min-h-0"
    :aria-label="t('studio:panel.label')"
    data-studio-panel
  >
    <div
      v-if="!shown || !original"
      class="flex-1 flex flex-col items-center justify-center gap-2 p-6 text-center text-[13px] text-slate-500"
      data-studio-panel-empty
    >
      <i class="ph ph-image text-[30px] text-slate-400" aria-hidden="true"></i>
      <p>{{ t("studio:panel.empty") }}</p>
    </div>
    <template v-else>
      <div class="h-11 shrink-0 flex items-center gap-1 pl-3.5 pr-2 border-b border-slate-200">
        <span class="mr-auto text-[12.5px] text-slate-500 tabular-nums" data-studio-position
          >{{ d.studioPosition.index + 1 }} / {{ d.studioPosition.count }}</span
        >
        <button
          type="button"
          :class="ICON"
          :title="t('studio:panel.previous')"
          :aria-label="t('studio:panel.previous')"
          :disabled="d.studioPosition.index <= 0"
          data-studio-previous
          @click="d.stepStudio(-1)"
        >
          <i class="ph ph-caret-left" aria-hidden="true"></i>
        </button>
        <button
          type="button"
          :class="ICON"
          :title="t('studio:panel.next')"
          :aria-label="t('studio:panel.next')"
          :disabled="d.studioPosition.index >= d.studioPosition.count - 1"
          data-studio-next
          @click="d.stepStudio(1)"
        >
          <i class="ph ph-caret-right" aria-hidden="true"></i>
        </button>
      </div>
      <div
        :key="shown.id"
        class="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-3.5 flex flex-col gap-3.5"
        :data-studio-shown="shown.id"
      >
        <video
          v-if="isVideo(shown)"
          :src="shown.url"
          :aria-label="shown.prompt || t('studio:gallery.untitled')"
          :style="{ aspectRatio: `${shown.width} / ${shown.height}` }"
          controls
          loop
          playsinline
          class="block w-full rounded-xl bg-slate-100"
          data-studio-player
        ></video>
        <button
          v-else
          type="button"
          class="block w-full rounded-xl overflow-hidden bg-slate-100 cursor-zoom-in"
          :style="{ aspectRatio: `${shown.width} / ${shown.height}` }"
          :title="t('studio:panel.full_screen')"
          :aria-label="t('studio:panel.full_screen')"
          data-studio-preview
          @click="d.imgZoom = shown.url"
        >
          <img
            :src="shown.url"
            :alt="shown.prompt || t('studio:gallery.untitled')"
            class="w-full h-full object-contain"
          />
        </button>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-if="d.studioCanEdit && !isVideo(shown)"
            type="button"
            :class="[BUTTON, 'bg-blue-600 text-white hover:bg-blue-700']"
            data-studio-edit
            @click="d.openStudioEditor(shown)"
          >
            <i class="ph ph-sliders-horizontal text-[15px]" aria-hidden="true"></i
            >{{ t("studio:panel.edit") }}
          </button>
          <button
            v-if="d.studioEngine?.available && d.studioEngine.video?.start_image && !isVideo(shown)"
            type="button"
            :class="[BUTTON, SECONDARY]"
            :title="t('studio:video.animate_title')"
            data-studio-animate
            @click="d.studioCreation.animate(shown)"
          >
            <i class="ph ph-film-strip text-[15px]" aria-hidden="true"></i>{{ t("studio:video.animate") }}
          </button>
          <button
            v-if="shown.prompt && d.studioEngine?.available"
            type="button"
            :class="[BUTTON, SECONDARY]"
            :title="t('studio:panel.reuse_title')"
            data-studio-reuse
            @click="d.studioCreation.reuse(shown)"
          >
            <i class="ph ph-arrow-u-up-left text-[15px]" aria-hidden="true"></i>{{ t("studio:panel.reuse") }}
          </button>
        </div>
        <p v-if="shown.prompt" class="text-sm leading-relaxed text-slate-800 break-words" data-studio-prompt>
          {{ shown.prompt }}
        </p>
        <details v-if="shown.revised_prompt" class="text-[13px] text-slate-600" data-studio-sent-prompt>
          <summary class="cursor-pointer">{{ t("studio:panel.sent_prompt") }}</summary>
          <p class="mt-1 leading-relaxed break-words">{{ shown.revised_prompt }}</p>
        </details>
        <dl class="grid grid-cols-[110px_1fr] gap-x-2.5 gap-y-1.5 text-[13px]" data-studio-details>
          <dt class="text-slate-500">{{ t("studio:panel.created") }}</dt>
          <dd class="text-slate-800">
            {{ formatDateTime(shown.created_at * 1000, { dateStyle: "medium", timeStyle: "short" }) }}
          </dd>
          <dt class="text-slate-500">{{ t("studio:panel.size") }}</dt>
          <dd class="text-slate-800 tabular-nums">{{ shown.width }} × {{ shown.height }}</dd>
          <template v-if="shown.seconds !== undefined">
            <dt class="text-slate-500">{{ t("studio:video.duration") }}</dt>
            <dd class="text-slate-800 tabular-nums">{{ clock(shown.seconds) }}</dd>
          </template>
          <template v-if="start">
            <dt class="text-slate-500">{{ t("studio:video.start_image") }}</dt>
            <dd>
              <button
                type="button"
                class="text-left text-blue-600 hover:underline break-words line-clamp-2"
                data-studio-start-image
                @click="start && d.selectStudioImage(start.id)"
              >
                {{ start.prompt || t("studio:gallery.untitled") }}
              </button>
            </dd>
          </template>
          <template v-if="shown.model">
            <dt class="text-slate-500">{{ t("studio:panel.model") }}</dt>
            <dd class="text-slate-800 break-words">{{ shown.model }}</dd>
          </template>
          <template v-if="shown.seed !== undefined">
            <dt class="text-slate-500">{{ t("studio:panel.seed") }}</dt>
            <dd class="text-slate-800 tabular-nums">{{ shown.seed }}</dd>
          </template>
          <template v-if="shown.chat_id">
            <dt class="text-slate-500">{{ t("studio:panel.conversation") }}</dt>
            <dd>
              <button
                type="button"
                class="text-left text-blue-600 hover:underline break-words"
                data-studio-conversation
                @click="shown.chat_id && d.openStudioConversation(shown.chat_id)"
              >
                {{ chatTitle }}
              </button>
            </dd>
          </template>
        </dl>
        <div v-if="original.versions > 0" data-studio-versions>
          <p class="mb-1.5 text-[12.5px] font-semibold text-slate-500">{{ t("studio:panel.versions") }}</p>
          <p v-if="d.studioVersionsError" role="alert" class="text-[12.5px] text-red-600">
            {{ d.studioVersionsError }}
          </p>
          <p v-else-if="d.studioVersionsLoading" role="status" class="text-[12.5px] text-slate-500">
            {{ t("common:states.loading") }}
          </p>
          <div v-else class="flex gap-2 overflow-x-auto p-1 -mx-1 custom-scrollbar">
            <button
              v-for="(v, i) in d.studioVersions"
              :key="v.id"
              type="button"
              class="shrink-0 w-16 text-center text-[11.5px] text-slate-500"
              :aria-pressed="v.id === shown.id ? 'true' : 'false'"
              :data-studio-version="v.id"
              @click="d.showStudioVersion(v.id)"
            >
              <span
                class="elpis-studio-thumb block w-16 h-16 mb-0.5 rounded-lg overflow-hidden bg-slate-100"
                :class="{ 'is-selected': v.id === shown.id }"
              >
                <img :src="v.thumb_url || v.url" alt="" loading="lazy" class="w-full h-full object-cover" />
              </span>
              {{ i === 0 ? t("studio:panel.original") : t("studio:panel.version", { n: i }) }}
            </button>
          </div>
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button
            type="button"
            :class="[BUTTON, SECONDARY]"
            data-studio-download
            @click="d.downloadStudioImage(shown)"
          >
            <i class="ph ph-download-simple text-[15px]" aria-hidden="true"></i
            >{{ t("common:actions.download") }}
          </button>
          <button
            v-if="shown.prompt"
            type="button"
            :class="[BUTTON, SECONDARY]"
            data-studio-copy
            @click="d.copyStudioPrompt(shown)"
          >
            <i class="ph ph-copy text-[15px]" aria-hidden="true"></i>{{ t("studio:panel.copy_prompt") }}
          </button>
        </div>
      </div>
      <div class="shrink-0 flex items-center justify-between gap-3 px-3.5 py-2.5 border-t border-slate-200">
        <span class="text-[12px] text-slate-500" aria-live="polite" data-studio-delete-note>{{
          armed && shown.parent_id === null && shown.versions > 0
            ? t("studio:panel.delete_versions", { count: shown.versions })
            : ""
        }}</span>
        <button
          type="button"
          :class="[
            BUTTON,
            'shrink-0 min-w-[104px] justify-center text-red-700',
            armed ? 'bg-red-50' : 'hover:bg-red-50',
          ]"
          data-studio-delete
          @click="d.requestStudioDelete(shown, 'panel')"
          @blur="onDeleteBlur"
        >
          <i class="ph ph-trash text-[15px]" aria-hidden="true"></i
          >{{ armed ? t("common:actions.confirm") : t("common:actions.delete") }}
        </button>
      </div>
    </template>
  </aside>
</template>
