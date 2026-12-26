<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/composer/InputArea.vue — composer input area (combobox of the "/" and "@" menus): text (v-model:text), element published to the parent (focus, cursor, height), keys, input and paste forwarded; at least two lines (60 px) on the new-chat page. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, useTemplateRef, watch } from "vue";

import { t } from "../../../platform/i18n";

const props = defineProps<{
  text: string;
  placeholder: string;
  newChat?: boolean;
  label?: string;
  listId?: string | null;
  optionActive?: string | null;
  describedBy?: string;
}>();
const emit = defineEmits<{
  "update:text": [text: string];
  element: [el: HTMLTextAreaElement | null];
  key: [e: KeyboardEvent];
  input: [];
  paste: [e: ClipboardEvent];
}>();

const zone = useTemplateRef<HTMLTextAreaElement>("zone");
const value = computed({
  get: () => props.text,
  // Together: between two listeners of one key, Vue draws the text without its menu.
  set: (v: string) => {
    emit("update:text", v);
    emit("input");
  },
});

// Leaving the new-chat page: the height set by the fit (two lines) is returned to the single line.
watch(
  () => props.newChat,
  (value) => {
    if (!value && zone.value) zone.value.style.height = "";
  },
);

onMounted(() => emit("element", zone.value));
onBeforeUnmount(() => emit("element", null));
</script>

<template>
  <textarea
    ref="zone"
    v-model="value"
    rows="1"
    role="combobox"
    :aria-label="props.label || t('chat:composer.input.message')"
    aria-autocomplete="list"
    aria-haspopup="listbox"
    aria-multiline="true"
    :aria-describedby="props.describedBy || undefined"
    :aria-expanded="props.listId ? 'true' : 'false'"
    :aria-controls="props.listId || undefined"
    :aria-activedescendant="props.listId && props.optionActive ? props.optionActive : undefined"
    :placeholder="props.placeholder"
    class="w-full bg-transparent px-3 py-2 outline-none resize-none max-h-40 text-slate-800 placeholder:text-slate-500 disabled:opacity-50 text-sm font-medium"
    :style="{ minHeight: props.newChat ? '60px' : '40px' }"
    @keydown="emit('key', $event)"
    @compositionupdate="emit('input')"
    @paste="emit('paste', $event)"
  ></textarea>
</template>
