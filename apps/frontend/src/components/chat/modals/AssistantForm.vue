<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/modals/AssistantForm.vue — generic framing of a creation assistant (skill, routine) driven by a descriptor, before the chat opens. -->
<script setup lang="ts">
import { computed } from "vue";

import { ASSISTANTS } from "../../../features/chat/core/assistants";
import type { AssistantField } from "../../../features/chat/core/assistants";
import { useModalsDomain } from "../../../features/chat/modals/domain";
import { t } from "../../../platform/i18n";

const m = useModalsDomain();
const d = computed(() => ASSISTANTS[m.assistantForm.id] ?? null);

// Consecutive "half" fields form a row.
const rows = computed<AssistantField[][]>(() => {
  const out: AssistantField[][] = [];
  for (const c of d.value?.fields ?? []) {
    const last = out[out.length - 1];
    if (c.half && last?.[0]?.half) last.push(c);
    else out.push([c]);
  }
  return out;
});
</script>

<template>
  <!-- z-[6000]: ABOVE the Settings modal (z-[5000]), which closes on launch.
       NO data-a11y-modal: the _anyBigModalOpen union does a first-match querySelector — adding it here would break the Settings focus-trap when both are open. -->
  <Transition name="modal">
    <div
      v-if="m.assistantForm.open && d"
      role="dialog"
      aria-modal="true"
      :aria-label="t(d.title)"
      class="fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="m.assistantForm.open = false"
    >
      <div class="bg-white rounded-xl shadow-xl w-full max-w-md p-5 space-y-3">
        <div class="flex items-center gap-2">
          <i class="ph ph-sparkle text-slate-400 text-xl"></i>
          <h3 class="font-semibold text-slate-900 text-sm">{{ t(d.title) }}</h3>
        </div>
        <p class="text-xs text-slate-500">{{ t(d.intro) }}</p>
        <div v-for="rangee in rows" :key="rangee[0]?.key" class="flex gap-3">
          <div v-for="c in rangee" :key="c.key" :class="rangee.length > 1 ? 'flex-1' : 'w-full'">
            <label class="text-[11px] font-medium text-slate-500 block mb-1"
              >{{ t(c.label) }}
              <span v-if="c.required" class="text-red-400">*</span>
              <span v-else class="text-slate-400">{{ t("chat:modals.assistant_form.optional") }}</span></label
            >
            <input
              v-if="c.type === 'input'"
              v-model="m.assistantForm.values[c.key]"
              :placeholder="c.placeholder ? t(c.placeholder) : undefined"
              class="set-input"
            />
            <textarea
              v-else-if="c.type === 'textarea'"
              v-model="m.assistantForm.values[c.key]"
              rows="2"
              :placeholder="c.placeholder ? t(c.placeholder) : undefined"
              class="set-textarea"
              style="min-height: 3.5rem"
            ></textarea>
            <div v-else class="flex gap-1">
              <button
                v-for="opt in c.options"
                :key="opt"
                type="button"
                class="text-[11px] px-2 py-1.5 rounded-md border transition-colors"
                :class="
                  m.assistantForm.values[c.key] === t(opt)
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-white border-slate-200 text-slate-600 hover:border-blue-300'
                "
                @click="
                  m.assistantForm.values[c.key] = m.assistantForm.values[c.key] === t(opt) ? '' : t(opt)
                "
              >
                {{ t(opt) }}
              </button>
            </div>
          </div>
        </div>
        <div class="flex items-center justify-end gap-2 pt-1">
          <button class="skl-btn skl-btn--secondary" @click="m.assistantForm.open = false">
            {{ t("common:actions.cancel") }}
          </button>
          <button class="skl-btn bg-blue-600 text-white hover:bg-blue-700" @click="m.launchAssistantForm">
            <i class="ph ph-sparkle"></i> {{ t(d.button) }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>
