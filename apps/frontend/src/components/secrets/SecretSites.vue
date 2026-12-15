<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/secrets/SecretSites.vue — editor of a secret's sites (origins): one line per site, pasted URL reduced to its origin, error per line, add and remove by keyboard. -->
<script setup lang="ts">
import { ORIGINES_SECRET_MAX } from "@elpis/contracts";
import { nextTick, ref, watch } from "vue";

import { originError, originOfInput } from "../../features/secrets/format";
import { t } from "../../platform/i18n";

const props = defineProps<{ modelValue: string; idBase: string; error?: string }>();
const emit = defineEmits<{ "update:modelValue": [lineValue: string] }>();

interface Row {
  rowKey: number;
  lineValue: string;
  note: string;
}
let counter = 0;
const newLine = (lineValue = ""): Row => ({ rowKey: ++counter, lineValue, note: "" });
const fromText = (pastedText: string): Row[] => {
  const l = pastedText.split(/\r?\n/u).filter((x) => x.trim() !== "");
  return (l.length ? l : [""]).map((v) => newLine(v));
};
const joined = (l: Row[]): string => l.map((x) => x.lineValue.trim()).join("\n");

const rows = ref<Row[]>(fromText(props.modelValue));
const root = ref<HTMLElement | null>(null);

// Value replaced from outside (form reopened): the lines follow it.
watch(
  () => props.modelValue,
  (v) => {
    if (v !== joined(rows.value)) rows.value = fromText(v);
  },
);

const publish = (): void => emit("update:modelValue", joined(rows.value));
const field = (rowKey: number): HTMLInputElement | null =>
  root.value?.querySelector<HTMLInputElement>(`[data-site-cle="${rowKey}"]`) ?? null;

/** Error of a non-empty line; a duplicate of an earlier line is flagged too. */
function lineError(i: number): string {
  const l = rows.value[i];
  if (!l || l.lineValue.trim() === "") return "";
  const o = originOfInput(l.lineValue);
  if (o === null) return originError(l.lineValue);
  const before = rows.value.slice(0, i).some((x) => originOfInput(x.lineValue) === o);
  return before ? t("secrets:sites.duplicate") : "";
}
const hasError = (): boolean => rows.value.some((_, i) => lineError(i) !== "");

function onInput(l: Row): void {
  l.note = "";
  publish();
}

/** Full URL: reduced to its origin, with a note when a path, query or fragment was removed. */
function normalize(l: Row, raw = l.lineValue): void {
  const trimmed = raw.trim();
  const o = originOfInput(trimmed);
  if (o !== null && o !== trimmed) {
    l.note = t("secrets:sites.reduced", { origin: o });
    l.lineValue = o;
  } else l.lineValue = trimmed;
  publish();
}

function onPaste(e: ClipboardEvent, l: Row): void {
  const pastedText = e.clipboardData?.getData("text") ?? "";
  const el = e.target as HTMLInputElement;
  const wholeReplaced = el.selectionStart === 0 && el.selectionEnd === el.value.length;
  if (!pastedText || originOfInput(pastedText) === null || !(l.lineValue === "" || wholeReplaced)) return;
  e.preventDefault();
  normalize(l, pastedText);
}

async function addLine(): Promise<void> {
  if (rows.value.length >= ORIGINES_SECRET_MAX) return;
  const l = newLine();
  rows.value.push(l);
  await nextTick();
  field(l.rowKey)?.focus();
}

async function removeLine(i: number): Promise<void> {
  const l = rows.value[i];
  if (!l) return;
  rows.value.splice(i, 1);
  if (!rows.value.length) rows.value.push(newLine());
  publish();
  await nextTick();
  const neighbour = rows.value[Math.min(i, rows.value.length - 1)];
  (neighbour ? field(neighbour.rowKey) : null)?.focus();
}
</script>

<template>
  <div ref="root" class="elpis-sites" role="group" :aria-labelledby="`${idBase}-titre`" data-sites>
    <span :id="`${idBase}-titre`" class="sr-only">{{ t("secrets:sites.group") }}</span>
    <div v-for="(l, i) in rows" :key="l.rowKey" class="elpis-sites__ligne">
      <div class="elpis-sites__rang">
        <input
          :id="`${idBase}-site-${l.rowKey}`"
          v-model="l.lineValue"
          class="set-input font-mono"
          type="text"
          inputmode="url"
          autocomplete="off"
          spellcheck="false"
          :placeholder="t('secrets:sites.placeholder')"
          :aria-label="t('secrets:sites.site_n', { n: i + 1 })"
          :aria-invalid="lineError(i) ? 'true' : undefined"
          :aria-describedby="
            lineError(i)
              ? `${idBase}-site-${l.rowKey}-e`
              : l.note
                ? `${idBase}-site-${l.rowKey}-n`
                : undefined
          "
          :data-site-cle="l.rowKey"
          data-champ="scope"
          @input="onInput(l)"
          @change="normalize(l)"
          @paste="onPaste($event, l)"
        />
        <button
          type="button"
          class="adm-btn adm-btn--icon"
          :aria-label="t('secrets:sites.remove_label', { site: l.lineValue.trim() || i + 1 })"
          :title="t('secrets:sites.remove')"
          :disabled="rows.length === 1 && l.lineValue === ''"
          data-retirer-site
          @click="removeLine(i)"
        >
          <i class="ph ph-x" aria-hidden="true"></i>
        </button>
      </div>
      <p v-if="lineError(i)" :id="`${idBase}-site-${l.rowKey}-e`" class="elpis-secret-form__err">
        {{ lineError(i) }}
      </p>
      <p v-else-if="l.note" :id="`${idBase}-site-${l.rowKey}-n`" role="status" class="elpis-sites__note">
        {{ l.note }}
      </p>
    </div>
    <p v-if="error && !hasError()" class="elpis-secret-form__err">{{ error }}</p>
    <div class="elpis-sites__pied">
      <button
        type="button"
        class="adm-btn adm-btn--quiet adm-btn--sm"
        :disabled="rows.length >= ORIGINES_SECRET_MAX"
        data-ajouter-site
        @click="addLine"
      >
        <i class="ph ph-plus" aria-hidden="true"></i> {{ t("secrets:sites.add") }}
      </button>
      <span class="elpis-secrets__aide">
        {{
          rows.length >= ORIGINES_SECRET_MAX
            ? t("secrets:sites.max", { max: ORIGINES_SECRET_MAX })
            : t("secrets:sites.hint")
        }}
      </span>
    </div>
  </div>
</template>
