<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/NetworkValues.vue — addresses of a group or Git servers of a profile: the field that adds some, one or a pasted list, then one row per value. -->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { neverReached, opensToo, readValue } from "../../features/admin/network-view";
import { compareText, formatList } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

const values = defineModel<string[]>({ required: true });
/** `group`: the one whose addresses these are. */
const props = defineProps<{ list: "addresses" | "git_servers"; group?: string }>();
const adm = useAdminDomain();

const TEXTS = {
  addresses: {
    example: "admin:network.groups.example",
    hint: "admin:network.groups.hint",
    none: "admin:network.groups.empty",
    removed: "admin:network.groups.address_removed",
  },
  git_servers: {
    example: "admin:network.git.example",
    hint: "admin:network.git.hint",
    none: "admin:network.git.empty",
    removed: "admin:network.git.server_removed",
  },
} as const satisfies Record<typeof props.list, Record<string, TextKey>>;
const texts = computed(() => TEXTS[props.list]);

const typed = ref("");
/** Value just added: shown to the eye. */
const added = ref("");
const note = ref<{ readonly text: string; readonly wrong?: boolean; readonly undo?: () => void } | null>(
  null,
);
const field = useTemplateRef<HTMLInputElement>("field");
const rows = useTemplateRef<HTMLElement>("rows");

const shown = computed(() =>
  values.value
    .toSorted((a, b) => compareText(a, b, { numeric: true }))
    .map((value) => {
      const servers = props.list === "git_servers";
      const opened = servers ? [] : opensToo(value, adm.machineRanges);
      return {
        value,
        lost: !servers && neverReached(value),
        opened: formatList(opened.map(({ label }) => t(label).toLowerCase())),
      };
    }),
);

/** What is worth knowing of an address that was read well. */
function remark(value: string): string {
  if (values.value.includes(value)) return t("admin:network.values.already");
  if (props.list === "git_servers") return "";
  const other = adm.execConfig.network_groups.find(
    (g) => g.id !== props.group && g.addresses.includes(value),
  );
  if (other) return t("admin:network.values.elsewhere", { group: other.name });
  return /^[a-z][^.]*\.[^.]+$/.test(value) ? t("admin:network.values.without_www", { site: value }) : "";
}
/** Adds what reads, leaves the rest in the field with what is expected. */
function add(): void {
  const wrong: string[] = [];
  const read: string[] = [];
  let problem = "";
  for (const part of typed.value.split(/[\s,;]+/).filter(Boolean)) {
    const result = readValue(props.list, part);
    if ("problem" in result) {
      wrong.push(part);
      problem ||= result.problem;
    } else read.push(String(result.value));
  }
  const last = read.at(-1);
  if (!last && !problem) return;
  const text = problem || remark(last ?? "");
  note.value = text ? { text, wrong: problem !== "" } : null;
  typed.value = wrong.join(" ");
  if (!last) return;
  values.value = [...new Set([...values.value, ...read])];
  added.value = last;
  void nextTick(() => rows.value?.querySelector(".is-new")?.scrollIntoView({ block: "nearest" }));
}
/** Escape empties the field first; then it closes the settings. */
function clear(e: KeyboardEvent): void {
  if (!typed.value) return;
  e.stopPropagation();
  typed.value = "";
  note.value = null;
}
function submit(): void {
  add();
  field.value?.focus();
}
function remove(value: string, row: Element | null | undefined): void {
  const before = values.value;
  const next = row?.nextElementSibling ?? row?.previousElementSibling;
  (next?.querySelector("button") ?? field.value)?.focus({ preventScroll: true });
  values.value = before.filter((v) => v !== value);
  added.value = "";
  note.value = {
    text: t(texts.value.removed),
    undo: () => {
      values.value = before;
      added.value = value;
      note.value = null;
    },
  };
}
// Read again (changes cancelled): there is nothing left to put back.
watch(
  () => adm.execConfig,
  () => (note.value = null),
);
onBeforeUnmount(() => {
  if (note.value?.wrong && typed.value) adm.networkValuesLeft(typed.value, note.value.text);
});
</script>

<template>
  <form class="nw-add" @submit.prevent="submit">
    <input
      ref="field"
      v-model="typed"
      type="text"
      class="set-input"
      :placeholder="t(texts.example)"
      :aria-label="t(texts.hint)"
      :aria-invalid="note?.wrong || undefined"
      autocomplete="off"
      spellcheck="false"
      @input="note = null"
      @change="add"
      @keydown.esc="clear"
    />
    <button type="submit" class="adm-btn adm-btn--sm" :class="typed.trim() ? 'adm-btn--primary' : 'adm-tool'">
      {{ t("admin:network.values.add") }}
    </button>
  </form>
  <p class="nw-note" :class="{ 'is-wrong': note?.wrong }" role="status">
    {{ note?.text ?? t(texts.hint) }}
    <button v-if="note?.undo" type="button" class="adm-link" @click="note.undo()">
      {{ t("admin:network.restore") }}
    </button>
  </p>
  <ul ref="rows" class="nw-values custom-scrollbar">
    <li v-for="row in shown" :key="row.value" :class="{ 'is-new': row.value === added }">
      <span :title="row.value">{{ row.value }}</span>
      <em
        v-if="row.lost || row.opened"
        :class="{ 'is-lost': row.lost }"
        :title="row.lost ? undefined : t('admin:network.values.opens', { items: row.opened })"
        ><i class="ph ph-warning" aria-hidden="true"></i
        >{{ row.lost ? t("admin:network.values.never") : row.opened }}</em
      >
      <button
        type="button"
        class="adm-btn adm-btn--icon adm-btn--icon-danger"
        :title="t('admin:network.values.remove', { value: row.value })"
        :aria-label="t('admin:network.values.remove', { value: row.value })"
        @click="remove(row.value, ($event.currentTarget as Element).closest('li'))"
      >
        <i class="ph ph-x" aria-hidden="true"></i>
      </button>
    </li>
    <li v-if="!shown.length" class="nw-help">{{ t(texts.none) }}</li>
  </ul>
</template>
