<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/studio/editor/ToolRail.vue — the editor's tools, grouped Retouch then AI; an AI tool is listed only when the engine announces it. -->
<script setup lang="ts">
import { computed } from "vue";

import { useImageEditor } from "../../../features/studio/editor/domain";
import type { EditorTool } from "../../../features/studio/editor/editor";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";

const editor = useImageEditor();

const TOOLS: Readonly<Record<EditorTool, { readonly icon: string; readonly label: TextKey }>> = {
  crop: { icon: "ph-crop", label: "studio:editor.tool.crop" },
  rotate: { icon: "ph-arrow-clockwise", label: "studio:editor.tool.rotate" },
  adjust: { icon: "ph-sun", label: "studio:editor.tool.adjust" },
  resize: { icon: "ph-resize", label: "studio:editor.tool.resize" },
  instruction: { icon: "ph-magic-wand", label: "studio:editor.tool.instruction" },
  zone: { icon: "ph-paint-brush", label: "studio:editor.tool.zone" },
};

const groups = computed(() =>
  [
    {
      label: t("studio:editor.group.retouch"),
      tools: editor.tools.filter((x) => x !== "instruction" && x !== "zone"),
    },
    {
      label: t("studio:editor.group.ai"),
      tools: editor.tools.filter((x) => x === "instruction" || x === "zone"),
    },
  ].filter((g) => g.tools.length > 0),
);
</script>

<template>
  <nav
    class="w-[76px] shrink-0 border-r border-slate-200 px-1.5 py-2.5 flex flex-col gap-0.5 overflow-y-auto"
    :aria-label="t('studio:editor.tools')"
  >
    <template v-for="(g, i) in groups" :key="g.label">
      <p
        class="text-center text-[10px] font-semibold uppercase tracking-wide text-slate-400"
        :class="i === 0 ? 'mb-0.5' : 'mt-2 mb-0.5'"
      >
        {{ g.label }}
      </p>
      <button
        v-for="tool in g.tools"
        :key="tool"
        type="button"
        class="flex flex-col items-center gap-0.5 px-0.5 py-1.5 rounded-lg text-[11.5px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        :class="
          editor.tool === tool
            ? 'bg-blue-50 text-blue-700'
            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-800'
        "
        :aria-pressed="editor.tool === tool ? 'true' : 'false'"
        :data-editor-tool="tool"
        @click="editor.selectTool(tool)"
      >
        <i class="ph text-xl" :class="TOOLS[tool].icon" aria-hidden="true"></i>{{ t(TOOLS[tool].label) }}
      </button>
    </template>
  </nav>
</template>
