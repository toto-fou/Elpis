<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/StreamText.vue — plain text of a stream in a `pre` (reasoning): during the stream, read from the holder's reference; a text that only grows is appended to the end of the text node (a selection made in it survives), otherwise it is set again. -->
<script setup lang="ts">
import { computed, onMounted, useTemplateRef, watch } from "vue";

/** Holder reference (reasoning in progress). */
export interface LiveText {
  readonly value: string;
}

const props = defineProps<{ text?: string | null; stream?: LiveText | null }>();
const shown = computed(() => (props.stream ? props.stream.value : (props.text ?? "")));
const root = useTemplateRef<HTMLElement>("root");
let node: Text | null = null;
let placed = "";

// The text node belongs to this component: the template declares no child, Vue leaves it alone.
function place(t: string): void {
  const el = root.value;
  if (!el) return;
  if (!node || node.parentNode !== el || node.length !== placed.length) {
    el.textContent = "";
    node = el.appendChild(el.ownerDocument.createTextNode(t));
  } else if (t.length > placed.length && t.startsWith(placed)) node.appendData(t.slice(placed.length));
  else if (t !== placed) node.data = t;
  placed = t;
}

onMounted(() => place(shown.value));
watch(shown, place, { flush: "post" });
</script>

<template>
  <pre ref="root"></pre>
</template>
