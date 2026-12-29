<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/modals/HelpModal.vue — help window: guide summary on the left (search, groups), chosen section on the right with its clips, opened on the block of the current screen. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";

import { COMMON_MODALS_KEY } from "../../../features/chat/modals/domain";
import {
  afterPaint,
  readGuide,
  mountSection,
  nextTask,
  targetHeading,
  findSection,
} from "../../../features/settings/help-render";
import type { HelpSection, MountedSection } from "../../../features/settings/help-render";
import { useDomain } from "../../../utils/domain";
import { foldText } from "../../../utils/pure-utils";

const m = useDomain(COMMON_MODALS_KEY);
const scroller = ref<HTMLElement | null>(null);
const body = ref<HTMLElement | null>(null);
const summary = ref<HTMLElement | null>(null);
const request = ref("");
const current = ref("");
let mounted: MountedSection | null = null;
let anchor = "";
let byGesture = false;
/** Duration of one reading slice of the guide; beyond it, the rest waits for the next task. */
const SLICE_MS = 8;
let split = "";
let turn = 0;
let placedCount = 0;

const sections = shallowRef<HelpSection[]>([]);
const placed = ref(false);
const preparing = computed(() => m.isLoadingReadme || (!!m.readmeContent && !sections.value.length));

// The window paints first; the guide is then read in short slices, then the summary shows and the section follows in its own task.
watch(
  [() => m.showHelpModal, () => m.readmeContent],
  ([open, text]) => {
    if (!open || text === split) return;
    const mine = ++turn;
    const reading = readGuide(text);
    const step = (): void => {
      if (mine !== turn) return;
      if (!reading.advance(SLICE_MS)) return nextTask(step);
      split = text;
      sections.value = reading.sections();
    };
    afterPaint(step);
  },
  { immediate: true },
);
const found = computed(() => {
  const q = foldText(request.value.trim());
  return q ? sections.value.filter((s) => s.search.includes(q)) : sections.value;
});
const groups = computed(() => {
  const g: { title: string; entries: HelpSection[] }[] = [];
  for (const s of found.value) {
    const last = g[g.length - 1];
    if (last && last.title === s.group) last.entries.push(s);
    else g.push({ title: s.group, entries: [s] });
  }
  return g;
});
const section = computed(() => sections.value.find((s) => s.id === current.value) ?? sections.value[0]);
const rank = computed(() => (section.value ? sections.value.indexOf(section.value) : -1));
const previous = computed(() => sections.value[rank.value - 1]);
const next = computed(() => sections.value[rank.value + 1]);

// On open: the requested section, otherwise the last read, otherwise the first.
watch(
  [() => m.showHelpModal, () => m.helpSection, sections],
  ([open]) => {
    if (!open) return;
    const wanted = findSection(sections.value, m.helpSection);
    if (wanted) current.value = wanted.id;
    else if (!sections.value.some((s) => s.id === current.value)) current.value = sections.value[0]?.id ?? "";
    request.value = "";
  },
  { immediate: true },
);

// Section set outside the template, in its own task, on each change; after a gesture, its title (or the sub-title of the followed link) takes focus, which the text replacement removed.
watch(
  [body, section],
  () => {
    const mine = ++placedCount;
    nextTask(() => {
      if (mine !== placedCount) return;
      const [el, s] = [body.value, section.value];
      mounted?.detach();
      mounted = el && scroller.value && s ? mountSection(el, scroller.value, s.md) : null;
      placed.value = mounted !== null;
      const target = el && s ? targetHeading(el, s, anchor) : null;
      if (anchor && target) target.scrollIntoView({ block: "start" });
      else if (scroller.value) scroller.value.scrollTop = 0;
      if (byGesture && target instanceof HTMLElement) {
        target.tabIndex = -1;
        target.focus({ preventScroll: true });
      }
      anchor = "";
      byGesture = false;
      summary.value?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
    });
  },
  { flush: "post" },
);
onBeforeUnmount(() => {
  turn++;
  placedCount++;
  mounted?.detach();
});

function pick(id: string): void {
  byGesture = id !== current.value;
  current.value = id;
}

// Guide link: an anchor leads to its section then its title; any other relative link does nothing (it would leave the application).
function click(ev: MouseEvent): void {
  const link = ev.target instanceof Element ? ev.target.closest("a") : null;
  const href = link?.getAttribute("href") ?? "";
  if (!link || !href) return;
  if (!href.startsWith("#")) {
    if (!/^(?:https?:|mailto:)/i.test(href)) ev.preventDefault();
    return;
  }
  ev.preventDefault();
  let aimed = href.slice(1);
  try {
    aimed = decodeURIComponent(aimed);
  } catch (err) {
    log.debug("[help] anchor not decodable, kept as is", err);
  }
  const target = findSection(sections.value, aimed);
  if (!target) return;
  if (target.id !== section.value?.id) {
    anchor = target.id === aimed ? "" : aimed;
    pick(target.id);
    return;
  }
  const title = body.value ? targetHeading(body.value, target, aimed) : null;
  title?.scrollIntoView({ block: "start" });
}
</script>

