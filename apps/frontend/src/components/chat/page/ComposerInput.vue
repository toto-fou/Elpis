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
// Words of the input when it is not the next message: other answer of the questionnaire, instruction given instead of an approval.
const label = computed(() => {
  if (questionnaireOpen.value) return t("chat:page.composer_input.other_answer_label");
  return comp.takesInstruction ? t("chat:approval.instruction.placeholder") : undefined;
});
const placeholder = computed(() => {
  if (questionnaireOpen.value) return t("chat:page.composer_input.other_answer_placeholder");
  if (comp.takesInstruction) return t("chat:approval.instruction.placeholder");
  return p.isStreaming ? t("chat:page.composer_input.streaming_placeholder") : p.composerPlaceholder;
});
// Open list below the input (combobox) and active option, for the screen reader.
const openList = computed(() => {
  if (comp.slashView) return comp.slashView.rows.length ? "slash-list" : null;
  return p.showMentionDropdown && !p.isMentionLoading && p.mentionFiles.length ? "mention-list" : null;
});
const optionActive = computed(() => {
  if (openList.value === "slash-list") return `slash-opt-${comp.slashView?.index}`;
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
  <!-- Input ACTIVE during the stream (next message, or an instruction to an approval card); SEND stays blocked: the button becomes Stop and Enter inserts a line break (see handleInputKeydown). -->
  <InputArea
    v-model:text="p.inputMessage"
    :new-chat="p.messages.length === 0"
    :list-id="openList"
    :option-active="optionActive"
    :label="label"
    :described-by="questionnaireOpen ? 'elpis-ask-question' : undefined"
    :placeholder="placeholder"
    @element="p.inputRef = $event"
    @key="p.handleInputKeydown"
    @input="p.handleInputInput"
    @paste="onPaste"
  />
</template>
