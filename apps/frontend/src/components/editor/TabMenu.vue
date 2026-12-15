<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/TabMenu.vue — context menu of an editor tab (right click, Shift+F10): each entry emits its action, the parent closes the menu as before. -->
<script setup lang="ts">
import { t } from "../../platform/i18n";
import TransitionMenu from "../common/TransitionMenu.vue";

const props = defineProps<{
  open: boolean;
  x: number;
  y: number;
  path: string;
  tabCount: number;
  pinned: boolean;
  viewer: boolean;
  dirtyCount: number;
}>();
const emit = defineEmits<{
  dismiss: [];
  close: [path: string];
  "close-others": [path: string];
  "close-right": [path: string];
  "close-all": [];
  split: [path: string];
  copy: [path: string];
  reveal: [path: string];
  pin: [path: string];
  attach: [path: string];
  "save-all": [];
}>();

function close(): void {
  emit("close", props.path);
  emit("dismiss");
}
const KEYS = { reveal: "Alt+L", saveAll: "Ctrl+Alt+S" } as const;
</script>

<template>
  <div
    v-if="props.open"
    class="fixed inset-0 z-[999]"
    @click="emit('dismiss')"
    @contextmenu.prevent="emit('dismiss')"
  ></div>
  <TransitionMenu>
    <div
      v-if="props.open"
      class="menu-ancre-gauche fixed z-[999] min-w-[200px] bg-white border border-slate-200 rounded-md shadow-lg py-1 text-[12px]"
      :style="{ left: props.x + 'px', top: props.y + 'px' }"
      @click.stop
      @contextmenu.prevent="emit('dismiss')"
    >
      <button
        class="w-full text-left px-3 py-1.5 hover:bg-slate-100 text-slate-700 flex items-center gap-2"
        @click="close"
      >
        <i class="ph ph-x text-slate-400"></i>{{ t("common:actions.close") }}
      </button>
      <button
        :disabled="props.tabCount <= 1"
        class="w-full text-left px-3 py-1.5 hover:bg-slate-100 text-slate-700 disabled:text-slate-300 disabled:hover:bg-transparent flex items-center gap-2"
        @click="emit('close-others', props.path)"
      >
        <i class="ph ph-x-circle text-slate-400"></i>{{ t("editor:tab_menu.close_others") }}
      </button>
      <button
        class="w-full text-left px-3 py-1.5 hover:bg-slate-100 text-slate-700 flex items-center gap-2"
        @click="emit('close-right', props.path)"
      >
        <i class="ph ph-arrow-right text-slate-400"></i>{{ t("editor:tab_menu.close_right") }}
      </button>
      <button
        class="w-full text-left px-3 py-1.5 hover:bg-slate-100 text-slate-700 flex items-center gap-2"
        @click="emit('close-all')"
      >
        <i class="ph ph-x-square text-slate-400"></i>{{ t("editor:tab_menu.close_all") }}
      </button>
      <div v-if="!props.viewer" class="h-px bg-slate-200 my-1"></div>
      <button
        v-if="!props.viewer"
        class="w-full text-left px-3 py-1.5 hover:bg-slate-100 text-slate-700 flex items-center gap-2"
        @click="emit('split', props.path)"
      >
        <i class="ph ph-columns text-slate-400"></i>{{ t("editor:tab_menu.open_split") }}
      </button>
      <button
        class="w-full text-left px-3 py-1.5 hover:bg-slate-100 text-slate-700 flex items-center gap-2"
        @click="emit('copy', props.path)"
      >
        <i class="ph ph-copy text-slate-400"></i>{{ t("editor:tab_menu.copy_path") }}
      </button>
      <button
        class="w-full text-left px-3 py-1.5 hover:bg-slate-100 text-slate-700 flex items-center gap-2"
        @click="emit('reveal', props.path)"
      >
        <i class="ph ph-crosshair text-slate-400"></i>{{ t("editor:tab_menu.reveal")
        }}<kbd class="ml-auto text-[10px] text-slate-400 font-mono">{{ KEYS.reveal }}</kbd>
      </button>
      <button
        class="w-full text-left px-3 py-1.5 hover:bg-slate-100 text-slate-700 flex items-center gap-2"
        @click="emit('pin', props.path)"
      >
        <i class="ph ph-push-pin text-slate-400"></i
        >{{ props.pinned ? t("editor:tab_menu.unpin") : t("editor:tab_menu.pin") }}
      </button>
      <button
        v-if="!props.viewer"
        class="w-full text-left px-3 py-1.5 hover:bg-slate-100 text-slate-700 flex items-center gap-2"
        @click="emit('attach', props.path)"
      >
        <i class="ph ph-paperclip text-slate-400"></i>{{ t("editor:tab_menu.attach") }}
      </button>
      <div class="h-px bg-slate-200 my-1"></div>
      <button
        :disabled="!props.dirtyCount"
        class="w-full text-left px-3 py-1.5 hover:bg-slate-100 text-slate-700 disabled:text-slate-300 disabled:hover:bg-transparent flex items-center gap-2"
        @click="emit('save-all')"
      >
        <i class="ph ph-floppy-disk-back text-slate-400"></i>{{ t("editor:shortcuts.editing.save_all")
        }}<kbd class="ml-auto text-[10px] text-slate-400 font-mono">{{ KEYS.saveAll }}</kbd>
      </button>
    </div>
  </TransitionMenu>
</template>
