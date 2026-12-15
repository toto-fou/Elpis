<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/tools/ToolGroup.vue — tool counter and dropdown of a segment; the open state lives in the message (setMsgUi). -->
<script setup lang="ts">
import type { ToolStep, SegmentGroup, ToolMessage, MessageUiPatch } from "../../../features/chat/tools/types";
import { t } from "../../../platform/i18n";
import ToolStepRow from "./ToolStepRow.vue";

const props = defineProps<{
  msg: ToolMessage;
  idx: number;
  grp: SegmentGroup;
  consoleShell: boolean;
  hideThinking: boolean;
}>();
const emit = defineEmits<{
  ui: [patch: MessageUiPatch];
  "toggle-step": [flat: number, gi: number];
  "thinking-step": [step: ToolStep, open: boolean];
  notify: [message: string, type?: string];
}>();

function toggleGroup(ev: Event): void {
  const isOpen = (ev.target as HTMLDetailsElement).open;
  emit("ui", { _segsOpen: Object.assign({}, props.msg._segsOpen, { [props.grp.gi]: isOpen }) });
}
</script>

<template>
  <details
    :open="!!(props.msg._segsOpen && props.msg._segsOpen[props.grp.gi])"
    class="mb-2 group/toolwrap"
    @toggle="toggleGroup"
  >
    <summary
      class="list-none flex items-center gap-1.5 cursor-pointer select-none w-fit py-0.5 text-slate-400 hover:text-slate-600 transition-colors"
    >
      <i
        class="ph ph-gear text-slate-400/80"
        :class="grp.running ? 'animate-spin' : ''"
        style="font-size: 11px"
      ></i>
      <span class="text-[12.5px] font-semibold text-slate-500">
        <template v-if="grp.nTools > 0"> {{ t("chat:message.work.tools", { count: grp.nTools }) }} </template>
        <template v-if="grp.nComp > 0">
          <span v-if="grp.nTools > 0" class="text-slate-400 font-normal"> · </span>
          {{ t("chat:tools.group.compactions", { count: grp.nComp }) }}
        </template>
      </span>

      <span v-if="grp.pills.pills.length > 0" class="hidden sm:inline-flex items-center gap-1 ml-1 flex-wrap">
        <template v-for="pill in grp.pills.pills" :key="pill.name">
          <span
            class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10.5px] font-mono font-normal"
          >
            <i class="ph text-[10px]" :class="pill.icon"></i>
            {{ pill.name
            }}<template v-if="pill.count > 1"
              ><span class="text-slate-400"> ×{{ pill.count }}</span></template
            >
          </span>
        </template>
        <span v-if="grp.pills.extraCount > 0" class="text-[10.5px] text-slate-400 font-normal font-mono"
          >+{{ grp.pills.extraCount }}</span
        >
      </span>

      <i
        class="ph ph-caret-right text-slate-300 transition-transform group-open/toolwrap:rotate-90"
        style="font-size: 9px"
      ></i>
    </summary>
    <div class="mt-1.5">
      <div class="flex flex-col">
        <template v-for="({ step, flat, shell }, si) in grp.disp" :key="si">
          <div v-if="si > 0" class="flex items-center h-4 ml-0.5 my-0.5 select-none" aria-hidden="true">
            <span class="text-slate-300 text-[11px] font-light leading-none">|</span>
          </div>
          <ToolStepRow
            :step="step"
            :number="si + 1"
            :active="props.msg._activeToolStep === flat"
            :shell="shell"
            :grp="grp"
            :console-key="props.idx + '-' + grp.gi"
            :console-shell="props.consoleShell"
            :hide-thinking="props.hideThinking"
            :compact-open="!!props.msg._compactOpen"
            @toggle="emit('toggle-step', flat, grp.gi)"
            @close="emit('ui', { _activeToolStep: null })"
            @thinking="(o) => emit('thinking-step', step, o)"
            @compact="(o) => emit('ui', { _compactOpen: o })"
            @notify="(message, kind) => emit('notify', message, kind)"
          />
        </template>
      </div>
    </div>
  </details>
</template>
