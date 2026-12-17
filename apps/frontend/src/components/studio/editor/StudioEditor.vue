<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/studio/editor/StudioEditor.vue — editing space of an image: back to the gallery. -->
<script setup lang="ts">
import type { StoredImage } from "@elpis/contracts";

import type { EditorTool, ReadyImageStatus } from "../../../features/studio/studio";
import { t } from "../../../platform/i18n";

defineProps<{ image: StoredImage; status: ReadyImageStatus; initialTool?: EditorTool }>();
const emit = defineEmits<{ close: []; saved: [image: StoredImage] }>();
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col" data-studio-editor>
    <header class="h-14 shrink-0 flex items-center gap-3 px-4 border-b border-slate-200">
      <button
        type="button"
        :title="t('common:actions.close')"
        :aria-label="t('common:actions.close')"
        class="w-9 h-9 rounded-lg text-slate-500 hover:bg-slate-50 hover:text-slate-700 flex items-center justify-center transition-colors shrink-0"
        data-studio-editor-close
        @click="emit('close')"
      >
        <i class="ph ph-arrow-left text-lg" aria-hidden="true"></i>
      </button>
    </header>
  </div>
</template>
