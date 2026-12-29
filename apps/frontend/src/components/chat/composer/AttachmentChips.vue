<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/composer/AttachmentChips.vue — composer attachment chips (file mention, image, file), opened in the editor when they are files of the sandbox, and their removal. -->
<script setup lang="ts">
import type { Attachment } from "../../../features/chat/composer/composer";
import { formatBytes } from "../../../features/editor/sandbox-import";
import { t } from "../../../platform/i18n";
import FileChip from "../message/FileChip.vue";

const props = defineProps<{ files: readonly Attachment[] }>();
const emit = defineEmits<{ open: [index: number]; remove: [index: number] }>();
const opens = (file: Attachment): boolean => !!(file.path || file.isMention);

/** Lines of a text in the message; else the size of the file, or what is written of it. */
function extent(file: Attachment): string {
  if (file.progress !== undefined) return `${file.progress} %`;
  if (file.content === undefined) return formatBytes(file.size);
  return t("chat:composer.attachments.lines", { count: file.content.split("\n").length });
}
</script>

<template>
  <div v-if="props.files.length > 0" class="flex flex-wrap gap-2 px-3 pt-3 pb-1">
    <div
      v-for="(file, index) in props.files"
      :key="file._uid || file.name + ':' + index"
      class="relative group/file"
    >
      <component
        :is="opens(file) ? 'button' : 'div'"
        :type="opens(file) ? 'button' : undefined"
        class="shadow-sm border transition-colors"
        :class="[
          file.isImage ? 'rounded-md overflow-hidden' : 'file-chip',
          file.isMention
            ? 'w-20 h-24 bg-blue-50 border-blue-200 hover:border-blue-400 flex flex-col file-chip-mention'
            : file.isImage
              ? 'w-20 h-20 border-slate-200 hover:border-blue-300 bg-slate-100'
              : 'w-20 h-24 bg-white border-slate-200 hover:border-slate-300 flex flex-col',
        ]"
        @click="opens(file) && emit('open', index)"
      >
        <template v-if="file.isImage">
          <img :src="file.content" :alt="file.name" class="w-full h-full object-cover" />
          <div class="absolute bottom-0 left-0 right-0 bg-black/50 px-1.5 py-0.5">
            <span class="text-[9px] text-white font-medium truncate block">{{ file.name }}</span>
          </div>
        </template>
        <FileChip v-else :name="file.name" :extent="extent(file)" />
      </component>
      <button
        type="button"
        :title="t('common:actions.remove')"
        :aria-label="t('chat:composer.attachments.remove_named', { name: file.name })"
        class="absolute -top-1.5 -right-1.5 w-5 h-5 flex items-center justify-center rounded-full opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 transition-all z-20 bg-slate-700 text-white hover:bg-slate-900 shadow-md"
        @click="emit('remove', index)"
      >
        <i class="ph ph-x text-[10px]" aria-hidden="true"></i>
      </button>
    </div>
  </div>
</template>
