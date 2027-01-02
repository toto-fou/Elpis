<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/tools/ToolStepRow.vue — one step of a segment: reasoning, status pill, progress, log, then console or detail card. -->
<script setup lang="ts">
import { computed } from "vue";

import { fmtCompaction, fmtDuration } from "../../../features/chat/tools/format";
import { stepSign } from "../../../features/chat/tools/step-sign";
import type { StepSign } from "../../../features/chat/tools/step-sign";
import type { ToolStep, SegmentGroup } from "../../../features/chat/tools/types";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";
import { followThinkingOpen } from "../../../utils/dom";
import ToolCard from "./ToolCard.vue";
import ShellConsole from "./ShellConsole.vue";

const props = defineProps<{
  step: ToolStep;
  active: boolean;
  shell: boolean;
  grp: SegmentGroup;
  consoleKey: string;
  consoleShell: boolean;
  hideThinking: boolean;
  compactOpen: boolean;
}>();
const emit = defineEmits<{
  toggle: [];
  close: [];
  thinking: [open: boolean];
  compact: [open: boolean];
  notify: [message: string, type?: string];
}>();

const ICONS: Readonly<Record<StepSign, readonly [icon: string, label?: TextKey]>> = {
  pending: ["ph-shield-warning text-amber-500", "chat:approval.state.pending"],
  running: ["ph-spinner-gap animate-spin text-blue-500"],
  failed: ["ph-x-circle text-red-500", "chat:tools.step.error"],
  stopped: ["ph-stop-circle text-slate-400", "chat:tools.card.stopped"],
  done: ["ph-check-circle text-slate-400/80"],
};
const icon = computed(() => ICONS[stepSign(props.step)]);

function toggleReasoning(ev: Event): void {
  const el = ev.target as HTMLDetailsElement;
  emit("thinking", el.open);
  followThinkingOpen(el);
}

function lockReasoning(ev: MouseEvent): void {
  if (props.hideThinking) ev.preventDefault();
}
</script>

