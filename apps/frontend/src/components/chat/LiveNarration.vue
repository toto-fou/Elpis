<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/LiveNarration.vue — live narration of a tool turn: incremental Markdown (frozen blocks and active block, read from the message holder during the stream), plain-text fallback. -->
<script setup lang="ts">
import { computed } from "vue";

import { vHtmlBlock } from "../../features/chat/render/html-block";
import { COMPONENT_ATTRIBUTE } from "../../features/chat/render/enrichment";
import { listBlocks } from "../../features/chat/render/stream-blocks";
import type { BlockDisplay, StreamHolder } from "../../features/chat/render/stream-holder";

import type { RenderedBlock } from "./MarkdownContent.vue";

export interface MessageNarration {
  _ppBlocks?: readonly RenderedBlock[] | null;
  _ppActiveHtml?: string | null;
  _pendingPreContent?: string | null;
  _pendingToolThinking?: string | null;
  _stream?: Pick<StreamHolder, "narration"> | null;
}

const props = defineProps<{ msg: MessageNarration }>();
const emit = defineEmits<{ "click-markdown": [event: MouseEvent] }>();

const display = computed<BlockDisplay>(
  () =>
    props.msg._stream?.narration.value ?? {
      blocks: props.msg._ppBlocks ?? null,
      active: props.msg._ppActiveHtml ?? "",
    },
);
const active = computed(() => display.value.active);
const list = computed(() => listBlocks(display.value.blocks ?? [], active.value));
const owner = { [COMPONENT_ATTRIBUTE]: "" };
const raw = computed(() => props.msg._pendingPreContent || props.msg._pendingToolThinking || "");
</script>

<!-- HTML produced by the Markdown engine, sanitised (marked hook) or escaped, set by `v-html-block`. -->
<template>
  <div
    data-live-narration
    v-bind="owner"
    aria-busy="true"
    class="markdown-body markdown-body--worklog bg-transparent mb-2"
    @click="emit('click-markdown', $event)"
  >
    <template v-if="display.blocks || active">
      <template v-for="blk in list" :key="'pp' + blk.i">
        <div v-html-block="blk.html" style="display: contents"></div>
      </template>
    </template>
    <span v-else class="whitespace-pre-wrap break-words">{{ raw }}</span>
  </div>
</template>
