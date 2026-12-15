<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/InterruptionLine.vue — "Interrupted: cause" line under the partial text of a failed reply: fitting action, technical detail copyable by keyboard. -->
<script setup lang="ts">
import { computed, inject } from "vue";

import { interruption } from "../../../features/chat/message/interruption";
import type { MessageEntry } from "../../../features/chat/message/types";
import { COMPOSER_DOMAIN_KEY, THREAD_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";

const props = defineProps<{ entry: MessageEntry }>();
const thread = useDomain(THREAD_DOMAIN_KEY);
const composer = inject(COMPOSER_DOMAIN_KEY, null);

const i = computed(() => interruption(props.entry.msg));
const resumable = computed(() => !!(props.entry.msg.tool_history?.length || props.entry.msg.content?.trim()));
const action = computed(() => {
  if (thread.isStreaming) return null;
  if (i.value.action === "reprendre")
    return resumable.value ? t("chat:message.body.resume") : t("common:actions.retry");
  if (i.value.action === "nouveau" && composer) return t("chat:page.sidebar.new_chat");
  return null;
});

function act(): void {
  if (i.value.action === "nouveau") void composer?.startNewChat();
  else void thread.resumeAfterError(props.entry.idx);
}

async function copy(): Promise<void> {
  try {
    await globalThis.navigator.clipboard.writeText(i.value.detail);
    thread.showToast(t("chat:message.interruption.detail_copied"));
  } catch {
    thread.showToast(t("chat:message.interruption.copy_failed"), "error");
  }
}
</script>

<template>
  <div
    role="status"
    class="mt-2 pt-2 border-t border-slate-200 flex items-center gap-2 flex-wrap text-[13px]"
    :title="i.detail"
    data-interruption
  >
    <i class="ph ph-warning text-amber-600 shrink-0" aria-hidden="true"></i>
    <span class="text-slate-800 min-w-0">{{ t("chat:message.interruption.line", { cause: i.cause }) }}</span>
    <button
      v-if="action"
      type="button"
      class="min-h-6 px-2.5 py-0.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      data-interruption-action
      @click="act"
    >
      {{ action }}
    </button>
    <button
      v-if="i.detail"
      type="button"
      class="min-h-6 px-2 py-0.5 rounded-lg text-xs text-slate-500 hover:text-slate-700 hover:bg-slate-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      data-copier-detail
      @click="copy"
    >
      {{ t("chat:message.interruption.copy_detail") }}
    </button>
  </div>
</template>
