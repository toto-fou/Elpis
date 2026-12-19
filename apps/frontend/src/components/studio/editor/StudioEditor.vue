<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/studio/editor/StudioEditor.vue — editing space of a Studio image: header (back, undo, redo, compare, save a version), tools on the left, canvas in the centre, the tool's settings on the right. -->
<script setup lang="ts">
import type { StoredImage } from "@elpis/contracts";
import { nextTick, onBeforeUnmount, onMounted, reactive, ref } from "vue";

import { provideImageEditor, useImageEditorHost } from "../../../features/studio/editor/domain";
import { createImageEditor } from "../../../features/studio/editor/editor";
import type { EditorTool, ReadyImageStatus } from "../../../features/studio/editor/editor";
import { t } from "../../../platform/i18n";
import AiOptions from "./AiOptions.vue";
import EditorScene from "./EditorScene.vue";
import RetouchOptions from "./RetouchOptions.vue";
import ToolRail from "./ToolRail.vue";

const props = defineProps<{ image: StoredImage; status: ReadyImageStatus; initialTool?: EditorTool }>();
const emit = defineEmits<{ close: []; saved: [image: StoredImage] }>();

const host = useImageEditorHost();
const editor = reactive(
  createImageEditor(host, {
    image: props.image,
    get status() {
      return props.status;
    },
    initialTool: props.initialTool,
    onClose: () => emit("close"),
    onSaved: (image) => emit("saved", image),
  }),
);
provideImageEditor(editor);

const root = ref<HTMLElement | null>(null);
let releaseEscape: (() => void) | null = null;
onMounted(() => {
  releaseEscape = host.onEscape(() => editor.escape());
  globalThis.document.addEventListener("keydown", onKeydown);
  // The gallery that opened the editor is gone: the focus starts on the open tool.
  void nextTick(() =>
    root.value?.querySelector<HTMLElement>("[data-editor-tool][aria-pressed='true']")?.focus(),
  );
});
onBeforeUnmount(() => {
  releaseEscape?.();
  globalThis.document.removeEventListener("keydown", onKeydown);
  void editor.dispose();
});

/** Ctrl+Z undoes, Ctrl+Shift+Z or Ctrl+Y redoes, except while typing or in a window above; a button disabled by its own press leaves the focus on the body. */
function onKeydown(e: KeyboardEvent): void {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const target = e.target;
  const here =
    target === globalThis.document.body || (target instanceof Node && !!root.value?.contains(target));
  if (!here) return;
  if (
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && target.type !== "range")
  )
    return;
  const key = e.key.toLowerCase();
  if (key === "z" && !e.shiftKey) editor.undoStep();
  else if ((key === "z" && e.shiftKey) || key === "y") editor.redoStep();
  else return;
  e.preventDefault();
}

const ICON =
  "w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 inline-flex items-center justify-center transition-colors disabled:opacity-40 disabled:pointer-events-none focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
const SECONDARY =
  "inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-slate-100 text-[13px] font-medium text-slate-800 hover:bg-slate-200 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
const PRIMARY =
  "inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-blue-600 text-[13px] font-medium text-white hover:bg-blue-700 transition-colors disabled:opacity-45 disabled:pointer-events-none focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
</script>

<template>
  <section
    ref="root"
    class="flex-1 flex flex-col h-full min-h-0 bg-white focus:outline-none"
    tabindex="-1"
    role="region"
    :aria-label="t('studio:editor.region')"
    data-studio-editor
  >
    <header class="h-14 shrink-0 flex items-center gap-3 px-4 border-b border-slate-200">
      <button
        type="button"
        :class="ICON"
        :title="t('studio:editor.back')"
        :aria-label="t('studio:editor.back')"
        data-editor-back
        @click="editor.requestLeave()"
      >
        <i class="ph ph-arrow-left text-lg" aria-hidden="true"></i>
      </button>
      <h2 class="text-[15px] font-semibold text-slate-900 whitespace-nowrap">
        {{ t("studio:editor.title") }}
      </h2>
      <span class="min-w-0 max-w-[34ch] truncate text-[12.5px] text-slate-500" :title="editor.image.prompt">{{
        editor.image.prompt
      }}</span>
      <div class="ml-auto flex items-center gap-2">
        <p
          v-if="editor.notice"
          :role="editor.notice.kind === 'error' ? 'alert' : 'status'"
          class="text-[12.5px] whitespace-nowrap"
          :class="editor.notice.kind === 'error' ? 'text-red-700' : 'text-slate-500'"
          data-editor-notice
        >
          {{ editor.notice.text }}
        </p>
        <button
          type="button"
          :class="ICON"
          :title="t('studio:editor.undo_hint')"
          :aria-label="t('studio:editor.undo')"
          :disabled="!editor.localChanges || !editor.canEdit"
          data-editor-undo
          @click="editor.undoStep()"
        >
          <i class="ph ph-arrow-u-up-left text-[17px]" aria-hidden="true"></i>
        </button>
        <button
          type="button"
          :class="ICON"
          :title="t('studio:editor.redo_hint')"
          :aria-label="t('studio:editor.redo')"
          :disabled="!editor.history.undone.length || !editor.canEdit"
          data-editor-redo
          @click="editor.redoStep()"
        >
          <i class="ph ph-arrow-u-up-right text-[17px]" aria-hidden="true"></i>
        </button>
        <button
          type="button"
          :class="[
            SECONDARY,
            editor.compare ? 'ring-1 ring-inset ring-blue-300 bg-blue-50 text-blue-700' : '',
          ]"
          :title="t('studio:editor.compare_hint')"
          :aria-pressed="editor.compare ? 'true' : 'false'"
          :disabled="editor.load.state !== 'ready'"
          data-editor-compare
          @click="editor.compare = !editor.compare"
        >
          <i class="ph ph-columns" aria-hidden="true"></i>{{ t("studio:editor.compare") }}
        </button>
        <button
          type="button"
          :class="PRIMARY"
          :title="t('studio:editor.save_hint')"
          :disabled="!editor.localChanges || !editor.canEdit"
          :aria-busy="editor.saving ? 'true' : 'false'"
          data-editor-save
          @click="editor.save()"
        >
          <i
            class="ph"
            :class="
              editor.saving ? 'ph-circle-notch animate-spin motion-reduce:animate-none' : 'ph-floppy-disk'
            "
            aria-hidden="true"
          ></i
          >{{ t("studio:editor.save") }}
        </button>
      </div>
    </header>
    <div class="flex-1 min-h-0 flex">
      <ToolRail />
      <EditorScene class="flex-1 min-w-0" />
      <aside
        class="w-[300px] shrink-0 border-l border-slate-200 flex flex-col min-h-0"
        :aria-label="t('studio:editor.options')"
      >
        <Transition name="fade" mode="out-in">
          <AiOptions v-if="editor.tool === 'instruction' || editor.tool === 'zone'" :key="editor.tool" />
          <RetouchOptions v-else :key="editor.tool" />
        </Transition>
      </aside>
    </div>
  </section>
</template>