<template>
  <Transition name="modal">
    <div
      v-if="m.showHelpModal"
      data-a11y-modal
      role="dialog"
      aria-modal="true"
      :aria-label="t('chat:modals.help.label')"
      class="fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="m.showHelpModal = false"
    >
      <div
        class="bg-white rounded-2xl shadow-2xl ring-1 ring-slate-200 w-full max-w-5xl overflow-hidden flex flex-col h-[90vh] max-h-[860px]"
      >
        <div class="px-5 py-4 border-b border-slate-100 flex justify-between items-center shrink-0">
          <div class="flex items-center gap-2.5">
            <span
              class="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center text-slate-600"
              aria-hidden="true"
            >
              <i class="ph ph-question text-base" aria-hidden="true"></i>
            </span>
            <h2 class="text-base font-semibold text-slate-800">{{ t("chat:modals.help.label") }}</h2>
          </div>
          <button
            type="button"
            :aria-label="t('chat:modals.help.close')"
            :title="t('common:actions.close')"
            class="w-8 h-8 shrink-0 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors flex items-center justify-center"
            @click="m.showHelpModal = false"
          >
            <i class="ph ph-x text-lg" aria-hidden="true"></i>
          </button>
        </div>
        <div class="flex-1 min-h-0 flex flex-col md:flex-row">
          <aside
            ref="summary"
            class="w-full md:w-60 shrink-0 bg-slate-50 border-b md:border-b-0 md:border-r border-slate-200 md:overflow-y-auto custom-scrollbar px-3 pb-3 pt-3 md:pt-0"
            data-aide-sommaire
          >
            <div class="relative mb-2 bg-slate-50 md:sticky md:top-0 md:z-10 md:pt-3">
              <i
                class="ph ph-magnifying-glass absolute left-2 bottom-2 text-slate-400 text-sm"
                aria-hidden="true"
              ></i>
              <input
                v-model="request"
                type="search"
                :placeholder="t('chat:modals.help.search')"
                :aria-label="t('chat:modals.help.search')"
                class="w-full h-8 pl-7 pr-2 text-sm rounded-md border border-slate-200 bg-white text-slate-800 placeholder:text-slate-400"
                data-aide-recherche
                @keydown.enter="found[0] && pick(found[0].id)"
              />
            </div>
            <select
              class="md:hidden w-full h-8 text-sm rounded-md border border-slate-200 bg-white text-slate-800"
              :aria-label="t('chat:modals.help.section')"
              :value="section?.id"
              @change="pick(($event.target as HTMLSelectElement).value)"
            >
              <template v-for="g in groups" :key="g.title">
                <optgroup v-if="g.title" :label="g.title">
                  <option v-for="s in g.entries" :key="s.id" :value="s.id">{{ s.title }}</option>
                </optgroup>
                <template v-else>
                  <option v-for="s in g.entries" :key="s.id" :value="s.id">{{ s.title }}</option>
                </template>
              </template>
            </select>
            <p v-if="!groups.length && !preparing" class="text-xs text-slate-500 px-2.5 py-1.5" role="status">
              {{ t("chat:modals.help.none") }}
            </p>
            <nav class="hidden md:block" :aria-label="t('chat:modals.help.contents')">
              <div v-for="g in groups" :key="g.title" class="mb-2">
                <div v-if="g.title" class="text-xs font-semibold text-slate-500 px-2.5 mb-1.5 mt-1">
                  {{ g.title }}
                </div>
                <button
                  v-for="s in g.entries"
                  :key="s.id"
                  type="button"
                  :aria-current="section?.id === s.id ? 'page' : undefined"
                  :class="
                    section?.id === s.id
                      ? 'bg-white text-blue-600 shadow-sm font-medium'
                      : 'text-slate-600 hover:bg-white/60 hover:text-slate-800'
                  "
                  class="w-full text-left px-2.5 py-1.5 rounded-md text-sm transition-colors mb-0.5"
                  data-aide-entree
                  @click="pick(s.id)"
                >
                  {{ s.title }}
                </button>
              </div>
            </nav>
          </aside>
          <div
            ref="scroller"
            class="flex-1 min-w-0 overflow-y-auto custom-scrollbar relative p-6 md:px-10 md:py-8"
          >
            <div
              v-if="preparing"
              class="absolute inset-0 flex flex-col items-center justify-center bg-white z-10 text-slate-400"
            >
              <i class="ph ph-spinner-gap animate-spin text-4xl mb-3" aria-hidden="true"></i>
              <p class="font-medium text-sm">{{ t("chat:modals.help.loading") }}</p>
            </div>
            <div ref="body" class="markdown-body aide-guide max-w-3xl mx-auto" @click="click"></div>
            <div
              v-if="placed && (previous || next)"
              class="max-w-3xl mx-auto mt-10 pt-4 border-t border-slate-100 flex justify-between gap-4 text-sm"
            >
              <button
                v-if="previous"
                type="button"
                class="min-w-0 flex items-center gap-1.5 text-slate-500 hover:text-slate-800 transition-colors"
                @click="pick(previous.id)"
              >
                <i class="ph ph-arrow-left shrink-0" aria-hidden="true"></i>
                <span class="truncate">{{ previous.title }}</span>
              </button>
              <span v-else></span>
              <button
                v-if="next"
                type="button"
                class="min-w-0 flex items-center gap-1.5 text-slate-500 hover:text-slate-800 transition-colors"
                @click="pick(next.id)"
              >
                <span class="truncate">{{ next.title }}</span>
                <i class="ph ph-arrow-right shrink-0" aria-hidden="true"></i>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Transition>
</template>
