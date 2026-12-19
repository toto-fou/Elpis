<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/studio/StudioTileMenu.vue — "⋯" menu of a Studio tile: open, edit, AI edit, start a video from it, reuse of its prompt, download, copy the prompt, open the conversation, delete confirmed in place; arrows, outside press, focus back on its button. -->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from "vue";
import type { StoredImage } from "@elpis/contracts";

import { focusFirst, navigateMenu } from "../../features/chat/page/menu-keyboard";
import { listenForClose } from "../../features/chat/page/more-pages-menu";
import { useStudioDomain } from "../../features/studio/domain";
import { isVideo } from "../../features/studio/video";
import { t } from "../../platform/i18n";

const props = defineProps<{ image: StoredImage; anchor: HTMLElement }>();
const d = useStudioDomain();
const menu = useTemplateRef<HTMLElement>("menu");
const position = ref({ left: 0, top: 0 });
const armed = computed(() => d.isStudioArmed("menu", props.image.id));

/** Under the button, right edges aligned, never left of the Studio (the sidebar would cover it); above the button when the window lacks room below. */
function place(): void {
  const r = props.anchor.getBoundingClientRect();
  const width = menu.value?.offsetWidth ?? 0;
  const height = menu.value?.offsetHeight ?? 0;
  const studio = props.anchor.closest("[data-studio]")?.getBoundingClientRect().left ?? 0;
  const left = Math.max(studio + 8, Math.min(r.right - width, globalThis.innerWidth - width - 8));
  const below = r.bottom + 4;
  const top = below + height > globalThis.innerHeight - 8 ? Math.max(8, r.top - height - 4) : below;
  position.value = { left, top };
}

/** An action closes the menu first; focus goes back to the tile's button. */
function run(action: () => unknown): void {
  d.closeStudioMenu();
  props.anchor.focus();
  void action();
}

function onKeydown(e: KeyboardEvent): void {
  if (menu.value && navigateMenu(e, menu.value)) return;
  if (e.key === "Tab") d.closeStudioMenu();
}

function outside(e: Event): void {
  const target = e.target as Node;
  if (!menu.value?.contains(target) && !props.anchor.contains(target)) d.closeStudioMenu();
}

let removeListeners: (() => void) | null = null;
onMounted(async () => {
  removeListeners = listenForClose(outside, () => d.closeStudioMenu());
  place();
  await nextTick();
  place();
  focusFirst(menu.value);
});
// Focus held by the menu goes back to its button, or to the open tile when the image was deleted.
onBeforeUnmount(() => {
  removeListeners?.();
  if (!menu.value?.contains(globalThis.document.activeElement)) return;
  if (props.anchor.isConnected) {
    props.anchor.focus();
    return;
  }
  const id = d.studioSelected?.id;
  void nextTick(() =>
    globalThis.document
      .querySelector<HTMLElement>(`[data-studio-cell="${id ?? ""}"] [data-studio-open]`)
      ?.focus(),
  );
});

const ITEM =
  "w-full text-left flex items-center gap-2.5 px-2.5 py-[7px] rounded-lg text-[13.5px] text-slate-800 hover:bg-slate-100 transition-colors";
</script>

<template>
  <div
    ref="menu"
    role="menu"
    :aria-label="t('studio:menu.label')"
    class="menu-ancre-droite fixed z-[100] w-56 p-1.5 rounded-xl border border-slate-200 bg-white shadow-xl flex flex-col"
    :style="{ left: position.left + 'px', top: position.top + 'px' }"
    data-studio-menu
    @keydown="onKeydown"
  >
    <button
      type="button"
      role="menuitem"
      :class="ITEM"
      data-menu-action="open"
      @click="run(() => d.selectStudioImage(props.image.id))"
    >
      <i class="ph ph-arrow-square-out text-[17px] text-slate-500" aria-hidden="true"></i
      >{{ t("studio:menu.open") }}
    </button>
    <button
      v-if="d.studioCanEdit && !isVideo(props.image)"
      type="button"
      role="menuitem"
      :class="ITEM"
      data-menu-action="edit"
      @click="run(() => d.openStudioEditor(props.image))"
    >
      <i class="ph ph-sliders-horizontal text-[17px] text-slate-500" aria-hidden="true"></i
      >{{ t("studio:panel.edit") }}
    </button>
    <button
      v-if="d.studioCanEditWithAi && !isVideo(props.image)"
      type="button"
      role="menuitem"
      :class="ITEM"
      data-menu-action="edit-ai"
      @click="run(() => d.openStudioEditor(props.image, 'instruction'))"
    >
      <i class="ph ph-magic-wand text-[17px] text-slate-500" aria-hidden="true"></i
      >{{ t("studio:menu.edit_ai") }}
    </button>
    <button
      v-if="d.studioEngine?.available && d.studioEngine.video?.start_image && !isVideo(props.image)"
      type="button"
      role="menuitem"
      :class="ITEM"
      data-menu-action="animate"
      @click="run(() => d.studioCreation.animate(props.image))"
    >
      <i class="ph ph-film-strip text-[17px] text-slate-500" aria-hidden="true"></i
      >{{ t("studio:video.animate") }}
    </button>
    <button
      v-if="props.image.prompt && d.studioEngine?.available"
      type="button"
      role="menuitem"
      :class="ITEM"
      data-menu-action="reuse"
      @click="run(() => d.studioCreation.reuse(props.image))"
    >
      <i class="ph ph-arrow-u-up-left text-[17px] text-slate-500" aria-hidden="true"></i
      >{{ t("studio:panel.reuse") }}
    </button>
    <hr class="my-1 mx-1 border-slate-100" />
    <button
      type="button"
      role="menuitem"
      :class="ITEM"
      data-menu-action="download"
      @click="run(() => d.downloadStudioImage(props.image))"
    >
      <i class="ph ph-download-simple text-[17px] text-slate-500" aria-hidden="true"></i
      >{{ t("common:actions.download") }}
    </button>
    <button
      v-if="props.image.prompt"
      type="button"
      role="menuitem"
      :class="ITEM"
      data-menu-action="copy-prompt"
      @click="run(() => d.copyStudioPrompt(props.image))"
    >
      <i class="ph ph-copy text-[17px] text-slate-500" aria-hidden="true"></i
      >{{ t("studio:panel.copy_prompt") }}
    </button>
    <button
      v-if="props.image.chat_id"
      type="button"
      role="menuitem"
      :class="ITEM"
      data-menu-action="open-chat"
      @click="run(() => props.image.chat_id && d.openStudioConversation(props.image.chat_id))"
    >
      <i class="ph ph-chat-circle-text text-[17px] text-slate-500" aria-hidden="true"></i
      >{{ t("studio:panel.open_chat") }}
    </button>
    <hr class="my-1 mx-1 border-slate-100" />
    <button
      type="button"
      role="menuitem"
      class="w-full text-left flex items-start gap-2.5 px-2.5 py-[7px] rounded-lg text-[13.5px] text-red-700 transition-colors"
      :class="armed ? 'bg-red-50' : 'hover:bg-red-50'"
      data-menu-action="delete"
      @click="d.requestStudioDelete(props.image, 'menu')"
    >
      <i class="ph ph-trash text-[17px] mt-px" aria-hidden="true"></i>
      <span class="flex flex-col">
        <span>{{ armed ? t("studio:menu.confirm_delete") : t("common:actions.delete") }}</span>
        <small v-if="armed && props.image.versions > 0" class="text-[12px] text-slate-500">{{
          t("studio:menu.delete_versions", { count: props.image.versions })
        }}</small>
      </span>
    </button>
  </div>
</template>
