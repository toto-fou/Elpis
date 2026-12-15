<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/CompactionMarker.vue — the line that marks a compaction in the thread: running (elapsed time), done (figures, a toggle for the summary or the detail) or not applied (reason, retry). -->
<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";

import { fmtDuration } from "../../../features/chat/tools/format.ts";
import { t } from "../../../platform/i18n.ts";

const props = defineProps<{
  state: "running" | "done" | "skipped";
  automatic?: boolean;
  figures?: readonly string[];
  since?: number | null;
  toggle?: string | null;
  open?: boolean;
  retry?: boolean;
}>();
const emit = defineEmits<{ toggle: []; retry: [] }>();

// Elapsed-time clock: one tick a second, only while a compaction with a known start runs.
const now = ref(Date.now());
let timer: ReturnType<typeof globalThis.setInterval> | null = null;
watch(
  () => props.state === "running" && !!props.since,
  (ticking) => {
    if (timer) globalThis.clearInterval(timer);
    timer = null;
    if (!ticking) return;
    now.value = Date.now();
    timer = globalThis.setInterval(() => (now.value = Date.now()), 1000);
  },
  { immediate: true },
);
onUnmounted(() => {
  if (timer) globalThis.clearInterval(timer);
});

const name = computed(() => {
  if (props.state === "done") return t("chat:compaction.done");
  if (props.state === "skipped") return t("chat:compaction.skipped");
  return t(props.automatic ? "chat:compaction.running_auto" : "chat:compaction.running");
});
const shown = computed(() => {
  const elapsed =
    props.state === "running" && props.since
      ? fmtDuration(Math.floor((now.value - props.since) / 1000) * 1000)
      : "";
  return [...(props.figures ?? []), elapsed].filter(Boolean);
});
</script>

<template>
  <div
    class="elpis-compaction"
    :class="'is-' + state"
    :role="state === 'done' ? undefined : 'status'"
    :title="state === 'done' ? t('chat:message.row.compacted_title') : undefined"
    data-compaction-marker
  >
    <span class="elpis-compaction__label">
      <i
        class="ph"
        :class="state === 'skipped' ? 'ph-warning' : 'ph-arrows-in-simple'"
        aria-hidden="true"
      ></i>
      <span class="elpis-compaction__name">{{ name }}</span>
      <template v-for="(f, i) in shown" :key="i">
        <span class="elpis-compaction__sep" aria-hidden="true">·</span>
        <span class="tabular-nums">{{ f }}</span>
      </template>
      <button
        v-if="toggle"
        type="button"
        class="elpis-compaction__action"
        :aria-expanded="open ? 'true' : 'false'"
        @click="emit('toggle')"
      >
        {{ toggle }}
      </button>
      <button v-if="retry" type="button" class="elpis-compaction__action" @click="emit('retry')">
        {{ t("chat:compaction.retry") }}
      </button>
    </span>
  </div>
</template>
