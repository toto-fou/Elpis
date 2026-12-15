<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/AssistantQuestionnaire.vue — ask_user questionnaire, top of the composer card: progress, question, options with numbered keys; the input area below serves as the free field. -->
<script setup lang="ts">
import { computed, nextTick, useTemplateRef } from "vue";

import { COMPOSER_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";

const comp = useDomain(COMPOSER_DOMAIN_KEY);
const panel = computed(() => (comp.askUserPanel?.open ? comp.askUserPanel : null));
const current = computed(() => (panel.value ? comp.askUserCurrent : null));
const options = computed(() => current.value?.options ?? []);
const multi = computed(() => !!current.value?.multi);
const total = computed(() => panel.value?.items.length ?? 0);
const list = useTemplateRef<HTMLElement>("list");
// Single choice: only one option in tab order (the checked one, otherwise the first).
const optionTab = computed(() =>
  Math.max(
    0,
    options.value.findIndex((o) => comp.isAskOptionOn(o)),
  ),
);

// A checked radio does not uncheck on click (checkboxes do).
function choose(opt: string): void {
  if (multi.value || !comp.isAskOptionOn(opt)) comp.toggleAskOption(opt);
}

// Arrow keys between radios: focus and check follow.
function arrow(ev: KeyboardEvent, idx: number): void {
  if (multi.value) return;
  const dir = ["ArrowDown", "ArrowRight"].includes(ev.key)
    ? 1
    : ["ArrowUp", "ArrowLeft"].includes(ev.key)
      ? -1
      : 0;
  if (!dir) return;
  ev.preventDefault();
  const next = (idx + dir + options.value.length) % options.value.length;
  const opt = options.value[next];
  if (opt !== undefined) choose(opt);
  void nextTick(() => list.value?.querySelectorAll<HTMLElement>("[role='radio']")[next]?.focus());
}
</script>

<template>
  <div v-if="panel && current" data-ask-bloc>
    <div class="elpis-ask-haut">
      <div class="flex items-center gap-3">
        <span class="elpis-ask-etape">{{
          t("chat:page.questionnaire.step", { n: panel.idx + 1, total })
        }}</span>
        <div class="flex gap-1" aria-hidden="true">
          <span
            v-for="(qq, qi) in panel.items"
            :key="qi"
            class="elpis-ask-pas"
            :class="{ 'is-faite': qi < panel.idx, 'is-courante': qi === panel.idx }"
          ></span>
        </div>
        <span class="flex-1"></span>
        <button
          type="button"
          class="elpis-ask-lien"
          :title="t('chat:page.questionnaire.close_title')"
          @click="comp.dismissAskUser"
        >
          {{ t("chat:page.questionnaire.answer_freely") }}
        </button>
      </div>
      <div id="elpis-ask-question" class="elpis-ask-question">{{ current.q }}</div>
      <div
        v-if="options.length"
        ref="list"
        :role="multi ? 'group' : 'radiogroup'"
        aria-labelledby="elpis-ask-question"
        :aria-describedby="multi ? 'elpis-ask-multi' : undefined"
        class="elpis-ask-liste"
      >
        <button
          v-for="(opt, idx) in options"
          :key="opt"
          type="button"
          class="elpis-ask-opt"
          :role="multi ? 'checkbox' : 'radio'"
          :aria-checked="comp.isAskOptionOn(opt) ? 'true' : 'false'"
          :tabindex="multi || idx === optionTab ? 0 : -1"
          @click="choose(opt)"
          @keydown="arrow($event, idx)"
        >
          <span class="elpis-ask-kbd" :class="{ 'is-vide': idx > 8 }" aria-hidden="true">{{
            idx < 9 ? idx + 1 : ""
          }}</span>
          <span class="flex-1">{{ opt }}</span>
          <span class="elpis-ask-ind" :class="multi ? 'is-carre' : 'is-rond'" aria-hidden="true">
            <svg
              v-if="multi"
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="3"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
            <span v-else class="elpis-ask-point"></span>
          </span>
        </button>
      </div>
      <span v-if="multi" id="elpis-ask-multi" class="elpis-ask-aide">{{
        t("chat:page.questionnaire.multiple")
      }}</span>
    </div>
    <div class="elpis-ask-sep"></div>
  </div>
</template>
