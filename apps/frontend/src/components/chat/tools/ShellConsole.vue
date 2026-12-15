<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/tools/ShellConsole.vue — live terminal of a segment: execute_shell commands and ANSI output, follows the bottom. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onBeforeUpdate, onMounted, onUpdated, useTemplateRef } from "vue";

import { shellConsoleHtml, shellConsoleText } from "../../../features/chat/tools/format";
import type { SegmentGroup, ShellConsoleMeta } from "../../../features/chat/tools/types";
import { t } from "../../../platform/i18n";
import { copyText, errorMessage } from "../../../utils/dom";

const props = defineProps<{ grp: SegmentGroup; meta: ShellConsoleMeta; consoleKey: string }>();
const emit = defineEmits<{ close: []; notify: [message: string, type?: string] }>();

const body = useTemplateRef<HTMLPreElement>("body");
const html = computed(() => shellConsoleHtml(props.grp));
let follow = true;
let observer: ResizeObserver | null = null;

function atBottom(): void {
  const el = body.value;
  if (el) el.scrollTop = el.scrollHeight;
}

onMounted(() => {
  atBottom();
  const el = body.value;
  if (el && typeof ResizeObserver !== "undefined") {
    let visible = el.clientHeight > 0;
    observer = new ResizeObserver(() => {
      const now = el.clientHeight > 0;
      if (now && !visible) atBottom();
      visible = now;
    });
    observer.observe(el);
  }
});
onBeforeUpdate(() => {
  const el = body.value;
  follow = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 48;
});
onUpdated(() => {
  if (follow) atBottom();
});
onBeforeUnmount(() => observer?.disconnect());

async function copier(): Promise<void> {
  const raw = shellConsoleText(props.grp);
  if (!raw) {
    emit("notify", t("chat:tools.console.nothing_to_copy"));
    return;
  }
  try {
    await copyText(raw);
    emit("notify", t("chat:tools.console.copied"));
  } catch (e) {
    emit("notify", t("chat:tools.console.copy_failed", { message: errorMessage(e) }), "error");
  }
}
</script>

<!-- eslint-disable vue/no-v-html -- console HTML: command escaped, output passed through ansiToHtml (escape, then colour spans). -->
<template>
  <div class="shell-live mt-2">
    <div class="shell-live-header">
      <span class="shell-live-dot" :class="props.meta.dot"></span>
      <i class="ph ph-terminal-window" style="font-size: 12px"></i>
      <span class="shell-live-cmd truncate">{{ props.meta.title }}</span>
      <span class="ml-auto shrink-0 tabular-nums shell-live-status">{{ props.meta.chip }}</span>
      <button
        type="button"
        class="shell-live-copy"
        :title="t('chat:tools.console.copy_output')"
        :aria-label="t('chat:tools.console.copy_terminal_output')"
        @click="copier"
      >
        <i class="ph ph-copy" style="font-size: 11px"></i>
      </button>
      <button
        type="button"
        class="shell-live-copy"
        :title="t('common:actions.close')"
        :aria-label="t('chat:tools.console.close_terminal')"
        @click="emit('close')"
      >
        <i class="ph ph-x" style="font-size: 10px"></i>
      </button>
    </div>
    <pre
      ref="body"
      class="shell-live-body custom-scrollbar"
      :data-shell-live="props.consoleKey"
      v-html="html"
    ></pre>
    <div v-if="props.meta.truncated" class="shell-live-note">
      {{ t("chat:tools.console.truncated") }}
    </div>
  </div>
</template>
