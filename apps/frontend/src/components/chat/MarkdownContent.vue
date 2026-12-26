<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/MarkdownContent.vue — Markdown body of a message: frozen blocks and active block during the stream (read from the message holder, only this component updates on each frame) and after it (no rebuild at the end), full render cached for messages without blocks, enriched (code, charts, Mermaid, SVG) by this component alone. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, onUpdated, useTemplateRef } from "vue";

import { answerText } from "../../features/chat/interrupted";
import { vHtmlBlock } from "../../features/chat/render/html-block";
import { scheduleHighlighting } from "../../features/chat/render/highlighting";
import {
  COMPONENT_ATTRIBUTE,
  cancelEnrichment,
  sweepCharts,
  enrichBlock,
  enrichBlocks,
  scheduleEnrichment,
} from "../../features/chat/render/enrichment";
import { listBlocks } from "../../features/chat/render/stream-blocks";
import { markdownEngine } from "../../features/chat/render/instance";
import type { BlockDisplay, StreamHolder } from "../../features/chat/render/stream-holder";

export interface RenderedBlock {
  i: number;
  html: string;
}

export interface MessageMarkdown {
  role?: string;
  content?: string | null;
  displayContent?: string | null;
  isStreaming?: boolean;
  _mdBlocks?: readonly RenderedBlock[] | null;
  _mdActiveHtml?: string | null;
  /** Text the blocks render: the message keeps its blocks as long as its content equals it. */
  _mdStream?: { source: string } | null;
  /** Holder of the current stream: blocks and active block updated without replacing the message. */
  _stream?: Pick<StreamHolder, "body"> | null;
}

const props = defineProps<{
  msg: MessageMarkdown;
  search?: string | null;
}>();
const emit = defineEmits<{ "click-markdown": [event: MouseEvent] }>();
const engine = markdownEngine();

const text = computed(() => answerText(props.msg.displayContent || props.msg.content || ""));
const inBlocks = computed(
  () =>
    !!props.msg.isStreaming || (!!props.msg._mdBlocks?.length && props.msg._mdStream?.source === text.value),
);
// During the stream, the holder; otherwise the message fields.
const vue = computed<BlockDisplay>(
  () =>
    props.msg._stream?.body.value ?? {
      blocks: props.msg._mdBlocks ?? null,
      active: props.msg._mdActiveHtml ?? "",
    },
);
const active = computed(() => vue.value.active);
// Displayed blocks: frozen then active; the search highlights each block once the stream is over.
const list = computed(() => {
  const l = listBlocks(vue.value.blocks ?? [], active.value);
  const q = props.search;
  return q && !props.msg.isStreaming ? l.map((b) => ({ i: b.i, html: engine.highlightHtml(b.html, q) })) : l;
});
const caretOnly = computed(
  () => !!props.msg.isStreaming && !!props.msg.content && !active.value && !vue.value.blocks?.length,
);
// The user's text is shown as typed: its HTML is never interpreted.
const literalHtml = computed(() => props.msg.role === "user");
const html = computed(() =>
  props.search
    ? engine.renderMarkdownHighlight(text.value, props.search, literalHtml.value)
    : engine.renderMarkdown(text.value, literalHtml.value),
);
const root = useTemplateRef<HTMLElement>("root");
const streamRoot = useTemplateRef<HTMLElement>("streamRoot");
const owner = { [COMPONENT_ATTRIBUTE]: "" };
// A `pre` without wrapping (special block) or a chart `!id` reference: the only HTML that needs a DOM walk.
const TO_ENRICH = /<pre(?![^>]*data-cb-done)|![0-9a-fA-F]{12}\b/;

let enriched: { el: HTMLElement; html: string } | null = null;
let hostSeen: HTMLElement | null = null;
const seen: { highlighted: string[]; enriched: string[] } = {
  highlighted: [],
  enriched: [],
};

/** Indexes of the frozen blocks whose displayed HTML changed since the last pass of `seen` (a new host starts from scratch). */
function newIndexes(key: keyof typeof seen): number[] {
  const el = streamRoot.value;
  if (el !== hostSeen) {
    hostSeen = el;
    for (const k of Object.keys(seen) as (keyof typeof seen)[]) seen[k] = [];
  }
  const l = list.value;
  const n = l.length - (active.value ? 1 : 0);
  const known = seen[key];
  const indexes: number[] = [];
  for (let i = 0; i < n; i++) {
    const h = l[i]?.html;
    if (h !== undefined && known[i] !== h) {
      indexes.push(i);
      known[i] = h;
    }
  }
  known.length = n;
  return indexes;
}

/** Enriches a body rendered in one piece; a new render with the same HTML and root leaves it as is (Vue did not rewrite the DOM). */
function enrichFull(): void {
  const el = root.value;
  if (!el) return;
  if (enriched && enriched.el === el && enriched.html === html.value) return;
  enriched = { el, html: html.value };
  enrichBlocks(el);
}

/** Enriches in place the blocks whose HTML just changed: only those with a special block or a chart reference are walked, the others go to highlighting. */
function enrichStream(): void {
  const el = streamRoot.value;
  if (!el) return;
  const indexes = newIndexes("enriched");
  for (const i of indexes) {
    const block = el.children[i];
    const h = list.value[i]?.html ?? "";
    if (!block) continue;
    if (TO_ENRICH.test(h)) {
      sweepCharts();
      enrichBlock(block);
    } else if (h.includes("code-wrapper")) scheduleHighlighting(block);
  }
}

function enrich(): void {
  if (props.msg.isStreaming) return;
  if (inBlocks.value) enrichStream();
  else enrichFull();
}

/** Hands the blocks just frozen (or rewritten) to highlighting; the whole body is never walked. */
function highlightFrozen(): void {
  const el = props.msg.isStreaming ? streamRoot.value : null;
  if (!el) return;
  for (const i of newIndexes("highlighted")) {
    const block = el.children[i];
    if (block) scheduleHighlighting(block);
  }
}

onMounted(() => {
  scheduleEnrichment(enrich);
  highlightFrozen();
});
onUpdated(() => {
  enrich();
  highlightFrozen();
});
onUnmounted(() => {
  cancelEnrichment(enrich);
  sweepCharts();
});
</script>

<!-- eslint-disable vue/no-v-html -- HTML produced by the Markdown engine: sanitised (marked hook) or escaped; `v-html-block` sets the same HTML, a growing code block only receives its new characters. -->
<template>
  <div
    v-if="inBlocks"
    ref="streamRoot"
    v-bind="owner"
    :aria-busy="props.msg.isStreaming ? 'true' : undefined"
    class="markdown-body bg-transparent"
    @click="emit('click-markdown', $event)"
  >
    <template v-for="blk in list" :key="blk.i">
      <div v-html-block="blk.html" style="display: contents"></div>
    </template>
    <span v-if="caretOnly" class="elpis-stream-caret"></span>
  </div>
  <div
    v-else
    ref="root"
    v-bind="owner"
    class="markdown-body bg-transparent"
    @click="emit('click-markdown', $event)"
    v-html="html"
  ></div>
</template>
