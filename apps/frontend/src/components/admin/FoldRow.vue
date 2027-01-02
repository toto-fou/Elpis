<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/FoldRow.vue — element of a list that unfolds in place on its detail; those of the same group close one another. -->
<script setup lang="ts">
import { onMounted, ref, useTemplateRef, watch } from "vue";

/** `group`: name shared by the elements of the list; `eager`: the detail is there before it opens, for the search to find it. */
const props = defineProps<{ group: string; eager?: boolean }>();
const open = defineModel<boolean>("open", { default: false });
const row = useTemplateRef<HTMLDetailsElement>("row");
/** The detail is drawn the first time it opens, then kept: it folds back with its content. */
const drawn = ref(props.eager || open.value);
/** The browser tells it late: the row may have left the page since. */
function follow(e: Event): void {
  open.value = (e.currentTarget as HTMLDetailsElement).open;
  drawn.value ||= open.value;
}
// Unfolded once in the page: a row inserted open is folded back by the browser while another of its group is.
onMounted(() => watch(open, (now) => (row.value!.open = now), { immediate: true }));
</script>

<template>
  <details ref="row" class="sv-item sv-fold" :name="group" @toggle="follow">
    <summary><slot name="head"></slot><i class="ph ph-caret-down" aria-hidden="true"></i></summary>
    <div>
      <div v-if="drawn || open" class="sv-item__body"><slot></slot></div>
    </div>
  </details>
</template>
