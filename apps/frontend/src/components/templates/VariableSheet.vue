<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/templates/VariableSheet.vue — settings of a template variable (name, type, choices, example, default, required); every change rewrites the text of the template. -->
<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from "vue";

import type { SheetPart } from "../../features/templates/editor";
import { FIELD_TYPES, newChoices } from "../../features/templates/labels";
import { cleanName, systemKey } from "../../features/templates/syntax";
import type { FieldType, TemplateField } from "../../features/templates/syntax";
import { t } from "../../platform/i18n";

const props = defineProps<{ field: TemplateField; fields: readonly TemplateField[] }>();
const emit = defineEmits<{ change: [next: TemplateField]; close: [] }>();

const isList = computed(() => props.field.type === "select");
const change = (over: Partial<TemplateField>): void => emit("change", { ...props.field, ...over });

// The name typed is written in the text only once it is usable.
const name = ref(props.field.name);
watch(
  () => props.field.name,
  (written) => (name.value = written),
);
const nameError = computed(() => {
  const typed = name.value.toLowerCase();
  if (!typed) return t("settings:templates.errors.name_required");
  if (systemKey(typed)) return t("settings:templates.errors.name_reserved", { name: name.value });
  const taken = props.fields.some((f) => f !== props.field && f.name.toLowerCase() === typed);
  return taken ? t("settings:templates.errors.name_taken", { name: name.value }) : "";
});
function rename(): void {
  name.value = cleanName(name.value);
  if (!nameError.value) change({ name: name.value });
}

// One choice per line; the lines typed stay as they are while the list is valid.
const choices = ref(props.field.options.join("\n"));
const options = computed(() => [...new Set(choices.value.split("\n").map((x) => x.trim()))].filter(Boolean));
watch(
  () => props.field,
  (f) => {
    if (f.type === "select" && f.options.join("\n") !== options.value.join("\n"))
      choices.value = f.options.join("\n");
  },
);
const setType = (type: FieldType): void =>
  change({ type, options: options.value.length ? options.value : newChoices() });
/** The first choice is the one taken without a default. */
const setDefault = (el: HTMLSelectElement): void => change({ default: el.selectedIndex > 0 ? el.value : "" });

const nameInput = useTemplateRef<HTMLInputElement>("nameInput");
const choicesInput = useTemplateRef<HTMLTextAreaElement>("choicesInput");
/** `replace` selects what the part holds, for the next key to replace it. */
function focus(part: SheetPart, replace: boolean): void {
  const el = part === "choices" ? choicesInput.value : nameInput.value;
  el?.focus();
  if (replace) el?.select();
  el?.closest("[data-variable-sheet]")?.scrollIntoView({ block: "nearest" });
}
defineExpose({ focus });

/** Braces would end the variable: the fields of the sheet drop them. */
function dropBraces(e: Event): void {
  const el = e.target as HTMLInputElement;
  const text = el.value.replace(/[{}]/g, "");
  if (text !== el.value) el.value = text;
}

/** Enter goes from the name to the choices of a list, otherwise ends. */
function next(e: KeyboardEvent, part?: SheetPart): void {
  if (e.isComposing) return;
  e.preventDefault();
  if (part === "name" && isList.value) focus("choices", false);
  else emit("close");
}
</script>

<template>
  <div
    role="group"
    :aria-label="t('settings:templates.sheet', { name: props.field.name })"
    class="bg-white border border-slate-200 rounded-lg p-3 space-y-2.5 text-xs"
    data-variable-sheet
    @input.capture="dropBraces"
  >
    <div class="grid grid-cols-2 gap-2.5">
      <label class="block">
        <span class="font-medium text-slate-500 block mb-1">{{ t("settings:templates.name") }}</span>
        <input
          ref="nameInput"
          v-model="name"
          maxlength="40"
          autocomplete="off"
          spellcheck="false"
          :aria-invalid="nameError ? 'true' : undefined"
          :aria-describedby="nameError ? 'tpl-variable-error' : undefined"
          class="set-input set-control--sm font-mono"
          data-variable-name
          @input="rename"
          @keydown.enter="next($event, 'name')"
        />
      </label>
      <label class="block">
        <span class="font-medium text-slate-500 block mb-1">{{ t("settings:templates.type") }}</span>
        <select
          :value="props.field.type"
          class="set-select set-control--sm w-full"
          data-variable-type
          @change="setType(($event.target as HTMLSelectElement).value as FieldType)"
        >
          <option v-for="(x, type) in FIELD_TYPES" :key="type" :value="type">{{ t(x.label) }}</option>
        </select>
      </label>
      <label v-if="isList" class="block">
        <span class="font-medium text-slate-500 block mb-1">{{ t("settings:templates.choices") }}</span>
        <textarea
          ref="choicesInput"
          v-model="choices"
          rows="3"
          :placeholder="t('settings:templates.choices_placeholder')"
          class="set-textarea set-control--sm"
          data-variable-choices
          @input="options.length && change({ options })"
          @keydown.ctrl.enter="next"
          @keydown.meta.enter="next"
        ></textarea>
      </label>
      <label v-else class="block">
        <span class="font-medium text-slate-500 block mb-1">{{ t("settings:templates.example") }}</span>
        <input
          :value="props.field.placeholder"
          :placeholder="t('settings:templates.example_placeholder')"
          class="set-input set-control--sm"
          data-variable-example
          @input="change({ placeholder: ($event.target as HTMLInputElement).value })"
          @keydown.enter="next"
        />
      </label>
      <label class="block">
        <span class="font-medium text-slate-500 block mb-1">{{ t("settings:templates.default") }}</span>
        <select
          v-if="isList"
          :value="props.field.default || props.field.options[0]"
          class="set-select set-control--sm w-full"
          data-variable-default
          @change="setDefault($event.target as HTMLSelectElement)"
        >
          <option v-for="(x, i) in props.field.options" :key="i" :value="x">{{ x }}</option>
        </select>
        <input
          v-else
          :value="props.field.default"
          :placeholder="t('settings:templates.default_placeholder')"
          class="set-input set-control--sm"
          data-variable-default
          @input="change({ default: ($event.target as HTMLInputElement).value })"
          @keydown.enter="next"
        />
      </label>
    </div>
    <p v-if="nameError" id="tpl-variable-error" class="text-red-600" role="alert" data-variable-error>
      {{ nameError }}
    </p>
    <p v-else-if="isList && !options.length" class="text-red-600" role="alert" data-variable-error>
      {{ t("settings:templates.errors.no_choice") }}
    </p>
    <div class="flex items-center justify-between">
      <label v-if="!isList" class="inline-flex items-center gap-1.5 text-slate-700">
        <input
          type="checkbox"
          :checked="props.field.required"
          data-variable-required
          @change="change({ required: ($event.target as HTMLInputElement).checked })"
        />
        {{ t("settings:templates.required") }}
      </label>
      <button
        type="button"
        class="ml-auto px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 font-medium text-slate-700 transition-colors"
        data-variable-done
        @click="emit('close')"
      >
        {{ t("settings:templates.done") }}
      </button>
    </div>
  </div>
</template>
