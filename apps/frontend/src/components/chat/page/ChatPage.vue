<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ChatPage.vue — chat column: file drop, header, thread, composer (activity, input, mentions, "/" and "+" menus, mic, plan mode, tasks, model, send) and mascot perch. -->
<script setup lang="ts">
import { computed, useTemplateRef, watch } from "vue";

import {
  COMPOSER_DOMAIN_KEY,
  CHAT_DOMAIN_KEY,
  PAGE_DOMAIN_KEY,
  useDomain,
} from "../../../features/chat/page/domains";
import { slideOnFirstSend } from "../../../features/chat/composer/first-send";
import { useJobFailures } from "../../../features/chat/page/job-failures";
import { followSlidePanels } from "../../../features/common/glide";
import { t } from "../../../platform/i18n";
import PerchedMascot from "../../mascot/PerchedMascot.vue";
import MentionMenu from "../composer/MentionMenu.vue";
import AttachmentChips from "../composer/AttachmentChips.vue";
import ContextAlert from "./ContextAlert.vue";
import ComposerBar from "./ComposerBar.vue";
import ScrollDownButton from "./ScrollDownButton.vue";
import ActivityDock from "./ActivityDock.vue";
import ChatHeader from "./ChatHeader.vue";
import ComposerPins from "./ComposerPins.vue";
import ChatThread from "./ChatThread.vue";
import CompactionInfo from "./CompactionInfo.vue";
import SlashMenu from "./SlashMenu.vue";
import ApprovalCard from "./ApprovalCard.vue";
import QuestionnaireFooter from "./QuestionnaireFooter.vue";
import QuestionnaireChip from "./QuestionnaireChip.vue";
import AssistantQuestionnaire from "./AssistantQuestionnaire.vue";
import ComposerInput from "./ComposerInput.vue";
import DropOverlay from "./DropOverlay.vue";

const p = useDomain(PAGE_DOMAIN_KEY);
const comp = useDomain(COMPOSER_DOMAIN_KEY);
const questionnaireOpen = computed(() => !!comp.askUserPanel?.open);
// Announcement read on open, on navigation and on reopen: the region stays in the page, outside the questionnaire.
const announceQuestionnaire = computed(() => {
  const q = comp.askUserPanel;
  const current = q?.open ? q.items[q.idx] : null;
  return q && current
    ? t("chat:page.questionnaire.announce", { n: q.idx + 1, total: q.items.length, question: current.q })
    : "";
});
// Nothing above the composer: a background task failure is reported by a toast.
useJobFailures(p, useDomain(CHAT_DOMAIN_KEY));
// Panel open or closed: the input bar slides with it, its width too.
followSlidePanels({ block: () => p.composeColRef, anchor: () => "center", resized: true });
// First send (not opening a chat): read before the render that places the message.
const page = useTemplateRef<HTMLElement>("page");
// The light some skins paint behind the thread stays centred on it.
followSlidePanels({ block: () => page.value, anchor: () => "center", pseudo: "::before" });
const strip = useTemplateRef<HTMLDivElement>("strip");
for (const pseudo of ["::before", "::after"] as const)
  followSlidePanels({ block: () => strip.value, anchor: () => "center", pseudo });
watch(
  () => p.messages.length === 0,
  (empty, before) => {
    if (before && !empty && p.isStreaming) slideOnFirstSend(strip.value, page.value);
  },
  { flush: "pre" },
);
// The drop only reads the target's files.
function onFiles(e: Event): void {
  p.handleFileUpload({ target: e.target as HTMLInputElement });
}
</script>

<template>
  <main
    ref="page"
    class="flex flex-col h-full relative w-full min-w-0 flex-1"
    @dragenter="p.handleChatDragEnter"
    @dragover="p.handleChatDragOver"
    @dragleave="p.handleChatDragLeave"
    @drop="p.handleChatDrop"
  >
    <DropOverlay />

    <ChatHeader />

    <!-- Scroll column, header, composer: components of apps/frontend/src/components/chat/page/ (injected domains). -->
    <ChatThread
      @container="p.chatContainer = $event"
      @welcome="p.homeHost = $event"
      @zoom-image="p.imgZoom = $event"
      @edition="p.editMessageText = $event"
    />

    <ScrollDownButton />

    <div
      ref="strip"
      class="absolute left-0 right-0 px-4 md:px-6 pointer-events-none flex justify-center z-30"
      :class="p.messages.length === 0 ? 'top-[44dvh]' : 'bottom-6'"
    >
      <!-- ``relative``: anchors the "/" and @mention panels
                           (absolute left-0 right-0) on THE COMPOSER COLUMN —
                           without it they anchored on the full-width band and
                           did not follow the width of the prompt bar. -->
      <!-- ref composeColRef: observed height (ResizeObserver,
                           features/chat/core) to set the end-of-chat spacer and the
                           "scroll down" button above the widget stack. -->
      <div
        :ref="(el) => (p.composeColRef = el as HTMLElement | null)"
        class="elpis-compose-col relative w-full pointer-events-auto transition-all duration-300"
        :style="{
          maxWidth: !p.showEditor || !p.settings.enable_editor ? p.settings.chat_width + '%' : '48rem',
        }"
      >
        <CompactionInfo />

        <MentionMenu
          :open="p.showMentionDropdown"
          :query="p.mentionQuery"
          :files="p.mentionFiles"
          :index="p.mentionIndex"
          :recents="p.mentionRecentCount"
          :loading="p.isMentionLoading"
          :has-more="p.mentionHasMore"
          @choose="p.selectMention"
          @hover="p.mentionIndex = $event"
          @scroll="p.onMentionScroll"
        />

        <SlashMenu />

        <ContextAlert />

        <QuestionnaireChip />

        <div class="sr-only" role="status" aria-live="polite">{{ announceQuestionnaire }}</div>

        <div
          class="elpis-compose-card relative bg-white/90 backdrop-blur-xl rounded-2xl shadow-xl border border-slate-200 focus-within:border-slate-300 transition-colors flex flex-col"
          :class="{ 'elpis-ask-ouvert': questionnaireOpen }"
          @keydown="(ev) => comp.askUserKeydown(ev) || comp.approvalKeydown(ev)"
        >
          <!-- Mascot perch (src/components/mascot): it comes to sleep on the bar after three minutes without a gesture. -->
          <PerchedMascot
            :active="p.isPerched"
            :character="p.mascotId"
            :x="p.perchX"
            :duration="p.perchDuration"
            :anim="p.perchAnim"
            :asleep="p.perchAsleep"
          />
          <ActivityDock />
          <ApprovalCard />
          <AssistantQuestionnaire />
          <ComposerPins />
          <AttachmentChips
            :files="p.attachedFiles"
            @open="p.openAttachedFile"
            @remove="p.removeAttachedFile"
          />

          <div class="flex flex-col w-full p-1.5 gap-1">
            <!-- Input AT THE TOP, full width (Claude/ChatGPT style): the text starts above the toolbar, not after the +. -->
            <ComposerInput />
            <!-- "Attach a file" lives in the "+" menu: the hidden input is triggered by triggerFileUpload(). -->
            <input :ref="(el) => (p.fileInput = el)" type="file" class="hidden" multiple @change="onFiles" />
            <QuestionnaireFooter v-if="questionnaireOpen" />
            <ComposerBar v-else />
          </div>
        </div>
      </div>
    </div>
  </main>
</template>
