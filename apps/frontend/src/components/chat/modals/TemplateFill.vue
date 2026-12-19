<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/modals/TemplateFill.vue — variables of a prompt template ("/template", Settings): input and preview of the final text, Enter inserts; the text is inserted into the composer, never sent. -->
<script setup lang="ts">
import { useModalsDomain } from "../../../features/chat/modals/domain";
import { fieldLabel, SYSTEM_VARIABLES } from "../../../features/templates/labels";
import type { TemplatePiece } from "../../../features/templates/syntax";
import { t } from "../../../platform/i18n";

const TEMPLATE_COMMAND = "/template";

const m = useModalsDomain();

/** Label of the variable a piece stands for, shown while it is empty. */
function variableLabel({ token }: TemplatePiece): string {
  if (token?.system) return t(SYSTEM_VARIABLES[token.system].label);
  return token?.field ? fieldLabel(token.field.name) : "";
}
</script>

<template>
  <Transition name="modal">
    <div
      v-if="m.templateFill.open"
      data-template-fill
      data-a11y-modal
      role="dialog"
      aria-modal="true"
      aria-labelledby="tpl-fill-title"
      class="fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="m.cancelTemplateFill()"
    >
      <div class="bg-white rounded-xl shadow-xl w-full max-w-lg p-5 space-y-3">
        <div class="flex items-center gap-2 min-w-0">
          <i class="ph ph-brackets-curly text-slate-400 text-xl shrink-0" aria-hidden="true"></i>
          <h3 id="tpl-fill-title" class="font-semibold text-slate-900 text-sm truncate">
            {{
              m.templateFill.template?.title ||
              m.templateFill.template?.name ||
              t("chat:composer.slash.template.new")
            }}
          </h3>
          <span v-if="m.templateFill.trial" class="ml-auto shrink-0 text-[11px] text-slate-500">{{
            t("chat:modals.template_fill.trial")
          }}</span>
          <span v-else class="ml-auto shrink-0 text-[11px] font-mono text-slate-400"
            >{{ TEMPLATE_COMMAND }} {{ m.templateFill.template?.name }}</span
          >
        </div>
        <div class="space-y-2.5 max-h-[45vh] overflow-y-auto custom-scrollbar pr-1">
          <p v-if="!m.templateFill.fields.length" class="text-xs text-slate-500">
            {{ t("chat:modals.template_fill.no_field") }}
          </p>
          <div v-for="f in m.templateFill.fields" :key="f.name" data-template-row>
            <label :for="'tpl-f-' + f.name" class="text-[11px] font-medium text-slate-500 block mb-1">
              {{ fieldLabel(f.name) }}<span v-if="f.required" class="text-red-400"> *</span>
            </label>
            <textarea
              v-if="f.type === 'textarea'"
              :id="'tpl-f-' + f.name"
              v-model="m.templateFill.values[f.name]"
              data-template-field
              rows="4"
              :placeholder="f.placeholder"
              class="set-textarea"
              @input="m.templateFill.error = ''"
              @keydown="m.templateFillKeydown($event, f)"
            ></textarea>
            <select
              v-else-if="f.options.length"
              :id="'tpl-f-' + f.name"
              v-model="m.templateFill.values[f.name]"
              data-template-field
              class="set-select"
              @keydown="m.templateFillKeydown($event, f)"
            >
              <option v-for="(o, i) in f.options" :key="i" :value="o">{{ o }}</option>
            </select>
            <input
              v-else
              :id="'tpl-f-' + f.name"
              v-model="m.templateFill.values[f.name]"
              data-template-field
              :placeholder="f.placeholder"
              class="set-input"
              @input="m.templateFill.error = ''"
              @keydown="m.templateFillKeydown($event, f)"
            />
          </div>
        </div>
        <div>
          <div class="text-[11px] font-medium text-slate-500 mb-1">
            {{ t("chat:modals.template_fill.preview") }}
          </div>
          <div
            class="max-h-36 overflow-y-auto custom-scrollbar rounded-lg bg-slate-50 p-2.5 text-xs leading-relaxed text-slate-700 whitespace-pre-wrap break-words"
            data-template-preview
          >
            <span
              v-for="(piece, i) in m.filledTemplate()"
              :key="i"
              :class="
                piece.token &&
                (piece.text
                  ? 'rounded bg-blue-50 text-blue-700'
                  : 'border-b border-dashed border-slate-300 text-slate-500')
              "
              >{{ piece.text || variableLabel(piece) }}</span
            >
          </div>
        </div>
        <p v-if="m.templateFill.error" class="text-xs text-red-600" role="alert" data-template-error>
          {{ m.templateFill.error }}
        </p>
        <div class="flex items-center justify-end gap-2 pt-1">
          <button type="button" class="skl-btn skl-btn--secondary" @click="m.cancelTemplateFill()">
            {{ m.templateFill.trial ? t("common:actions.close") : t("common:actions.cancel") }}
          </button>
          <button
            v-if="!m.templateFill.trial"
            type="button"
            data-template-insert
            class="skl-btn bg-blue-600 text-white hover:bg-blue-700"
            @click="m.submitTemplateFill()"
          >
            <i class="ph ph-arrow-bend-down-left" aria-hidden="true"></i>
            {{ t("chat:modals.template_fill.insert") }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>
