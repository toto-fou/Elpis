<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ComposerInput.vue — composer input bound to the current text: only it redraws on each keystroke, not the whole chat column. -->
<script setup lang="ts">
import { computed } from "vue";

import { pastedFiles } from "../../../features/chat/composer/drop";
import { COMPOSER_DOMAIN_KEY, PAGE_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";
import InputArea from "../composer/InputArea.vue";

const p = useDomain(PAGE_DOMAIN_KEY);
const comp = useDomain(COMPOSER_DOMAIN_KEY);
const questionnaireOpen = computed(() => !!comp.askUserPanel?.open);
// Open list below the input (combobox) and active option, for the screen reader.
const openList = computed(() => {
  if (comp.showSlash) return "slash-list";
  return p.showMentionDropdown && !p.isMentionLoading && p.mentionFiles.length ? "mention-list" : null;
});
const optionActive = computed(() => {
  if (openList.value === "slash-list") return `slash-opt-${comp.slashIdx}`;
  return openList.value === "mention-list" ? `mention-opt-${p.mentionIndex}` : null;
});
// Ctrl+V of a screenshot: same addition as the file picker (caps, limit of ten).
function onPaste(e: ClipboardEvent): void {
  const files = pastedFiles(e.clipboardData);
  if (!files.length) return;
  e.preventDefault();
  p.handleFileUpload({ target: { files } });
}
</script>

<template>
  <!-- Input ACTIVE during the stream (preparing the next message); SEND stays blocked: the button becomes Stop and Enter inserts a line break (see handleInputKeydown). -->
  <InputArea
    v-model:text="p.inputMessage"
    :new-chat="p.messages.length === 0"
    :list-id="openList"
    :option-active="optionActive"
    :label="questionnaireOpen ? t('chat:page.composer_input.other_answer_label') : undefined"
    :described-by="questionnaireOpen ? 'elpis-ask-question' : undefined"
    :placeholder="
      questionnaireOpen
        ? t('chat:page.composer_input.other_answer_placeholder')
        : p.isStreaming
          ? t('chat:page.composer_input.streaming_placeholder')
          : p.imageMode
            ? t('chat:page.composer_input.image_placeholder')
            : p.composerPlaceholder
    "
    @element="p.inputRef = $event"
    @key="p.handleInputKeydown"
    @input="p.handleInputInput"
    @paste="onPaste"
  />
</template>
