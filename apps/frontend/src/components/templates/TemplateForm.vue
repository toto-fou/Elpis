<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/templates/TemplateForm.vue — form of a prompt template: title, shortcut, content with its variables highlighted and proposed at the cursor, mistakes, trial. -->
<script setup lang="ts">
import { nextTick, onMounted, toRef, useTemplateRef } from "vue";

import { useSettingsDomain } from "../../features/settings/domain";
import { useTemplateEditor } from "../../features/templates/editor";
import type { SheetPart, VariableRow } from "../../features/templates/editor";
import { FIELD_TYPES, SYSTEM_VARIABLES } from "../../features/templates/labels";
import { cutTemplate, systemValues } from "../../features/templates/syntax";
import type { SystemKey, TemplateMistake } from "../../features/templates/syntax";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import TransitionMenu from "../common/TransitionMenu.vue";
import VariableMenu from "./VariableMenu.vue";
import VariableSheet from "./VariableSheet.vue";

const MISTAKES = {
  unclosed: "settings:templates.mistakes.unclosed",
  no_name: "settings:templates.mistakes.no_name",
  name: "settings:templates.mistakes.name",
  bar: "settings:templates.mistakes.bar",
  no_choice: "settings:templates.mistakes.no_choice",
  unknown: "settings:templates.mistakes.unknown",
  reserved: "settings:templates.mistakes.reserved",
} as const satisfies Record<TemplateMistake["kind"], TextKey>;

const settings = useSettingsDomain();
const form = defineModel<{ id: number | null; name: string; title: string; content: string }>({
  required: true,
});

const titleInput = useTemplateRef<HTMLInputElement>("titleInput");
const input = useTemplateRef<HTMLTextAreaElement>("input");
const back = useTemplateRef<HTMLDivElement>("back");
const sheet = useTemplateRef<InstanceType<typeof VariableSheet>>("sheet");
const content = toRef(form.value, "content");
const userName = (): string => String(settings.user.display_name || settings.user.username);
const editor = useTemplateEditor(content, input, userName);
const { reading, menu, anchor, rows, active, field, mistakes } = editor;

const systemHint = (key: SystemKey): string =>
  t("settings:templates.system_hint", {
    value: systemValues({ userName: userName(), clipboard: t("settings:templates.copied_text") })[key],
  });

onMounted(() => (form.value.content ? input.value : titleInput.value)?.focus());

function choose(row: VariableRow | undefined): void {
  const part = editor.pick(row);
  if (part) void openSheet(active.value, part, true);
}

async function openSheet(name: string, part: SheetPart = "name", replace = false): Promise<void> {
  active.value = name;
  await nextTick();
  sheet.value?.focus(part, replace);
}

function onKeydown(e: KeyboardEvent): void {
  const m = menu.value;
  if (!m || e.isComposing) return;
  const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
  if (step) m.index = (m.index + step + rows.value.length) % rows.value.length;
  else if (e.key === "Enter" || e.key === "Tab") choose(rows.value[m.index]);
  else return;
  e.preventDefault();
}

function followScroll(): void {
  if (back.value && input.value) back.value.scrollTop = input.value.scrollTop;
}
</script>

