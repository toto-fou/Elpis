<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/modals/ToolInfo.vue — sheet of a tool in the MCP panel: name, server and declared description. -->
<script setup lang="ts">
import { useModalsDomain } from "../../../features/chat/modals/domain";
import { t } from "../../../platform/i18n";

const m = useModalsDomain();
</script>

<template>
  <!-- Tool sheet — opened by the "i" button of a panel tile
           Tools. It lives HERE and not in the panel: the panel switches to
           ``overflow-hidden`` while it slides, and would clip any overflow.
           The text comes from the MCP registry (description declared by the server,
           capped at 220 characters) — nothing is invented in the browser. -->
  <Transition name="modal">
    <div
      v-if="m.toolInfo"
      data-a11y-modal
      role="dialog"
      aria-modal="true"
      :aria-label="t('chat:modals.tool_info.label')"
      class="fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="m.closeToolInfo()"
    >
      <div
        class="bg-white rounded-2xl shadow-2xl ring-1 ring-slate-200 w-full max-w-md overflow-hidden flex flex-col max-h-[80vh]"
      >
        <div class="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
          <div class="min-w-0">
            <h3 class="font-bold text-slate-800 text-sm truncate">
              {{ m.toolInfo.title || m.toolInfo.name }}
            </h3>
            <p class="text-[10px] text-slate-400 truncate">
              <span class="font-mono">{{ m.toolInfo.name }}</span>
              <span v-if="m.toolInfo.cat"> · {{ m.toolInfo.cat }}</span>
              <span v-if="m.toolInfo.read_only"
                ><span aria-hidden="true"> · </span
                ><span>{{ t("chat:modals.tool_info.read_only") }}</span></span
              >
            </p>
          </div>
          <button
            :aria-label="t('common:actions.close')"
            class="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-400 transition-colors flex items-center justify-center shrink-0"
            @click="m.closeToolInfo()"
          >
            <i class="ph ph-x text-lg"></i>
          </button>
        </div>
        <div class="flex-1 overflow-y-auto px-5 py-4 custom-scrollbar">
          <p v-if="m.toolInfo.description" class="text-xs text-slate-600 whitespace-pre-line leading-relaxed">
            {{ m.toolInfo.description }}
          </p>
          <p v-else class="text-xs text-slate-400 italic">{{ t("chat:modals.tool_info.no_description") }}</p>
        </div>
      </div>
    </div>
  </Transition>
</template>
