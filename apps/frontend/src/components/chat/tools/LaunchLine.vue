<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/tools/LaunchLine.vue — agent or command launch noted in the thread, stateless (live view is in the activity dock); each name opens the agent window or the command log. -->
<script setup lang="ts">
import { computed } from "vue";

import type { ResumeJob } from "@elpis/contracts";

import type { ToolStep, SubAgentRun } from "../../../features/chat/tools/types";
import { t } from "../../../platform/i18n";

const props = defineProps<{
  agents?: readonly { run: SubAgentRun; ri: number; callId: string | null }[];
  step?: ToolStep;
  job?: ResumeJob | null;
}>();
const emit = defineEmits<{ open: [ri: number] }>();

const arg = (key: string): string => {
  const v = props.step?.args?.[key];
  return typeof v === "string" ? v.trim() : "";
};
const command = computed(() => props.job?.command || arg("command"));
const names = computed(() =>
  props.agents
    ? props.agents.map((a) => ({
        ri: a.ri,
        name: a.run.agent || t("chat:tools.launch.agent_fallback"),
        title: a.run.label || "",
        call: a.callId,
      }))
    : [
        {
          ri: -1,
          name: props.job?.label || arg("label") || command.value || t("chat:tools.launch.background_task"),
          title: command.value,
          call: props.step?.callId ?? null,
        },
      ],
);
const text = computed(() => {
  const n = props.agents?.length ?? 0;
  if (!props.agents) return t("chat:tools.launch.command");
  return n > 1 ? t("chat:tools.launch.agents", { count: n }) : t("chat:tools.launch.agent");
});
const commandView = computed(() =>
  !props.agents && command.value !== names.value[0]?.name ? command.value : "",
);
</script>

<template>
  <div class="flex items-center gap-2 px-1.5 py-1 -mx-1.5 text-[13px] text-slate-600 min-w-0" data-lancement>
    <i
      class="ph shrink-0 text-[14px] text-slate-400"
      :class="props.agents ? 'ph-robot' : 'ph-terminal-window'"
      aria-hidden="true"
    ></i>
    <span class="min-w-0 truncate"
      >{{ text
      }}<template v-for="(n, i) in names" :key="n.ri + ':' + n.call"
        >{{ i ? " · " : " "
        }}<button
          type="button"
          class="font-semibold text-slate-700 rounded hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          :title="n.title || undefined"
          :data-etape="n.call || undefined"
          @click="emit('open', n.ri)"
        >
          {{ n.name }}
        </button></template
      ><span v-if="commandView" class="font-mono text-[12px] text-slate-500">{{
        " " + commandView
      }}</span></span
    >
  </div>
</template>
