<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ApprovalCard.vue — call waiting for the user's approval, top of the composer card: what it asks for, the exact action, one button per answer; the chosen one shows, then the card folds. -->
<script setup lang="ts">
import type { ApprovalAnswer } from "@elpis/contracts";
import { computed, shallowRef, watch } from "vue";

import { answersOf, CHOSEN_MS } from "../../../features/chat/core/approval";
import { describeCard } from "../../../features/chat/core/approval-card";
import type { Approval } from "../../../features/chat/core/state";
import { COMPOSER_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";

const LABELS = {
  once: "chat:approval.answer.once",
  chat: "chat:approval.answer.chat",
  account: "chat:approval.answer.account",
  deny: "chat:approval.answer.deny",
} as const satisfies Record<ApprovalAnswer, TextKey>;
const COVERS = {
  once: "chat:approval.covers.once",
  chat: "chat:approval.covers.chat",
  account: "chat:approval.covers.account",
  deny: "chat:approval.covers.deny",
} as const satisfies Record<ApprovalAnswer, TextKey>;

const comp = useDomain(COMPOSER_DOMAIN_KEY);
// The last card stays drawn while it folds.
const shown = shallowRef<Approval | null>(null);
const open = computed(() => comp.pendingApproval !== null);
const view = computed(() => (shown.value ? describeCard(shown.value) : null));

// The next card of a batch takes the place of the last one once the chosen button has been seen.
let swap: ReturnType<typeof globalThis.setTimeout> | undefined;
watch(
  () => comp.pendingApproval,
  (a, previous) => {
    globalThis.clearTimeout(swap);
    if (a && previous?.answer && previous.callId !== a.callId)
      swap = globalThis.setTimeout(() => (shown.value = a), CHOSEN_MS);
    else if (a) shown.value = a;
  },
  { immediate: true },
);
</script>

<template>
  <div class="elpis-approval-fold" :class="{ 'is-closed': !open }" :inert="!open">
    <div>
      <div
        v-if="shown && view"
        class="elpis-approval"
        role="group"
        aria-labelledby="elpis-approval-title"
        aria-describedby="elpis-approval-details"
        data-approval
      >
        <div class="elpis-approval-head">
          <div id="elpis-approval-title" class="elpis-approval-title">{{ view.title }}</div>
          <span class="elpis-approval-rank">{{
            shown.steps > 1 ? t("chat:approval.step_of", { n: shown.step, total: shown.steps }) : ""
          }}</span>
          <div id="elpis-approval-details" class="elpis-approval-details">{{ view.details }}</div>
        </div>
        <pre
          class="elpis-approval-action"
          :class="{ 'is-shell': view.shell, 'is-marked': view.action.some((p) => p.tone) }"
          tabindex="0"
          role="region"
          :aria-label="t('chat:approval.content')"
        ><span v-for="(p, i) in view.action" :key="i" :class="p.tone && `is-${p.tone}`">{{ p.text }}</span></pre>
        <div class="elpis-approval-answers" :class="{ 'is-answered': shown.answer }">
          <button
            v-for="(a, i) in answersOf(shown)"
            :key="a"
            type="button"
            class="elpis-approval-answer"
            :class="{
              'is-main': i === 0 && !comp.hasInstruction,
              'is-chosen': shown.answer === a,
            }"
            :title="t(COVERS[a], { what: view.covers, key: i + 1 })"
            :data-answer="a"
            @click="shown.answer === null && comp.answerApproval(a)"
          >
            {{ t(LABELS[a]) }}
          </button>
        </div>
      </div>
    </div>
  </div>
  <div class="sr-only" role="status">{{ open && view ? `${view.title}. ${view.details}` : "" }}</div>
</template>
