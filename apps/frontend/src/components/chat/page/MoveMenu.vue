<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/MoveMenu.vue — "Move to" entry of the conversation menu and its panel beside that menu: projects, out of the project, new project. -->
<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from "vue";

import { MENU_ITEM } from "../../../features/chat/page/chat-menu";
import type { ChatAction } from "../../../features/chat/page/chat-menu";
import { focusFirst, navigateMenu } from "../../../features/chat/page/menu-keyboard";
import { moreMenuPosition } from "../../../features/chat/page/more-pages-menu";
import type { ProjectsDomain } from "../../../features/projects/projects";
import { t } from "../../../platform/i18n";
import TransitionMenu from "../../common/TransitionMenu.vue";

const props = defineProps<{ chatId: string; projects: ProjectsDomain; menuOpen: boolean }>();
const emit = defineEmits<{ action: [action: ChatAction] }>();
const trigger = useTemplateRef<HTMLButtonElement>("trigger");
const panel = useTemplateRef<HTMLElement>("panel");
const isOpen = ref(false);
const position = ref({ left: 0, top: 0 });
const project = computed(() => props.projects.projectOf(props.chatId));

/** To the right of the menu, to its left when there is no room. */
function place(): void {
  const menu = trigger.value?.closest('[role="menu"]')?.getBoundingClientRect();
  if (!trigger.value || !panel.value || !menu) return;
  const { offsetWidth: width, offsetHeight: height } = panel.value;
  const at = moreMenuPosition(
    trigger.value.getBoundingClientRect().top,
    menu.right,
    height,
    globalThis.innerHeight,
  );
  if (at.left + width > globalThis.innerWidth - 8) at.left = Math.max(8, menu.left - width - 6);
  position.value = at;
}

async function toggle(): Promise<void> {
  isOpen.value = !isOpen.value;
  if (!isOpen.value) return;
  await nextTick();
  place();
  focusFirst(panel.value);
}

/** Left arrow, Tab and Escape come back to the menu. */
function onKey(e: KeyboardEvent): void {
  if (panel.value && navigateMenu(e, panel.value)) return;
  if (!["ArrowLeft", "Tab", "Escape"].includes(e.key)) return;
  e.preventDefault();
  e.stopPropagation();
  isOpen.value = false;
  trigger.value?.focus();
}

watch(
  () => props.menuOpen,
  () => (isOpen.value = false),
);
// Window resized: the panel stays beside its menu.
watch(isOpen, (open, _, onCleanup) => {
  if (!open) return;
  globalThis.addEventListener("resize", place);
  onCleanup(() => globalThis.removeEventListener("resize", place));
});
</script>

<template>
  <button
    ref="trigger"
    type="button"
    role="menuitem"
    aria-haspopup="menu"
    :aria-expanded="isOpen ? 'true' : 'false'"
    :class="[MENU_ITEM, isOpen ? 'bg-slate-100' : '']"
    data-conv-action="move"
    @click.stop="toggle"
    @keydown.right.prevent="isOpen || toggle()"
  >
    <i class="ph ph-folder text-slate-500" aria-hidden="true"></i> {{ t("projects:move_to") }}
    <i class="ph ph-caret-right ml-auto text-[11px] text-slate-500" aria-hidden="true"></i>
  </button>
  <Teleport to="body">
    <TransitionMenu>
      <div
        v-if="isOpen"
        ref="panel"
        role="menu"
        :aria-label="t('projects:move_to')"
        class="menu-ancre-gauche fixed z-[8001] w-56 max-h-72 overflow-y-auto bg-white border border-slate-200 shadow-xl rounded-xl p-1 flex flex-col gap-0.5"
        :style="{ left: position.left + 'px', top: position.top + 'px' }"
        data-conv-move-panel
        @click.stop
        @keydown="onKey"
      >
        <button
          v-for="x in projects.projects.filter((x) => x.id !== project)"
          :key="x.id"
          type="button"
          role="menuitem"
          :class="MENU_ITEM"
          :data-conv-move="x.id"
          @click="emit('action', `move:${x.id}`)"
        >
          <i class="ph ph-folder text-slate-500" aria-hidden="true"></i>
          <span class="truncate">{{ x.name }}</span>
        </button>
        <button
          v-if="project !== null"
          type="button"
          role="menuitem"
          :class="MENU_ITEM"
          data-conv-move="none"
          @click="emit('action', 'move:none')"
        >
          <i class="ph ph-folder-minus text-slate-500" aria-hidden="true"></i> {{ t("projects:move_out") }}
        </button>
        <button
          type="button"
          role="menuitem"
          :class="MENU_ITEM"
          data-conv-move="new"
          @click="emit('action', 'move:new')"
        >
          <i class="ph ph-folder-plus text-slate-500" aria-hidden="true"></i> {{ t("projects:new_menu") }}
        </button>
      </div>
    </TransitionMenu>
  </Teleport>
</template>