<template>
  <details
    v-if="step.thinking"
    :open="!props.hideThinking && step.thinkingOpen"
    class="group/sthink mb-1"
    @toggle="toggleReasoning"
  >
    <summary
      class="list-none flex items-center gap-1.5 select-none w-fit py-0.5 text-slate-400 transition-colors"
      :class="props.hideThinking ? 'cursor-default' : 'cursor-pointer hover:text-slate-600'"
      :aria-disabled="props.hideThinking ? 'true' : undefined"
      :title="props.hideThinking ? t('chat:message.thinking_locked') : undefined"
      @click="lockReasoning"
    >
      <i class="ph ph-brain text-slate-400/80" style="font-size: 11px"></i>
      <span class="text-[12.5px] font-semibold">{{ t("chat:message.thinking_live") }}</span>
      <span class="text-slate-300 font-mono text-[10px]">· {{ step.name }}</span>
      <i
        v-if="!props.hideThinking"
        class="ph ph-caret-right text-slate-300 transition-transform group-open/sthink:rotate-90"
        style="font-size: 9px"
      ></i>
      <i v-else class="ph ph-lock-simple text-slate-300" style="font-size: 9px"></i>
    </summary>
    <div v-if="!props.hideThinking" class="mt-1 pl-3 border-l-2 border-slate-200 ml-0.5">
      <pre
        class="text-[11.5px] text-slate-600 leading-relaxed whitespace-pre-wrap break-words font-mono max-h-48 overflow-y-auto custom-scrollbar m-0 bg-transparent"
        >{{ step.thinking }}</pre>
    </div>
  </details>

  <div class="flex items-baseline gap-2 flex-wrap">
    <button class="inline-flex items-center gap-1.5 group/toolbtn" @click="emit('toggle')">
      <i
        v-if="step._kind === 'compression' && step.status === 'running'"
        class="ph ph-arrows-in-simple text-slate-400 animate-pulse"
        style="font-size: 11px"
        :aria-label="t('chat:tools.step.compacting')"
      ></i>
      <i
        v-else-if="step._kind === 'compression' && step.status === 'skipped'"
        class="ph ph-prohibit text-amber-500/80"
        style="font-size: 11px"
        :aria-label="t('chat:tools.step.compaction_skipped')"
      ></i>
      <i
        v-else-if="step._kind === 'compression'"
        class="ph ph-check-circle text-slate-400/80"
        style="font-size: 11px"
        :aria-label="t('chat:tools.step.compaction_done')"
      ></i>
      <i v-else class="ph" :class="icon[0]" style="font-size: 11px" :aria-label="icon[1] && t(icon[1])"></i>

      <span
        class="font-mono text-[12.5px] font-semibold leading-snug"
        :class="
          step._kind === 'compression'
            ? step.status === 'running'
              ? 'text-slate-500'
              : 'text-slate-500 group-hover/toolbtn:text-slate-700'
            : 'text-slate-600 group-hover/toolbtn:text-slate-800'
        "
        style="transition: color 0.15s"
        >{{ step._kind === "compression" ? t("chat:message.context_compaction") : step.name }}</span
      >

      <template v-if="step._kind === 'compression'">
        <span v-if="step.status === 'running' && step.turns" class="text-slate-400 text-[11px] font-normal"
          >· {{ t("chat:tools.step.turns", { count: step.turns }) }}</span
        >
        <span v-if="step.status === 'running' && step.pct" class="text-slate-400 text-[11px] font-normal"
          >· {{ t("chat:tools.step.context_pct", { pct: step.pct }) }}</span
        >
        <span v-if="step.status === 'skipped'" class="text-slate-500 text-[11px] font-normal"
          >· {{ step.reasonLabel || t("chat:tools.step.not_applied") }}</span
        >
        <span
          v-if="step.status === 'done' && step.stats && step.stats.tokens_before"
          class="text-slate-400 text-[11px] font-normal"
          >· {{ fmtCompaction(step.stats) }}</span
        >
        <span
          v-else-if="step.status === 'done' && step.stats && step.stats.tokens_saved"
          class="text-slate-400 text-[11px] font-normal"
          >· {{ t("chat:tools.step.tokens_saved", { tokens: step.stats.tokens_saved }) }}</span
        >
        <span
          v-if="step.status === 'done' && step.stats && step.stats.duration_ms"
          class="text-slate-400 text-[11px] font-mono tabular-nums"
          >· {{ fmtDuration(step.stats.duration_ms) }}</span
        >
      </template>
      <template v-else>
        <span
          v-if="step.args && (step.args.path || step.args.filename)"
          class="text-slate-400 text-[11px] truncate max-w-[200px] font-normal"
          >{{ step.args.path || step.args.filename }}</span
        >
        <span
          v-if="step.status === 'done' && step.durationMs != null && !step.shellMs"
          class="text-slate-400 text-[11px] font-mono tabular-nums"
          >· {{ fmtDuration(step.durationMs) }}</span
        >
        <span
          v-else-if="step.status === 'stopped'"
          class="text-slate-500 text-[11px] tabular-nums"
          data-arretee
          >·
          {{
            step.durationMs != null
              ? t("chat:tools.step.stopped_at", { duration: fmtDuration(step.durationMs) })
              : t("chat:tools.step.stopped")
          }}</span
        >
      </template>

      <i
        class="ph ph-caret-down text-slate-300 transition-transform"
        :class="props.active ? 'rotate-180' : ''"
        style="font-size: 8px"
      ></i>
    </button>
  </div>

  <div
    v-if="step._kind === 'compression' && step.status === 'running'"
    class="h-[2px] mt-1 mb-0.5 bg-slate-100 rounded-full overflow-hidden"
    style="width: min(280px, 60vw)"
    aria-hidden="true"
  >
    <div
      class="h-full bg-slate-400 rounded-full transition-transform duration-200 ease-out"
      :style="{
        width: '100%',
        transformOrigin: 'left',
        transform: 'scaleX(' + (step.progress || 0) / 100 + ')',
      }"
    ></div>
  </div>

  <div
    v-if="!step._kind && step.status === 'running' && step.progressInfo"
    class="flex items-center gap-2 mt-1 mb-0.5"
    style="width: min(320px, 70vw)"
    aria-hidden="true"
  >
    <div class="h-[2px] flex-1 bg-slate-100 rounded-full overflow-hidden">
      <div
        v-if="step.progressInfo.pct !== null"
        class="h-full bg-blue-400 rounded-full transition-transform duration-200 ease-out"
        :style="{
          width: '100%',
          transformOrigin: 'left',
          transform: 'scaleX(' + step.progressInfo.pct / 100 + ')',
        }"
      ></div>
      <div v-else class="h-full bg-blue-300/70 rounded-full animate-pulse" style="width: 35%"></div>
    </div>
    <span
      v-if="step.progressInfo.message"
      class="text-[10px] text-slate-400 truncate max-w-[180px] font-normal"
      >{{ step.progressInfo.message }}</span
    >
  </div>

  <div
    v-if="!step._kind && step.status === 'running' && step.logs && step.logs.length"
    class="mt-1 mb-0.5 text-[10px] font-mono leading-tight space-y-0.5"
    style="max-width: min(420px, 80vw)"
  >
    <div v-for="(ln, li) in step.logs.slice(-3)" :key="'lp' + li" class="truncate text-slate-500">
      <span
        :class="
          ln.level === 'warning'
            ? 'text-amber-600'
            : ['error', 'critical', 'alert', 'emergency'].includes(ln.level)
              ? 'text-red-500'
              : ''
        "
        aria-hidden="true"
        >·</span
      >
      {{ ln.message }}
    </div>
  </div>

  <transition name="tool-detail">
    <ShellConsole
      v-if="props.active && props.shell && props.consoleShell && props.grp.shellMeta"
      key="shell-console"
      :grp="props.grp"
      :meta="props.grp.shellMeta"
      :console-key="props.consoleKey"
      @close="emit('close')"
      @notify="(message, kind) => emit('notify', message, kind)"
    />
    <ToolCard
      v-else-if="props.active"
      key="tool-card"
      :step="props.step"
      :compact-open="props.compactOpen"
      @close="emit('close')"
      @compact="(o) => emit('compact', o)"
    />
  </transition>
</template>