<template>
  <div class="bg-slate-50 rounded-xl p-3 space-y-2.5" data-template-form>
    <div class="flex gap-2">
      <div class="flex-1 min-w-0">
        <label for="tpl-title" class="text-xs font-medium text-slate-500 block mb-1">{{
          t("settings:prompts.form.title")
        }}</label>
        <input
          id="tpl-title"
          ref="titleInput"
          v-model="form.title"
          data-template-title
          :placeholder="t('settings:prompts.form.title_placeholder')"
          maxlength="120"
          class="set-input set-control--sm"
          @blur="settings.templateTitleBlur()"
        />
      </div>
      <div class="w-40 shrink-0">
        <label for="tpl-name" class="text-xs font-medium text-slate-500 block mb-1">{{
          t("settings:prompts.form.shortcut")
        }}</label>
        <div class="relative">
          <span
            class="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-mono pointer-events-none"
            aria-hidden="true"
            >/</span
          >
          <input
            id="tpl-name"
            v-model="form.name"
            data-template-name
            :placeholder="t('settings:prompts.form.shortcut_placeholder')"
            maxlength="40"
            autocomplete="off"
            spellcheck="false"
            class="set-input set-control--sm font-mono pl-6"
          />
        </div>
      </div>
    </div>

    <div>
      <div class="flex items-center gap-1 mb-1">
        <label for="tpl-content" class="text-xs font-medium text-slate-500 mr-auto">{{
          t("settings:prompts.form.content")
        }}</label>
        <button
          type="button"
          :title="t('settings:templates.add_title', { open: '{{' })"
          class="px-2 py-1 rounded-md bg-white border border-slate-200 hover:bg-blue-50 hover:border-blue-200 text-xs font-medium text-blue-600 inline-flex items-center gap-1.5 transition-colors"
          data-variable-add
          @mousedown.prevent
          @click="editor.toggleMenu()"
        >
          <i class="ph ph-brackets-curly" aria-hidden="true"></i>{{ t("settings:templates.add") }}
        </button>
        <button
          type="button"
          :title="t('settings:templates.guide')"
          :aria-label="t('settings:templates.guide')"
          class="w-6 h-6 rounded-md text-sm text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors"
          data-template-help
          @click="settings.openHelp('templates')"
        >
          <i class="ph ph-question" aria-hidden="true"></i>
        </button>
      </div>
      <div class="tpl-field">
        <div ref="back" class="tpl-back font-mono text-[12px] leading-relaxed" aria-hidden="true">
          <div>
            <span
              v-for="(piece, i) in cutTemplate(content, reading.tokens)"
              :key="i"
              :class="
                piece.token && [
                  'tpl-mark',
                  piece.token.system && 'tpl-mark--system',
                  mistakes.includes(piece.token) && 'tpl-mark--mistake',
                  piece.token.field && piece.token.field === field && 'is-active',
                ]
              "
              >{{ piece.text }}</span
            >
          </div>
          <div v-if="anchor >= 0">
            {{ content.slice(0, anchor) }}<span class="tpl-cursor"></span>{{ content.slice(anchor) }}
          </div>
        </div>
        <textarea
          id="tpl-content"
          ref="input"
          :value="content"
          rows="8"
          spellcheck="false"
          role="combobox"
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-multiline="true"
          :aria-expanded="menu ? 'true' : 'false'"
          :aria-controls="menu ? 'tpl-variables' : undefined"
          :aria-activedescendant="menu ? `tpl-variable-${menu.index}` : undefined"
          :placeholder="t('settings:prompts.form.content_placeholder', { open: '{{' })"
          class="set-textarea font-mono text-[12px] leading-relaxed"
          data-template-content
          @input="editor.follow()"
          @paste="editor.paste"
          @keydown="onKeydown"
          @keyup="editor.follow()"
          @click="editor.openAtCursor()"
          @scroll="followScroll"
          @blur="editor.leave()"
        ></textarea>
        <TransitionMenu>
          <VariableMenu
            v-if="menu"
            :rows="rows"
            :index="menu.index"
            :query="menu.query"
            @choose="choose"
            @hover="menu.index = $event"
          />
        </TransitionMenu>
      </div>
    </div>

    <!-- A press here keeps the focus in the text: nothing moves under the pointer before the click. -->
    <div class="flex items-center gap-1.5 flex-wrap text-xs" data-template-vars @mousedown.prevent>
      <template v-if="content">
        <span class="text-slate-500">{{ t("settings:templates.variables") }}</span>
        <button
          v-for="f in reading.fields"
          :key="f.name"
          type="button"
          :title="t(FIELD_TYPES[f.type].label)"
          :aria-pressed="f === field ? 'true' : 'false'"
          :class="
            f === field
              ? 'bg-blue-50 border-blue-300 text-blue-700'
              : 'bg-white border-slate-200 text-slate-700 hover:bg-blue-50 hover:border-blue-200'
          "
          class="px-1.5 py-0.5 rounded-md border font-mono inline-flex items-center gap-1 transition-colors"
          data-variable
          @click="f === field ? editor.closeSheet() : openSheet(f.name)"
        >
          <i class="ph text-blue-500" :class="FIELD_TYPES[f.type].icon" aria-hidden="true"></i>{{ f.name
          }}<span v-if="f.required" class="text-red-600" :title="t('settings:templates.required')">*</span>
        </button>
        <span
          v-for="key in reading.system"
          :key="key"
          :title="systemHint(key)"
          class="px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600 inline-flex items-center gap-1"
        >
          <i class="ph" :class="SYSTEM_VARIABLES[key].icon" aria-hidden="true"></i>
          {{ t(SYSTEM_VARIABLES[key].label) }}
        </span>
        <span v-if="!reading.fields.length && !reading.system.length" class="text-slate-400">{{
          t("settings:prompts.form.none")
        }}</span>
      </template>
      <template v-else>
        <span class="text-slate-500">{{ t("settings:templates.examples.label") }}</span>
        <button
          v-for="example in settings.templateExamples"
          :key="example.name"
          type="button"
          class="px-1.5 py-0.5 rounded-md border bg-white border-slate-200 text-slate-700 hover:bg-blue-50 hover:border-blue-200 transition-colors"
          data-template-example
          @click="settings.useTemplateExample(example)"
        >
          {{ example.title }}
        </button>
      </template>
    </div>

    <VariableSheet
      v-if="field"
      :key="reading.fields.indexOf(field)"
      ref="sheet"
      :field="field"
      :fields="reading.fields"
      @change="editor.update"
      @close="editor.closeSheet()"
    />

    <ul v-if="mistakes.length" class="space-y-1 text-xs text-slate-700" role="status" data-template-mistakes>
      <li v-for="token in mistakes" :key="token.start" class="flex items-center gap-2" @mousedown.prevent>
        <i class="ph ph-warning text-amber-600 text-sm shrink-0" aria-hidden="true"></i>
        <code class="truncate">{{ token.text }}</code>
        <span v-if="token.mistake" class="shrink-0 text-slate-500">{{
          t(MISTAKES[token.mistake.kind], { word: token.mistake.word ?? "" })
        }}</span>
        <button
          v-if="token.mistake?.fix"
          type="button"
          :title="token.mistake.fix"
          class="ml-auto shrink-0 font-medium text-blue-600 hover:text-blue-700"
          data-template-fix
          @click="editor.fix(token)"
        >
          {{ t("settings:templates.fix") }}
        </button>
        <button
          v-else-if="token.mistake?.kind === 'no_choice' && token.field"
          type="button"
          class="ml-auto shrink-0 font-medium text-blue-600 hover:text-blue-700"
          @click="openSheet(token.field.name, 'choices')"
        >
          {{ t("settings:templates.fill_in") }}
        </button>
      </li>
    </ul>
    <p v-if="settings.templateFormError" class="text-xs text-red-600" role="alert" data-template-error>
      {{ settings.templateFormError }}
    </p>
    <div class="flex gap-2" @mousedown.prevent>
      <button
        type="button"
        :disabled="!content.trim()"
        data-template-test
        class="mr-auto px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-md text-xs font-medium text-slate-600 transition-colors inline-flex items-center gap-1.5"
        @click="settings.testTemplate()"
      >
        <i class="ph ph-play" aria-hidden="true"></i>{{ t("settings:templates.test") }}
      </button>
      <button
        type="button"
        :disabled="settings.templateSaving"
        data-template-cancel
        class="px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-md text-xs font-medium text-slate-600 transition-colors"
        @click="settings.cancelTemplateEdit()"
      >
        {{ t("common:actions.cancel") }}
      </button>
      <button
        type="button"
        :disabled="settings.templateSaving"
        data-template-save
        class="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md text-xs font-medium text-white transition-colors inline-flex items-center gap-1.5"
        @click="settings.saveTemplate()"
      >
        <i
          class="ph"
          :class="settings.templateSaving ? 'ph-spinner-gap animate-spin' : 'ph-check'"
          aria-hidden="true"
        ></i>
        {{ t("common:actions.save") }}
      </button>
    </div>
  </div>
</template>
