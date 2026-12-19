<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/studio/StudioTileMenu.vue — entries of a Studio image in the shared menu: open, edit, AI edit, start a video from it, reuse of its prompt, download, copy the prompt, open the conversation, delete; the parent carries role="menu". -->
<script setup lang="ts">
import { computed } from "vue";

import { useStudioDomain } from "../../features/studio/domain";
import { isVideo } from "../../features/studio/video";
import { t } from "../../platform/i18n";

const props = defineProps<{ imageId: string }>();
const emit = defineEmits<{ close: [] }>();
const d = useStudioDomain();
const image = computed(() => d.studioItems.find((it) => it.id === props.imageId));

/** The menu closes first and gives the focus back to its button. */
function run(action: () => unknown): void {
  emit("close");
  void action();
}

const ITEM =
  "w-full text-left px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none rounded-lg flex items-center gap-2.5 transition-colors";
</script>

<template>
  <template v-if="image">
    <button
      type="button"
      role="menuitem"
      :class="ITEM"
      data-menu-action="open"
      @click="run(() => image && d.selectStudioImage(image.id))"
    >
      <i class="ph ph-arrow-square-out text-slate-500" aria-hidden="true"></i>{{ t("studio:menu.open") }}
    </button>
    <button
      v-if="d.studioCanEdit && !isVideo(image)"
      type="button"
      role="menuitem"
      :class="ITEM"
      data-menu-action="edit"
      @click="run(() => image && d.openStudioEditor(image))"
    >
      <i class="ph ph-sliders-horizontal text-slate-500" aria-hidden="true"></i>{{ t("studio:panel.edit") }}
    </button>
    <button
      v-if="d.studioCanEditWithAi && !isVideo(image)"
      type="button"
      role="menuitem"
      :class="ITEM"
      data-menu-action="edit-ai"
      @click="run(() => image && d.openStudioEditor(image, 'instruction'))"
    >
      <i class="ph ph-magic-wand text-slate-500" aria-hidden="true"></i>{{ t("studio:menu.edit_ai") }}
    </button>
    <button
      v-if="d.studioEngine?.available && d.studioEngine.video?.start_image && !isVideo(image)"
      type="button"
      role="menuitem"
      :class="ITEM"
      data-menu-action="animate"
      @click="run(() => image && d.studioCreation.animate(image))"
    >
      <i class="ph ph-film-strip text-slate-500" aria-hidden="true"></i>{{ t("studio:video.animate") }}
    </button>
    <button
      v-if="image.prompt && d.studioEngine?.available"
      type="button"
      role="menuitem"
      :class="ITEM"
      data-menu-action="reuse"
      @click="run(() => image && d.studioCreation.reuse(image))"
    >
      <i class="ph ph-arrow-u-up-left text-slate-500" aria-hidden="true"></i>{{ t("studio:panel.reuse") }}
    </button>
    <div class="h-px bg-slate-100 my-1 mx-2" role="separator"></div>
    <button
      type="button"
      role="menuitem"
      :class="ITEM"
      data-menu-action="download"
      @click="run(() => image && d.downloadStudioImage(image))"
    >
      <i class="ph ph-download-simple text-slate-500" aria-hidden="true"></i
      >{{ t("common:actions.download") }}
    </button>
    <button
      v-if="image.prompt"
      type="button"
      role="menuitem"
      :class="ITEM"
      data-menu-action="copy-prompt"
      @click="run(() => image && d.copyStudioPrompt(image))"
    >
      <i class="ph ph-copy text-slate-500" aria-hidden="true"></i>{{ t("studio:panel.copy_prompt") }}
    </button>
    <button
      v-if="image.chat_id"
      type="button"
      role="menuitem"
      :class="ITEM"
      data-menu-action="open-chat"
      @click="run(() => image?.chat_id && d.openStudioConversation(image.chat_id))"
    >
      <i class="ph ph-chat-circle-text text-slate-500" aria-hidden="true"></i
      >{{ t("studio:panel.open_chat") }}
    </button>
    <div class="h-px bg-slate-100 my-1 mx-2" role="separator"></div>
    <button
      type="button"
      role="menuitem"
      :class="[ITEM, 'text-red-600 hover:bg-red-50 focus:bg-red-50']"
      data-menu-action="delete"
      @click="run(() => image && d.deleteStudioImage(image))"
    >
      <i class="ph ph-trash text-red-500" aria-hidden="true"></i> {{ t("common:actions.delete") }}
    </button>
  </template>
</template>
