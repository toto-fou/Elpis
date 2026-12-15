<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/studio/StudioPage.vue — Studio page: annotated capture of a desktop target, UIA tree, inspector, driving mini-chat, automation script editor, run and report. -->
<script setup lang="ts">
import { computed, ref, watch, watchEffect } from "vue";

import { useStudioDomain } from "../../features/studio/domain";
import { t } from "../../platform/i18n";
import TransitionMenu from "../common/TransitionMenu.vue";
import StudioContextMenu from "./StudioContextMenu.vue";
import StudioHoverFrame from "./StudioHoverFrame.vue";
import StudioInspector from "./StudioInspector.vue";

const sd = useStudioDomain();
const advanced = computed(() => sd.studioExpert);

const treeEl = ref<HTMLElement | null>(null);
let hoveredRows: Element[] = [];
/** Highlights the rows of the hovered element (except the selected one) by class, after each update: hovering does not re-render the page. */
function highlightRows([id, chosen]: readonly unknown[]): void {
  for (const l of hoveredRows) l.classList.remove("bg-amber-50");
  hoveredRows = [];
  if (id === null || id === undefined || id === chosen || !treeEl.value) return;
  hoveredRows = Array.from(treeEl.value.querySelectorAll(`[data-el-id="${CSS.escape(String(id))}"]`));
  for (const l of hoveredRows) l.classList.add("bg-amber-50");
}
watch(
  [() => sd.hoveredElementId, () => sd.selectedElementId, () => sd.studioTreeRows, treeEl],
  highlightRows,
  { flush: "post" },
);

const treeColumn = ref<HTMLElement | null>(null);
const rail = ref<HTMLElement | null>(null);
/** Tree and rail widths set on these two columns only: dragging a divider re-renders and restyles nothing else on the page. */
watchEffect(
  () => {
    if (treeColumn.value) treeColumn.value.style.width = sd.studioTreeWidth + "px";
    if (rail.value) rail.value.style.width = (sd.studioTab === "script" ? sd.autoRailWidth : 420) + "px";
  },
  { flush: "post" },
);

function bindScroll(el: unknown): void {
  sd.studioChatScrollEl = (el as HTMLElement | null) ?? null;
}
function bindModalInput(el: unknown): void {
  sd.textModalInput = (el as HTMLTextAreaElement | null) ?? null;
}
</script>

<template>
  <div
    v-if="sd.currentView === 'studio'"
    role="region"
    :aria-label="t('studio:page.region')"
    class="elpis-studio-page absolute inset-0 z-[45] bg-white flex flex-col"
  >
    <!-- == Header ================================================ -->
    <header class="h-16 shrink-0 flex items-center justify-between px-4 bg-white border-b border-slate-200">
      <div class="flex items-center gap-3 min-w-0">
        <button
          :title="t('studio:page.back')"
          class="w-9 h-9 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-700 flex items-center justify-center transition-colors shrink-0"
          @click="sd.closeStudio"
        >
          <i class="ph ph-arrow-left text-lg"></i>
        </button>
        <i class="ph ph-bounding-box text-blue-500 text-2xl shrink-0"></i>
        <div class="min-w-0">
          <h2 class="font-bold text-base text-slate-900 tracking-tight leading-tight">
            {{ t("studio:page.title") }}
          </h2>
        </div>
        <!-- Stage tool (Inspect / Area / Drag): placed HERE, next to the title, rather than overlaid on -->
        <template v-if="sd.studioFrame.imageUrl && advanced">
          <div class="w-px h-5 bg-slate-200 shrink-0"></div>
          <div
            class="flex items-center h-8 rounded-md border border-slate-200 bg-white overflow-hidden text-xs shrink-0"
          >
            <button
              :title="t('studio:page.mode_inspect_hint')"
              class="px-2.5 h-full flex items-center gap-1 transition-colors"
              :class="
                sd.studioStageMode === 'inspect'
                  ? 'bg-blue-50 text-blue-700 font-medium'
                  : 'text-slate-500 hover:bg-slate-50'
              "
              @click="sd.studioStageMode = 'inspect'"
            >
              <i class="ph ph-cursor"></i> {{ t("studio:page.mode_inspect") }}
            </button>
            <button
              :title="t('studio:page.mode_area_hint')"
              class="px-2.5 h-full flex items-center gap-1 transition-colors border-l border-slate-200"
              :class="
                sd.studioStageMode === 'select'
                  ? 'bg-blue-50 text-blue-700 font-medium'
                  : 'text-slate-500 hover:bg-slate-50'
              "
              @click="sd.studioStageMode = 'select'"
            >
              <i class="ph ph-bounding-box"></i> {{ t("studio:page.mode_area") }}
            </button>
            <button
              :title="t('studio:page.mode_drag_hint')"
              class="px-2.5 h-full flex items-center gap-1 transition-colors border-l border-slate-200"
              :class="
                sd.studioStageMode === 'drag'
                  ? 'bg-blue-50 text-blue-700 font-medium'
                  : 'text-slate-500 hover:bg-slate-50'
              "
              @click="sd.studioStageMode = 'drag'"
            >
              <i class="ph ph-arrows-out-cardinal"></i> {{ t("studio:page.mode_drag") }}
            </button>
          </div>
          <!-- Layers: show only the front layer, the 2nd…, and limit the depth in the window -->
          <div class="relative shrink-0">
            <button
              :title="t('studio:page.layers_hint')"
              class="h-8 px-2.5 rounded-md border text-xs flex items-center gap-1.5 transition-colors"
              :class="
                sd.studioLayerActive
                  ? 'border-blue-300 bg-blue-50 text-blue-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              "
              @click="sd.toggleStudioLayers()"
            >
              <i class="ph ph-stack"></i> {{ t("studio:page.layers") }}
              <span v-if="sd.studioLayerActive" class="text-xs px-1 rounded bg-blue-100 text-blue-700"
                >{{ sd.studioLayerFiltered.length }}/{{ sd.studioElements.length }}</span
              >
            </button>
            <div
              v-if="sd.studioLayersOpen"
              class="fixed inset-0 z-[54]"
              @click="sd.studioLayersOpen = false"
            ></div>
            <TransitionMenu>
              <div
                v-if="sd.studioLayersOpen"
                class="menu-ancre-gauche absolute left-0 top-full mt-1 z-[55] w-72 bg-white rounded-lg shadow-xl border border-slate-200 p-2 text-left"
              >
                <div class="flex items-center justify-between mb-1">
                  <span class="text-xs font-semibold text-slate-700 flex items-center gap-1.5"
                    ><i class="ph ph-stack"></i> {{ t("studio:page.layers_title") }}</span
                  >
                  <button class="text-xs text-blue-600 hover:underline" @click="sd.showAllLayers()">
                    {{ t("studio:page.show_all") }}
                  </button>
                </div>
                <p v-if="!sd.studioLayers.length" class="text-xs text-slate-400 py-1">
                  {{ t("studio:page.no_windows") }}
                </p>
                <div
                  v-for="l in sd.studioLayers"
                  :key="l.index"
                  class="flex items-center gap-1.5 rounded-md px-1 py-1 hover:bg-slate-50"
                >
                  <button
                    :title="t(sd.isLayerOn(l.index) ? 'studio:page.layer_hide' : 'studio:page.layer_show')"
                    class="w-4 h-4 rounded border flex items-center justify-center shrink-0"
                    :class="
                      sd.isLayerOn(l.index)
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'border-slate-300 bg-white text-transparent'
                    "
                    @click="sd.toggleLayer(l.index)"
                  >
                    <i class="ph ph-check text-xs"></i>
                  </button>
                  <button
                    class="flex-1 min-w-0 text-left text-xs truncate"
                    :class="sd.isLayerOn(l.index) ? 'text-slate-700' : 'text-slate-400'"
                    :title="t('studio:page.layer_solo_title', { label: l.label || '' })"
                    @click="sd.soloLayer(l.index)"
                  >
                    {{ sd.layerLabel(l) }}
                  </button>
                  <span class="text-xs text-slate-400 shrink-0">{{ l.count }}</span>
                  <button
                    :title="t('studio:page.layer_solo_hint')"
                    class="text-xs px-1 rounded text-slate-400 hover:text-blue-600 hover:bg-blue-50 shrink-0"
                    @click="sd.soloLayer(l.index)"
                  >
                    {{ t("studio:page.solo") }}
                  </button>
                </div>
                <div class="mt-2 pt-2 border-t border-slate-100 flex items-center gap-1 text-xs">
                  <span class="text-slate-500 mr-1" :title="t('studio:page.depth_hint')">{{
                    t("studio:page.depth")
                  }}</span>
                  <button
                    v-for="d in [0, 1, 2, 3, 4]"
                    :key="d"
                    class="px-1.5 h-5 rounded border"
                    :class="
                      sd.studioDepthMax === d
                        ? 'border-blue-300 bg-blue-50 text-blue-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    "
                    @click="sd.setDepthMax(d)"
                  >
                    {{ d === 0 ? t("studio:page.depth_all") : "≤ " + d }}
                  </button>
                </div>
              </div>
            </TransitionMenu>
          </div>
        </template>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <div
          role="group"
          :aria-label="t('studio:page.level_label')"
          class="flex items-center h-8 rounded-md border border-slate-200 bg-white overflow-hidden text-xs shrink-0"
        >
          <button
            type="button"
            :title="t('studio:page.level_simple_hint')"
            :aria-pressed="!sd.studioExpert"
            class="px-2.5 h-full transition-colors"
            :class="
              !sd.studioExpert ? 'bg-blue-50 text-blue-700 font-medium' : 'text-slate-600 hover:bg-slate-50'
            "
            @click="sd.setStudioExpert(false)"
          >
            {{ t("studio:page.level_simple") }}
          </button>
          <button
            type="button"
            :title="t('studio:page.level_expert_hint')"
            :aria-pressed="sd.studioExpert"
            class="px-2.5 h-full border-l border-slate-200 transition-colors"
            :class="
              sd.studioExpert ? 'bg-blue-50 text-blue-700 font-medium' : 'text-slate-600 hover:bg-slate-50'
            "
            @click="sd.setStudioExpert(true)"
          >
            {{ t("studio:page.level_expert") }}
          </button>
        </div>
        <span v-if="sd.studioLive" class="flex items-center gap-1 text-xs font-medium text-blue-600 mr-1">
          <span class="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse"></span> {{ t("studio:page.live") }}
        </span>
        <select
          v-model="sd.selectedTarget"
          :title="t('studio:page.target_machine')"
          class="text-xs px-2 h-8 rounded-md border border-slate-200 bg-white outline-none focus:ring-1 focus:ring-blue-500 max-w-[180px]"
        >
          <option value="" disabled>{{ t("studio:page.pick_target") }}</option>
          <option v-for="tg in sd.studioTargets" :key="tg.name" :value="tg.name">
            {{ tg.name }} ({{ tg.os }})
          </option>
        </select>
        <!-- Split button: main action "Capture" (constant text) + dropdown arrow (Read / Clear) -->
        <div class="relative">
          <div class="flex items-center h-8 rounded-md overflow-hidden shadow-sm">
            <button
              :disabled="sd.studioCapturing || !sd.selectedTarget"
              :title="t('studio:page.capture_hint')"
              class="text-xs pl-3 pr-2.5 h-full bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors flex items-center gap-1.5"
              @click="sd.captureAndAnnotate"
            >
              <i class="ph" :class="sd.studioCapturing ? 'ph-spinner animate-spin' : 'ph-scan'"></i>
              {{ t("studio:page.capture") }}
            </button>
            <button
              :disabled="!sd.selectedTarget"
              :title="t('studio:page.more_actions')"
              class="px-1.5 h-full bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 border-l border-blue-500/50 transition-colors flex items-center"
              :class="sd.studioActionsOpen ? 'bg-blue-700' : ''"
              @click="sd.toggleStudioActions()"
            >
              <i class="ph ph-caret-down text-xs"></i>
            </button>
          </div>
          <div
            v-if="sd.studioActionsOpen"
            class="fixed inset-0 z-[54]"
            @click="sd.studioActionsOpen = false"
          ></div>
          <TransitionMenu>
            <div
              v-if="sd.studioActionsOpen"
              class="menu-ancre-droite absolute right-0 top-full mt-1 z-[55] w-44 bg-white rounded-lg shadow-xl border border-slate-200 p-1 text-left"
            >
              <button
                :disabled="sd.studioReading || !sd.selectedTarget"
                :title="t('studio:page.read_hint')"
                class="w-full text-left px-2 py-1.5 rounded-md text-xs flex items-center gap-2 text-slate-600 hover:bg-slate-50 disabled:opacity-50 transition-colors"
                @click="sd.studioActionRead()"
              >
                <i class="ph" :class="sd.studioReading ? 'ph-spinner animate-spin' : 'ph-text-aa'"></i>
                {{ t("studio:page.read_ocr") }}
              </button>
              <button
                :disabled="!sd.studioFrame.imageUrl && !sd.studioError"
                :title="t('studio:page.clear_hint')"
                class="w-full text-left px-2 py-1.5 rounded-md text-xs flex items-center gap-2 text-slate-600 hover:bg-slate-50 disabled:opacity-40 transition-colors"
                @click="sd.studioActionClear()"
              >
                <i class="ph ph-broom"></i> {{ t("studio:page.clear") }}
              </button>
            </div>
          </TransitionMenu>
        </div>
        <!-- Studio settings: selection of captured/driven screen(s) -->
        <div class="relative">
          <button
            :title="t('studio:page.settings_hint')"
            :aria-label="t('studio:page.settings_label')"
            class="h-8 w-8 rounded-md border transition-colors flex items-center justify-center shrink-0"
            :class="
              sd.studioSettingsOpen
                ? 'border-blue-300 bg-blue-50 text-blue-700'
                : 'border-slate-200 text-slate-600 hover:bg-slate-100'
            "
            @click="sd.toggleStudioSettings()"
          >
            <i class="ph ph-gear text-sm"></i>
          </button>
          <div
            v-if="sd.studioSettingsOpen"
            class="fixed inset-0 z-[54]"
            @click="sd.studioSettingsOpen = false"
          ></div>
          <TransitionMenu>
            <div
              v-if="sd.studioSettingsOpen"
              class="menu-ancre-droite absolute right-0 top-full mt-1 z-[55] w-72 bg-white rounded-lg shadow-xl border border-slate-200 p-3 text-left"
            >
              <!-- Capture mode: REAL toggle (switch) -->
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-semibold text-slate-700 flex items-center gap-1.5"
                  ><i class="ph ph-eye"></i> {{ t("studio:page.vision_annotate") }}</span
                >
                <button
                  type="button"
                  role="switch"
                  :aria-checked="!sd.studioRaw"
                  :title="t(sd.studioRaw ? 'studio:page.vision_off_hint' : 'studio:page.vision_on_hint')"
                  class="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1"
                  :class="!sd.studioRaw ? 'bg-blue-600' : 'bg-slate-300'"
                  @click="sd.studioRaw = !sd.studioRaw"
                >
                  <span
                    class="inline-block h-4 w-4 rounded-full bg-white shadow transform transition-transform"
                    :class="!sd.studioRaw ? 'translate-x-[18px]' : 'translate-x-0.5'"
                  ></span>
                </button>
              </div>
              <p class="text-xs text-slate-400 mt-1 mb-3 leading-snug">
                {{ t("studio:page.vision_help") }}
              </p>
              <!-- Annotation query: empty = detect everything; Enter = capture -->
              <div class="text-xs font-semibold text-slate-700 mb-1.5 flex items-center gap-1.5">
                <i class="ph ph-magnifying-glass"></i> {{ t("studio:page.what_annotate") }}
              </div>
              <input
                v-model="sd.studioPrompt"
                type="text"
                :placeholder="t('studio:page.query_placeholder')"
                class="w-full text-xs px-2.5 py-1.5 rounded-md border border-slate-200 outline-none focus:ring-1 focus:ring-blue-500 mb-3"
                @keydown.enter="sd.captureAndAnnotate"
              />
              <!-- Screen -->
              <div class="text-xs font-semibold text-slate-700 mb-1.5 flex items-center gap-1.5">
                <i class="ph ph-monitor"></i> {{ t("studio:page.screen_title") }}
              </div>
              <p v-if="!sd.selectedTarget" class="text-xs text-slate-400">
                {{ t("studio:page.pick_first") }}
              </p>
              <p v-else-if="!sd.studioMonitors.length" class="text-xs text-slate-400">
                {{ t("studio:page.no_screen") }}
              </p>
              <div v-else class="space-y-1">
                <button
                  v-for="m in sd.studioMonitors"
                  :key="m.index"
                  class="w-full text-left px-2 py-1.5 rounded-md border text-xs flex items-center gap-2 transition-colors"
                  :class="
                    sd.studioMonitor === m.index
                      ? 'border-blue-400 bg-blue-50 text-blue-700'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  "
                  @click="sd.selectMonitor(m.index)"
                >
                  <i class="ph shrink-0" :class="m.index === 0 ? 'ph-squares-four' : 'ph-monitor'"></i>
                  <span class="flex-1 truncate">{{ m.label }}</span>
                  <span class="text-xs text-slate-400 shrink-0">{{ m.width }}×{{ m.height }}</span>
                  <i v-if="sd.studioMonitor === m.index" class="ph ph-check text-blue-600 shrink-0"></i>
                </button>
              </div>
              <p class="text-xs text-slate-400 mt-2 leading-snug">
                {{ t("studio:page.screen_help") }}
              </p>
            </div>
          </TransitionMenu>
        </div>
      </div>
    </header>

    <!-- == Body: stage | tabbed rail ============================= -->
    <div class="flex-1 flex min-h-0">
      <!-- STAGE -->
      <div class="flex-1 flex flex-col min-h-0 bg-slate-50">
        <!-- Empty state -->
        <div
          v-if="!sd.studioFrame.imageUrl"
          class="flex-1 flex flex-col items-center justify-center text-center px-6"
        >
          <i class="ph ph-monitor text-slate-300 text-4xl block mb-3"></i>
          <p class="text-sm font-medium text-slate-600 mb-1">
            {{ t("studio:page.empty_title") }}
          </p>
          <p v-if="sd.studioTargets.length === 0" class="text-sm text-slate-500 max-w-md">
            <i18next :translation="t('studio:page.no_targets')">
              <template #where>
                <span class="font-medium text-slate-600">{{ t("studio:page.no_targets_where") }}</span>
              </template>
            </i18next>
          </p>
          <ol v-else-if="!advanced" class="text-sm text-slate-600 text-left space-y-1.5 mt-1">
            <li>
              <span class="font-semibold text-blue-700">{{ "1." }}</span> {{ t("studio:page.step_pick") }}
            </li>
            <li>
              <span class="font-semibold text-blue-700">{{ "2." }}</span> {{ t("studio:page.step_capture") }}
            </li>
            <li>
              <span class="font-semibold text-blue-700">{{ "3." }}</span>
              <i18next :translation="t('studio:page.step_assistant_script')">
                <template #assistant>
                  <span class="font-medium">{{ t("studio:page.tab_assistant") }}</span>
                </template>
                <template #script>
                  <span class="font-medium">{{ t("studio:page.tab_script") }}</span>
                </template>
              </i18next>
            </li>
          </ol>
          <template v-else>
            <p class="text-sm text-slate-500">{{ t("studio:page.empty_pick_capture") }}</p>
            <p class="text-sm text-slate-500">
              <i18next :translation="t('studio:page.empty_assistant')">
                <template #assistant>
                  <span class="font-medium text-slate-600">{{ t("studio:page.tab_assistant") }}</span>
                </template>
              </i18next>
            </p>
          </template>
          <p v-if="sd.studioError" class="mt-3 text-xs text-red-500">{{ sd.studioError }}</p>
        </div>

        <!-- Annotated frame. The SVG FILLS the stage and 'meet' fits the whole screenshot inside it -->
        <div v-else class="relative flex-1 min-h-0 flex items-center justify-center p-4 overflow-hidden">
          <!-- Stage tool (Inspect / Area / Drag) moved to the header, next to the title -->
          <svg
            v-bind="{
              viewBox: '0 0 ' + (sd.studioFrame.imgW || 1) + ' ' + (sd.studioFrame.imgH || 1),
              preserveAspectRatio: 'xMidYMid meet',
            }"
            class="w-full h-full"
            :style="{
              display: 'block',
              touchAction: 'none',
              cursor:
                sd.studioStageMode === 'select' || sd.studioStageMode === 'drag' || sd.studioDragFrom
                  ? 'crosshair'
                  : 'default',
            }"
            @pointerdown="sd.selStart($event)"
            @pointermove="sd.selMove($event)"
            @pointerup="sd.selEnd($event)"
            @contextmenu.prevent="sd.openStudioCtx($event)"
          >
            <image
              :href="sd.studioFrame.imageUrl"
              x="0"
              y="0"
              :width="sd.studioFrame.imgW || 1"
              :height="sd.studioFrame.imgH || 1"
              @load="sd.onStageImgLoad($event)"
            />
            <!-- Element boxes: ONLY in Inspect mode -->
            <g v-if="sd.studioStageMode === 'inspect'">
              <!-- Hover is not read here: each box only redraws on selection or on a new frame -->
              <g
                v-for="el in sd.studioOverlayElements"
                :key="el.id"
                v-memo="[el, el.id === sd.selectedElementId, sd.studioFrame]"
              >
                <!-- Large frames (window/container): NOT drawn permanently + pointer-events:none → they do not block -->
                <rect
                  :x="el.box[0]"
                  :y="el.box[1]"
                  :width="el.box[2] - el.box[0]"
                  :height="el.box[3] - el.box[1]"
                  :fill="sd.isContainerBox(el) ? 'none' : 'transparent'"
                  :stroke="
                    el.id === sd.selectedElementId
                      ? 'var(--accent)'
                      : sd.isContainerBox(el)
                        ? 'none'
                        : 'var(--accent-300)'
                  "
                  :stroke-width="el.id === sd.selectedElementId ? 4 : 2"
                  vector-effect="non-scaling-stroke"
                  :style="{
                    pointerEvents: sd.isContainerBox(el) ? 'none' : 'auto',
                    cursor: 'pointer',
                  }"
                  @mouseenter="sd.highlightElement(el.id)"
                  @mouseleave="sd.clearHighlight()"
                  @click.stop="sd.onBoxClick(el, $event)"
                >
                  <title>
                    {{
                      t("studio:page.box_title", {
                        label:
                          sd.elementDisplay(el) +
                          (el.role ? " · " + el.role : "") +
                          (el.auto_id ? " · #" + el.auto_id : ""),
                      })
                    }}
                  </title>
                </rect>
              </g>
              <StudioHoverFrame />
            </g>
            <!-- Area selection (rubber-band) -->
            <rect
              v-if="sd.studioSel"
              :x="Math.min(sd.studioSel.x1, sd.studioSel.x2)"
              :y="Math.min(sd.studioSel.y1, sd.studioSel.y2)"
              :width="Math.abs(sd.studioSel.x2 - sd.studioSel.x1)"
              :height="Math.abs(sd.studioSel.y2 - sd.studioSel.y1)"
              fill="rgba(37,99,235,0.12)"
              stroke="#2563eb"
              stroke-dasharray="6"
              vector-effect="non-scaling-stroke"
              style="pointer-events: none"
            ></rect>
            <!-- Drag-and-drop trace (source → target) -->
            <g v-if="sd.studioDrag" style="pointer-events: none">
              <line
                :x1="sd.studioDrag.x1"
                :y1="sd.studioDrag.y1"
                :x2="sd.studioDrag.x2"
                :y2="sd.studioDrag.y2"
                stroke="#7c3aed"
                stroke-width="3"
                stroke-dasharray="7"
                vector-effect="non-scaling-stroke"
              ></line>
              <circle
                :cx="sd.studioDrag.x1"
                :cy="sd.studioDrag.y1"
                r="6"
                fill="#7c3aed"
                vector-effect="non-scaling-stroke"
              ></circle>
              <circle
                :cx="sd.studioDrag.x2"
                :cy="sd.studioDrag.y2"
                r="9"
                fill="rgba(124,58,237,0.35)"
                stroke="#7c3aed"
                stroke-width="2"
                vector-effect="non-scaling-stroke"
              ></circle>
            </g>
          </svg>
          <!-- Inspector: the element under the pointer (the deepest), its ancestor chain -->
          <StudioInspector />
          <!-- "Armed" banner: right click → Drag from here → waiting for the destination. -->
          <div
            v-if="sd.studioDragFrom"
            class="absolute top-2 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1.5 rounded-full bg-blue-600 text-white text-xs shadow-lg"
          >
            <i class="ph ph-arrows-out-cardinal"></i>
            {{ t("studio:page.drag_destination") }}
            <button class="ml-1 underline/30 hover:underline" @click="sd.cancelStudioDrag()">
              {{ t("studio:page.cancel_esc") }}
            </button>
          </div>
        </div>
      </div>

      <!-- TREE AS A COLUMN: next to the image and the code (full code environment) -->
      <div
        v-if="advanced && sd.studioTreeDock && sd.studioFrame.imageUrl"
        ref="treeColumn"
        class="relative shrink-0 border-l border-slate-200 flex flex-col min-h-0 bg-white"
      >
        <!-- Handle: dragging left widens the tree; double-click = default. -->
        <div
          :title="t('studio:page.tree_resize_hint')"
          class="absolute -left-1 top-0 bottom-0 w-2 cursor-col-resize z-10 hover:bg-blue-400/40 transition-colors"
          @pointerdown="sd.studioTreeDockDragStart($event)"
          @dblclick="sd.studioTreeDockReset()"
        ></div>
        <!-- Column header -->
        <div class="h-11 shrink-0 flex items-center gap-1.5 px-3 border-b border-slate-200">
          <i class="ph ph-tree-structure text-slate-500 shrink-0"></i>
          <span class="text-xs font-semibold text-slate-600">{{ t("studio:page.tree") }}</span>
          <span v-if="sd.studioElements.length" class="text-xs text-slate-400 shrink-0"
            >{{ sd.studioLayerActive ? sd.studioLayerFiltered.length + "/" : ""
            }}{{ sd.studioElements.length }}</span
          >
          <button
            :title="t('studio:page.tree_hide')"
            class="ml-auto w-6 h-6 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-700 flex items-center justify-center shrink-0"
            @click="sd.toggleStudioTreeDock()"
          >
            <i class="ph ph-sidebar-simple"></i>
          </button>
        </div>
        <!-- search + fold/unfold -->
        <div class="px-2 py-1.5 border-b border-slate-100 shrink-0 flex items-center gap-1.5">
          <div class="relative flex-1">
            <i
              class="ph ph-magnifying-glass absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 text-xs pointer-events-none"
            ></i>
            <input
              v-model="sd.studioFilter"
              type="text"
              :placeholder="t('studio:page.tree_filter')"
              class="w-full text-xs pl-6 pr-2 py-1.5 rounded-md border border-slate-200 outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>
          <button
            :title="t('studio:page.collapse_all')"
            class="text-slate-400 hover:text-slate-700 p-1 shrink-0"
            @click="sd.collapseAllTree()"
          >
            <i class="ph ph-arrows-in-line-vertical"></i>
          </button>
          <button
            :title="t('studio:page.expand_all')"
            class="text-slate-400 hover:text-slate-700 p-1 shrink-0"
            @click="sd.expandAllTree()"
          >
            <i class="ph ph-arrows-out-line-vertical"></i>
          </button>
          <span
            v-if="sd.studioFrame.treeCapped"
            class="text-xs font-semibold px-1 rounded bg-amber-100 text-amber-700 shrink-0"
            :title="t('studio:page.tree_capped_hint', { nodes: sd.studioFrame.treeNodes })"
            >{{ t("studio:page.truncated") }}</span
          >
          <button
            v-if="sd.studioElements.length"
            :title="t('studio:page.audit_hint')"
            class="text-xs px-1.5 py-0.5 rounded border shrink-0 flex items-center gap-1"
            :class="
              sd.studioAuditOpen
                ? 'border-blue-300 bg-blue-50 text-blue-700'
                : sd.studioAuditResume.unnamed
                  ? 'border-amber-200 bg-amber-50 text-amber-700'
                  : 'border-slate-200 text-slate-500 hover:bg-slate-50'
            "
            @click="sd.toggleStudioAudit()"
          >
            <i class="ph ph-warning-circle"></i> {{ t("studio:page.audit") }}
            <span v-if="sd.studioAuditResume.rows">{{ sd.studioAuditResume.rows }}</span>
          </button>
        </div>
        <!-- A11y audit: what the app should name to be automatable without a path -->
        <div
          v-if="sd.studioAuditOpen"
          class="border-b border-slate-200 bg-amber-50/40 shrink-0 max-h-56 overflow-y-auto custom-scrollbar elpis-studio-audit"
        >
          <div class="px-2.5 py-1.5 flex items-center gap-2 text-xs">
            <span class="text-slate-700">
              <i18next
                :translation="t('studio:page.audit_summary', { interactive: sd.studioAudit.interactive })"
              >
                <template #rows>
                  <b>{{ sd.studioAudit.rows.length }}</b>
                </template>
              </i18next>
            </span>
            <span class="text-xs text-slate-400 truncate">{{ t("studio:page.audit_note") }}</span>
            <button
              :disabled="!sd.studioAudit.rows.length"
              :title="t('studio:page.export_csv')"
              class="ml-auto text-xs px-1.5 py-0.5 rounded border border-slate-200 text-slate-600 hover:bg-white disabled:opacity-40 shrink-0"
              @click="sd.exportStudioAudit()"
            >
              <i class="ph ph-download-simple"></i> {{ t("studio:page.csv") }}
            </button>
          </div>
          <div v-if="!sd.studioAudit.rows.length" class="px-2.5 pb-2 text-xs text-emerald-700">
            {{ t("studio:page.audit_ok") }}
          </div>
          <div
            v-for="r in sd.studioAudit.rows"
            :key="r.id"
            class="px-2.5 py-1 text-xs flex items-center gap-2 cursor-pointer hover:bg-white/80 border-t border-amber-100/60"
            :class="r.id === sd.selectedElementId ? 'bg-blue-50' : ''"
            @click="sd.selectStudioElement(r.id, true)"
          >
            <i class="ph shrink-0 text-slate-400" :class="sd.roleIcon(r.role)"></i>
            <span class="text-slate-700 shrink-0">{{ r.role }}</span>
            <span class="text-xs px-1 rounded bg-amber-100 text-amber-800 shrink-0">{{
              t("studio:page.audit_missing", { what: r.missing })
            }}</span>
            <span
              v-if="r.volatile"
              :title="t('studio:page.volatile_hint')"
              class="text-xs px-1 rounded bg-rose-100 text-rose-700 shrink-0"
              >{{ t("studio:page.volatile") }}</span
            >
            <span v-if="r.near" class="text-slate-500 truncate">{{
              t("studio:page.audit_near", { name: r.near })
            }}</span>
            <code class="ml-auto font-mono text-xs text-slate-400 truncate max-w-[45%]" :title="r.path">{{
              r.path
            }}</code>
          </div>
        </div>
        <div ref="treeEl" class="flex-1 overflow-y-auto p-1 custom-scrollbar">
          <div v-if="sd.studioElements.length === 0" class="text-center py-10 px-4">
            <i class="ph ph-tree-structure text-slate-300 text-2xl block mb-2"></i>
            <p v-if="!sd.studioFrame.imageUrl" class="text-xs text-slate-400">
              {{ t("studio:page.tree_capture_first") }}
            </p>
            <p v-else class="text-xs text-slate-400">
              {{ t("studio:page.tree_none_exposed") }}<br />
              <i18next :translation="t('studio:page.tree_check_agent')">
                <template #vision>
                  <span class="font-medium text-slate-600">{{ t("studio:page.tree_vision_mode") }}</span>
                </template>
              </i18next>
            </p>
          </div>
          <div
            v-if="sd.studioElements.length && sd.studioTreeRows.length === 0"
            class="text-center py-6 px-4 text-xs text-slate-400"
          >
            {{ t("studio:page.tree_no_match") }}
          </div>
          <!-- Hover set by highlightRows, outside rendering: each row only redraws on selection or on a new frame -->
          <div
            v-for="row in sd.studioTreeRows"
            :key="row.el.id"
            v-memo="[row, row.el.id === sd.selectedElementId]"
            :data-el-id="row.el.id"
            class="flex items-center gap-1 pr-1.5 py-1 rounded-md cursor-pointer transition-colors"
            :class="row.el.id === sd.selectedElementId ? 'bg-blue-50 ring-1 ring-blue-200' : ''"
            :style="{ paddingLeft: 4 + row.depth * 12 + 'px' }"
            @mouseenter="sd.highlightElement(row.el.id)"
            @mouseleave="sd.clearHighlight()"
            @click="sd.selectStudioElement(row.el.id)"
            @contextmenu.prevent="sd.openNodeCtx($event, row.el)"
          >
            <button
              v-if="row.hasChildren"
              class="text-slate-400 hover:text-slate-700 shrink-0 w-4 leading-none"
              @click.stop="sd.toggleTreeCollapse(row.el.id)"
            >
              <i class="ph text-xs" :class="row.collapsed ? 'ph-caret-right' : 'ph-caret-down'"></i>
            </button>
            <span v-else class="w-4 shrink-0"></span>
            <i class="ph shrink-0 text-slate-400 text-xs" :class="sd.roleIcon(row.el.role)"></i>
            <span
              class="text-xs truncate flex-1"
              :class="sd.elementName(row.el) ? 'text-slate-700' : 'text-slate-400 italic'"
              >{{ sd.elementDisplay(row.el) }}</span
            >
            <span
              v-if="row.el.auto_id"
              class="text-xs font-mono text-blue-500 bg-blue-50 px-1 rounded shrink-0 max-w-[84px] truncate"
              :title="t('studio:page.auto_id_title', { id: row.el.auto_id })"
              >{{ row.el.auto_id }}</span
            >
            <i
              v-if="row.el.states && row.el.states.includes('focused')"
              class="ph ph-keyboard text-emerald-500 text-xs shrink-0"
              :title="t('studio:page.keyboard_focus')"
            ></i>
          </div>
        </div>
        <!-- SELECTED element → actions (UIA-first via auto_id) -->
        <div v-if="sd.selectedElement" class="border-t border-slate-200 shrink-0 px-2.5 py-2 bg-slate-50/70">
          <div class="text-xs mb-1.5 flex items-center gap-1 min-w-0">
            <i class="ph shrink-0 text-slate-400" :class="sd.roleIcon(sd.selectedElement.role)"></i>
            <span class="font-medium text-slate-700 truncate">{{
              sd.elementDisplay(sd.selectedElement)
            }}</span>
            <span v-if="sd.selectedElement.role" class="text-xs text-slate-400 shrink-0"
              >· {{ sd.selectedElement.role }}</span
            >
            <span v-if="sd.selectedElement.auto_id" class="text-xs font-mono text-blue-500 truncate shrink-0"
              >#{{ sd.selectedElement.auto_id }}</span
            >
          </div>
          <div class="flex flex-wrap gap-1">
            <button
              class="text-xs px-2 py-1 rounded-md border border-slate-200 text-slate-700 hover:bg-white hover:border-blue-300 flex items-center gap-1"
              @click="sd.actOnElement(sd.selectedElement, 'click')"
            >
              <i class="ph ph-cursor-click text-xs"></i> {{ t("studio:page.act_click") }}
            </button>
            <button
              class="text-xs px-2 py-1 rounded-md border border-slate-200 text-slate-700 hover:bg-white hover:border-blue-300"
              @click="sd.actOnElement(sd.selectedElement, 'double_click')"
            >
              {{ t("studio:page.act_double") }}
            </button>
            <button
              class="text-xs px-2 py-1 rounded-md border border-slate-200 text-slate-700 hover:bg-white hover:border-blue-300"
              @click="sd.actOnElement(sd.selectedElement, 'right_click')"
            >
              {{ t("studio:page.act_right") }}
            </button>
          </div>
        </div>
        <!-- Text read (OCR) -->
        <div v-if="sd.studioText" class="border-t border-slate-200 shrink-0 max-h-[40%] flex flex-col">
          <div class="px-4 h-9 flex items-center justify-between border-b border-slate-100 shrink-0">
            <span class="text-xs font-semibold text-blue-700 flex items-center gap-1.5"
              ><i class="ph ph-text-aa"></i> {{ t("studio:page.text_read") }}</span
            >
            <span class="text-xs text-slate-400 truncate max-w-[140px]" :title="sd.studioText.region">{{
              sd.studioText.region
            }}</span>
          </div>
          <pre
            class="flex-1 overflow-auto p-3 text-xs leading-snug text-slate-700 whitespace-pre-wrap break-words font-mono custom-scrollbar"
            >{{ sd.studioText.text }}</pre>
        </div>
        <div
          class="px-3 py-2 border-t border-slate-100 text-xs text-slate-500 shrink-0 truncate"
          :title="t('studio:page.actions_hint')"
        >
          {{ t("studio:page.right_click_all") }}
        </div>
      </div>
      <!-- Tree folded: thin strip to reopen it -->
      <div
        v-else-if="advanced && sd.studioFrame.imageUrl"
        :title="t('studio:page.tree_show')"
        class="shrink-0 w-7 border-l border-slate-200 bg-slate-50/60 hover:bg-slate-100 cursor-pointer flex flex-col items-center pt-2 gap-1"
        @click="sd.toggleStudioTreeDock()"
      >
        <i class="ph ph-tree-structure text-slate-400"></i>
        <span v-if="sd.studioElements.length" class="text-xs font-semibold text-slate-400">{{
          sd.studioElements.length
        }}</span>
      </div>

      <!-- TABBED RAIL -->
      <div ref="rail" class="relative shrink-0 border-l border-slate-200 flex flex-col min-h-0">
        <!-- Handle: the Script section stretches to the left (drag), double-click = default width -->
        <div
          v-if="sd.studioTab === 'script'"
          :title="t('studio:page.rail_resize_hint')"
          class="absolute -left-1 top-0 bottom-0 w-2 cursor-col-resize z-10 hover:bg-blue-400/40 transition-colors"
          @pointerdown="sd.autoRailDragStart($event)"
          @dblclick="sd.autoRailReset()"
        ></div>
        <!-- Tab bar — 3 flat tabs -->
        <div class="h-11 shrink-0 flex items-stretch border-b border-slate-200 text-xs font-semibold">
          <button
            class="flex-1 min-w-0 flex items-center justify-center gap-1 px-1 transition-colors"
            :class="
              sd.studioTab === 'assistant'
                ? 'text-blue-700 border-b-2 border-blue-600 bg-blue-50/40'
                : 'text-slate-500 hover:text-slate-700 hover:bg-slate-50'
            "
            @click="sd.studioTab = 'assistant'"
          >
            <i class="ph ph-chat-circle-dots shrink-0"></i>
            <span class="truncate">{{ t("studio:page.tab_assistant") }}</span>
          </button>
          <button
            class="flex-1 min-w-0 flex items-center justify-center gap-1 px-1 transition-colors"
            :class="
              sd.studioTab === 'script'
                ? 'text-blue-700 border-b-2 border-blue-600 bg-blue-50/40'
                : 'text-slate-500 hover:text-slate-700 hover:bg-slate-50'
            "
            @click="
              sd.studioTab = 'script';
              sd.autoRefreshList();
            "
          >
            <i class="ph ph-code shrink-0"></i>
            <span class="truncate">{{ t("studio:page.tab_script") }}</span>
            <span v-if="sd.autoLineCount" class="text-xs text-slate-400 shrink-0">{{
              sd.autoLineCount
            }}</span>
          </button>
        </div>

        <!-- TAB: Assistant (mini-chat) -->
        <div v-show="sd.studioTab === 'assistant'" class="flex-1 flex flex-col min-h-0">
          <!-- (pass 6, F17) ref + @scroll: stick-to-bottom of the mini-chat -->
          <div
            :ref="bindScroll"
            class="flex-1 overflow-y-auto p-3 space-y-3 custom-scrollbar"
            @scroll="sd.onStudioChatScroll"
          >
            <div v-if="sd.studioChatMessages.length === 0" class="text-center py-10 px-4">
              <i class="ph ph-cursor-click text-slate-300 text-2xl block mb-2"></i>
              <p class="text-xs text-slate-400">
                {{ t("studio:page.chat_empty") }}
              </p>
            </div>
            <div
              v-for="(m, mi) in sd.studioChatMessages"
              :key="mi"
              class="flex"
              :class="m.role === 'user' ? 'justify-end' : 'justify-start'"
            >
              <div
                class="max-w-[85%] rounded-lg px-3 py-2 text-sm break-words"
                :class="m.role === 'user' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-800'"
              >
                <!-- desktop action chips -->
                <div v-if="m.steps && m.steps.length" class="flex flex-wrap gap-1 mb-1">
                  <span
                    v-for="(s, si) in m.steps"
                    :key="si"
                    class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium"
                    :class="
                      s.status === 'error'
                        ? 'bg-red-100 text-red-600'
                        : s.status === 'running'
                          ? 'bg-amber-100 text-amber-700'
                          : 'bg-emerald-100 text-emerald-700'
                    "
                  >
                    <i
                      class="ph"
                      :class="
                        s.status === 'running'
                          ? 'ph-spinner animate-spin'
                          : s.status === 'error'
                            ? 'ph-x'
                            : 'ph-check'
                      "
                    ></i>
                    {{ s.name }}
                  </span>
                </div>
                <span v-if="m.content" class="whitespace-pre-wrap">{{ m.content }}</span>
                <span
                  v-else-if="m.streaming"
                  class="elpis-typing text-slate-400"
                  role="status"
                  :aria-label="t('studio:page.generating')"
                  ><span></span><span></span><span></span
                ></span>
              </div>
            </div>
          </div>
          <!-- Composer -->
          <div class="border-t border-slate-100 p-2 shrink-0">
            <div class="flex items-center gap-2 mb-1.5">
              <button
                :title="t(sd.autoComposeOn ? 'studio:page.compose_stop_hint' : 'studio:page.compose_hint')"
                class="h-6 px-2 rounded-md text-xs font-medium flex items-center gap-1 transition-colors"
                :class="
                  sd.autoComposeOn
                    ? 'bg-violet-600 text-white hover:bg-violet-700'
                    : 'border border-slate-200 text-slate-600 hover:bg-slate-50'
                "
                @click="sd.toggleAutoCompose()"
              >
                <i class="ph ph-magic-wand"></i>
                {{ sd.autoComposeOn ? t("studio:page.compose_running") : t("studio:page.compose") }}
              </button>
              <span v-if="sd.autoComposeOn" class="text-xs text-slate-500 truncate">{{
                t("studio:page.compose_hint_text")
              }}</span>
            </div>
            <div class="flex items-end gap-2">
              <textarea
                v-model="sd.studioChatInput"
                rows="2"
                :disabled="sd.studioChatStreaming || !sd.selectedTarget"
                :placeholder="
                  sd.selectedTarget
                    ? t('studio:page.chat_placeholder_ready')
                    : t('studio:page.chat_placeholder_no_target')
                "
                class="flex-1 text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white outline-none focus:ring-1 focus:ring-blue-500 resize-none disabled:bg-slate-50"
                @keydown.enter.exact.prevent="sd.studioChatSend()"
              ></textarea>
              <button
                v-if="!sd.studioChatStreaming"
                :disabled="!sd.selectedTarget || !sd.studioChatInput.trim()"
                :title="t('studio:page.send_hint')"
                class="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center hover:bg-blue-700 disabled:opacity-40 transition-colors shrink-0"
                @click="sd.studioChatSend()"
              >
                <i class="ph ph-paper-plane-right"></i>
              </button>
              <button
                v-else
                :title="t('studio:page.stop_hint')"
                class="w-9 h-9 rounded-lg border border-slate-200 text-slate-600 flex items-center justify-center hover:bg-slate-100 transition-colors shrink-0"
                @click="sd.studioChatStop()"
              >
                <i class="ph ph-stop"></i>
              </button>
            </div>
          </div>
        </div>

        <!-- TAB: Script — LE CODE EST LE DOCUMENT -->
        <div v-show="sd.studioTab === 'script'" class="flex-1 flex min-h-0">
          <!-- Left column: My scripts + Plan (foldable) -->
          <div
            v-if="sd.autoListOpen"
            class="w-[210px] shrink-0 border-r border-slate-200 flex flex-col min-h-0 bg-slate-50/60"
          >
            <div class="h-9 shrink-0 flex items-center justify-between pl-2 pr-1 border-b border-slate-200">
              <span class="text-xs font-semibold text-slate-500 truncate">{{
                t("studio:page.my_scripts")
              }}</span>
              <div class="flex items-center">
                <button
                  :title="t('studio:page.new_script')"
                  class="w-6 h-6 rounded hover:bg-slate-200 text-slate-500 flex items-center justify-center"
                  @click="sd.autoNew()"
                >
                  <i class="ph ph-plus text-xs"></i>
                </button>
                <button
                  :title="t('studio:page.collapse')"
                  class="w-6 h-6 rounded hover:bg-slate-200 text-slate-400 flex items-center justify-center"
                  @click="sd.autoListOpen = false"
                >
                  <i class="ph ph-caret-left text-xs"></i>
                </button>
              </div>
            </div>
            <div class="max-h-44 overflow-y-auto custom-scrollbar p-1 border-b border-slate-200">
              <div v-if="!sd.autoScripts.length" class="text-xs text-slate-400 italic px-1.5 py-2">
                {{ t("studio:page.no_scripts") }}
              </div>
              <div
                v-for="it in sd.autoScripts"
                :key="it.slug"
                class="group flex items-center rounded-md"
                :class="
                  sd.autoCurrent === it.slug
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-100'
                "
              >
                <button
                  :title="it.path"
                  class="flex-1 min-w-0 text-left px-1.5 py-1 text-xs truncate"
                  @click="sd.autoOpen(it)"
                >
                  {{ it.name }}
                </button>
                <button
                  :title="t('studio:page.delete_script')"
                  :aria-label="t('studio:page.delete_script')"
                  class="w-6 h-6 mr-0.5 rounded text-slate-500 hover:text-red-600 hover:bg-red-50 items-center justify-center hidden group-hover:flex group-focus-within:flex shrink-0"
                  @click="sd.autoDelete(it)"
                >
                  <i class="ph ph-trash text-xs"></i>
                </button>
              </div>
            </div>
            <div class="h-8 shrink-0 flex items-center justify-between px-2 border-b border-slate-200">
              <span class="text-xs font-semibold text-slate-500">{{ t("studio:page.outline") }}</span>
              <span class="text-xs text-slate-400">{{
                t("studio:page.line_count", { count: sd.autoLineCount })
              }}</span>
            </div>
            <div class="flex-1 overflow-y-auto custom-scrollbar p-1">
              <div v-if="!sd.autoOutline.length" class="text-xs text-slate-400 italic px-1.5 py-2">
                {{ t("studio:page.outline_help") }}
              </div>
              <div
                v-for="row in sd.autoOutline"
                :key="row.line"
                class="group flex items-center gap-1 rounded-md"
                :style="{ paddingLeft: 4 + row.indent * 10 + 'px' }"
                :class="sd.autoCursorLine === row.line ? 'bg-blue-50' : 'hover:bg-slate-100'"
              >
                <i
                  class="ph text-xs shrink-0"
                  :class="{
                    'ph-git-branch text-violet-600': row.kind === 'block',
                    'ph-hourglass text-amber-500': row.kind === 'wait',
                    'ph-check-square text-emerald-600': row.kind === 'check',
                    'ph-note text-slate-400': row.kind === 'note',
                    'ph-app-window text-blue-600': row.kind === 'window',
                    'ph-cursor-click text-slate-500': row.kind === 'action',
                    'ph-terminal text-slate-400': row.kind === 'code',
                  }"
                ></i>
                <button
                  :title="t('studio:page.line_n', { n: row.line + 1 })"
                  class="flex-1 min-w-0 text-left py-0.5 text-xs text-slate-600 truncate font-mono"
                  @click="sd.autoGotoLine(row.line)"
                >
                  {{ row.text }}
                </button>
                <span
                  v-if="row.anchor === 'uia'"
                  :title="t('studio:page.anchor_uia_hint')"
                  class="text-xs px-1 rounded bg-emerald-100 text-emerald-700 shrink-0"
                  >{{ t("studio:page.anchor_uia") }}</span
                >
                <span
                  v-else-if="row.anchor === 'nom'"
                  :title="t('studio:page.anchor_name_hint')"
                  class="text-xs px-1 rounded bg-blue-100 text-blue-700 shrink-0"
                  >{{ t("studio:page.anchor_name") }}</span
                >
                <span
                  v-else-if="row.anchor === 'coords'"
                  :title="t('studio:page.anchor_coords_hint')"
                  class="text-xs px-1 rounded bg-amber-100 text-amber-700 shrink-0"
                  >{{ t("studio:page.anchor_coords") }}</span
                >
                <button
                  :title="t('studio:page.remove_line')"
                  class="w-4 h-4 mr-0.5 rounded text-slate-300 hover:text-red-500 items-center justify-center hidden group-hover:flex shrink-0"
                  @click="sd.autoDeleteLine(row.line)"
                >
                  <i class="ph ph-x text-xs"></i>
                </button>
              </div>
            </div>
          </div>
          <div
            v-else
            class="w-6 shrink-0 border-r border-slate-200 bg-slate-50/60 flex flex-col items-center pt-1"
          >
            <button
              :title="t('studio:page.scripts_and_outline')"
              class="w-5 h-5 rounded hover:bg-slate-200 text-slate-400 flex items-center justify-center"
              @click="sd.autoListOpen = true"
            >
              <i class="ph ph-caret-right text-xs"></i>
            </button>
          </div>

          <!-- Main area: bar · palette · editor · AI help -->
          <div class="flex-1 flex flex-col min-h-0 min-w-0">
            <div class="shrink-0 px-2 py-1.5 border-b border-slate-200 flex items-center gap-1.5">
              <button
                :title="t(sd.autoRecording ? 'studio:page.record_stop_hint' : 'studio:page.record_hint')"
                class="h-7 px-2 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors shrink-0"
                :class="
                  sd.autoRecording
                    ? 'bg-red-600 text-white hover:bg-red-700'
                    : 'border border-slate-200 text-slate-600 hover:bg-slate-50'
                "
                @click="sd.toggleAutoRecording()"
              >
                <span
                  class="w-2 h-2 rounded-full"
                  :class="sd.autoRecording ? 'bg-white animate-pulse' : 'bg-red-500'"
                ></span>
                {{ sd.autoRecording ? t("studio:page.rec") : t("common:actions.save") }}
              </button>
              <input
                v-model="sd.autoName"
                type="text"
                :placeholder="t('studio:page.script_name')"
                class="flex-1 min-w-0 h-7 text-xs px-2 rounded-md border border-slate-200 outline-none focus:ring-1 focus:ring-blue-500"
              />
              <span
                v-if="sd.autoDirty"
                class="text-xs text-slate-400 shrink-0"
                :title="t('studio:page.unsaved')"
                >·</span
              >
              <span
                v-if="sd.autoIgnored"
                class="text-xs text-amber-600 shrink-0"
                :title="t('studio:page.ignored_hint', { value: sd.autoIgnored })"
                >{{ sd.autoIgnored }} ✗</span
              >
              <span
                v-if="sd.autoNeedsVision"
                class="text-xs text-amber-600 shrink-0"
                :title="t('studio:page.needs_vision_hint')"
                >{{ t("studio:page.needs_vision") }}</span
              >
              <button
                :disabled="sd.autoSaving"
                :title="t('studio:page.save_hint')"
                class="h-7 px-2 rounded-md text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1 shrink-0"
                @click="sd.autoSave()"
              >
                <i class="ph" :class="sd.autoSaving ? 'ph-spinner animate-spin' : 'ph-floppy-disk'"></i>
                {{ t("common:actions.save") }}
              </button>
              <div class="relative shrink-0">
                <div class="flex items-stretch h-7 rounded-md overflow-hidden border border-emerald-300">
                  <button
                    :disabled="!sd.selectedTarget || !!sd.autoRun?.running"
                    :title="t('studio:page.run_hint')"
                    class="px-2 text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-1"
                    @click="sd.autoRunStart('run')"
                  >
                    <i class="ph" :class="!!sd.autoRun?.running ? 'ph-spinner animate-spin' : 'ph-play'"></i>
                    {{ t("studio:page.run") }}
                  </button>
                  <button
                    :disabled="!sd.selectedTarget"
                    :title="t('studio:page.run_modes_hint')"
                    class="px-1 border-l border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 flex items-center"
                    @click="sd.autoRunMenuOpen = !sd.autoRunMenuOpen"
                  >
                    <i class="ph ph-caret-down text-xs"></i>
                  </button>
                </div>
                <div
                  v-if="sd.autoRunMenuOpen"
                  class="fixed inset-0 z-[54]"
                  @click="sd.autoRunMenuOpen = false"
                ></div>
                <!-- Anchored RIGHT (the rail is the page edge: left-0 + w-72 overflowed). -->
                <TransitionMenu>
                  <div
                    v-if="sd.autoRunMenuOpen"
                    class="menu-ancre-droite absolute right-0 top-8 z-[55] w-72 max-h-[70vh] overflow-y-auto custom-scrollbar bg-white rounded-lg shadow-xl border border-slate-200 py-1 text-xs elpis-run-menu"
                  >
                    <button
                      :disabled="!!sd.autoRun?.running"
                      class="disabled:opacity-50 w-full text-left px-3 py-1.5 hover:bg-slate-50"
                      @click="sd.autoRunStart('dry')"
                    >
                      <div class="font-medium text-slate-800">{{ t("studio:page.dry_run") }}</div>
                      <div class="text-xs text-slate-500">
                        {{ t("studio:page.dry_run_help") }}
                      </div>
                    </button>
                    <button
                      :disabled="!!sd.autoRun?.running"
                      class="disabled:opacity-50 w-full text-left px-3 py-1.5 hover:bg-slate-50 border-t border-slate-100"
                      @click="sd.autoRunStart('trace')"
                    >
                      <div class="font-medium text-slate-800">{{ t("studio:page.trace_run") }}</div>
                      <div class="text-xs text-slate-500">
                        {{ t("studio:page.trace_help") }}
                      </div>
                    </button>
                    <div class="border-t border-slate-100 px-3 pt-1.5 pb-1">
                      <div class="font-medium text-slate-800 mb-1">{{ t("studio:page.multi_machine") }}</div>
                      <label
                        v-for="tg in sd.studioTargets"
                        :key="tg.name"
                        class="flex items-center gap-1.5 py-0.5 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          :checked="!!sd.autoRunTargets[tg.name]"
                          class="rounded border-slate-300"
                          @change="sd.autoRunToggleTargets(tg.name)"
                        />
                        <span class="truncate">{{ tg.name }}</span><span class="text-xs text-slate-400">{{
                          tg.os || ""
                        }}</span>
                      </label>
                      <button
                        :disabled="!!sd.autoRun?.running"
                        class="disabled:opacity-50 mt-1 w-full h-6 rounded border border-emerald-300 text-emerald-700 hover:bg-emerald-50 text-xs"
                        @click="sd.autoRunMatrix()"
                      >
                        {{ t("studio:page.run_matrix") }}
                      </button>
                    </div>
                  </div>
                </TransitionMenu>
              </div>
              <div class="relative shrink-0">
                <button
                  :title="t('studio:page.download_hint')"
                  class="h-7 w-7 rounded-md border flex items-center justify-center"
                  :class="
                    sd.autoDlOpen
                      ? 'border-blue-300 bg-blue-50 text-blue-700'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  "
                  @click="sd.toggleAutoDl()"
                >
                  <i class="ph" :class="sd.autoDlBusy ? 'ph-spinner animate-spin' : 'ph-download-simple'"></i>
                </button>
                <div v-if="sd.autoDlOpen" class="fixed inset-0 z-[54]" @click="sd.autoDlOpen = false"></div>
                <TransitionMenu>
                  <div
                    v-if="sd.autoDlOpen"
                    class="menu-ancre-droite absolute right-0 top-8 z-[55] w-72 bg-white rounded-lg shadow-xl border border-slate-200 py-1 text-xs"
                  >
                    <button class="w-full text-left px-3 py-2 hover:bg-slate-50" @click="sd.autoDownload()">
                      <div class="font-medium text-slate-800 flex items-center gap-1.5">
                        <i class="ph ph-file-py text-slate-400"></i> {{ t("studio:page.dl_script") }}
                      </div>
                      <div class="text-xs text-slate-500 mt-0.5">
                        {{ t("studio:page.dl_script_help") }}
                      </div>
                    </button>
                    <button
                      class="w-full text-left px-3 py-2 hover:bg-slate-50 border-t border-slate-100"
                      @click="sd.autoDownloadBundle(false)"
                    >
                      <div class="font-medium text-slate-800 flex items-center gap-1.5">
                        <i class="ph ph-package text-slate-400"></i> {{ t("studio:page.dl_bundle") }}
                      </div>
                      <div class="text-xs text-slate-500 mt-0.5">
                        {{ t("studio:page.dl_bundle_help") }}
                      </div>
                    </button>
                    <button
                      class="w-full text-left px-3 py-2 hover:bg-slate-50 border-t border-slate-100"
                      @click="sd.autoDownloadBundle(true)"
                    >
                      <div class="font-medium text-slate-800 flex items-center gap-1.5">
                        <i class="ph ph-package text-slate-400"></i> {{ t("studio:page.dl_wheels") }}
                      </div>
                      <div class="text-xs text-slate-500 mt-0.5">
                        {{ t("studio:page.dl_wheels_help") }}
                      </div>
                    </button>
                  </div>
                </TransitionMenu>
              </div>
              <button
                :title="t('studio:page.copy_code')"
                class="h-7 w-7 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center justify-center shrink-0"
                @click="sd.autoCopyCode()"
              >
                <i class="ph ph-copy"></i>
              </button>
              <button
                :title="t('studio:page.api_cheatsheet')"
                class="h-7 w-7 rounded-md border flex items-center justify-center shrink-0"
                :class="
                  sd.autoHelpOpen
                    ? 'border-blue-300 bg-blue-50 text-blue-700'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                "
                @click="sd.autoHelpOpen = !sd.autoHelpOpen"
              >
                <i class="ph ph-question"></i>
              </button>
            </div>

            <!-- Palette: insert at the cursor -->
            <div
              v-if="advanced"
              class="shrink-0 px-2 py-1 border-b border-slate-100 flex items-center gap-1 flex-wrap text-xs"
            >
              <span class="text-slate-400 mr-0.5">{{ t("studio:page.insert") }}</span>
              <button
                :title="t('studio:page.ins_if_hint')"
                class="h-6 px-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center gap-1"
                @click="sd.autoInsertIf('exists')"
              >
                <i class="ph ph-git-branch"></i> {{ t("studio:page.ins_if") }}
              </button>
              <button
                :title="t('studio:page.ins_if_missing_hint')"
                class="h-6 px-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50"
                @click="sd.autoInsertIf('missing')"
              >
                {{ t("studio:page.ins_if_missing") }}
              </button>
              <button
                :title="t('studio:page.ins_else_hint')"
                class="h-6 px-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50"
                @click="sd.autoInsertElse()"
              >
                {{ t("studio:page.ins_else") }}
              </button>
              <button
                :title="t('studio:page.ins_loop_hint')"
                class="h-6 px-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center gap-1"
                @click="sd.autoInsertLoop()"
              >
                <i class="ph ph-repeat"></i> {{ t("studio:page.ins_loop") }}
              </button>
              <span class="w-px h-4 bg-slate-200 mx-0.5"></span>
              <button
                :title="t('studio:page.ins_wait_hint')"
                class="h-6 px-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center gap-1"
                @click="sd.autoInsertWait()"
              >
                <i class="ph ph-hourglass"></i> {{ t("studio:page.ins_wait") }}
              </button>
              <button
                :title="t('studio:page.ins_check_hint')"
                class="h-6 px-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center gap-1"
                @click="sd.autoInsertCheck()"
              >
                <i class="ph ph-check-square"></i> {{ t("studio:page.ins_check") }}
              </button>
              <!-- Default delay = the TIMEOUT variable at the top of the script (read and rewritten in the code): everything that waits writes timeout=TIMEOUT. -->
              <label
                class="h-6 flex items-center gap-1 text-slate-500"
                :title="t('studio:page.ins_delay_hint')"
                >{{ t("studio:page.ins_delay") }}
                <input
                  type="number"
                  min="1"
                  max="3600"
                  step="1"
                  :value="sd.autoWaitSec"
                  class="h-6 w-12 px-1 rounded border border-slate-200 bg-white text-slate-700 text-center outline-none focus:ring-1 focus:ring-blue-500"
                  @change="sd.autoSetWaitSec(($event.target as HTMLInputElement).value)"
                />
                {{ t("studio:page.unit_seconds") }}
              </label>
              <button
                :title="t('studio:page.pause_hint', { seconds: sd.autoWaitSec })"
                class="h-6 px-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center gap-1"
                @click="sd.autoInsertPause()"
              >
                <i class="ph ph-timer"></i> {{ t("studio:page.ins_pause") }}
              </button>
              <button
                :title="t('studio:page.ins_focus_hint')"
                class="h-6 px-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center gap-1"
                @click="sd.autoInsertFocus()"
              >
                <i class="ph ph-app-window"></i> {{ t("studio:page.ins_window") }}
              </button>
              <button
                :title="t('studio:page.ins_var_hint')"
                class="h-6 px-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center gap-1"
                @click="sd.autoInsertVar()"
              >
                <i class="ph ph-brackets-curly"></i> {{ t("studio:page.ins_var") }}
              </button>
              <button
                :title="t('studio:page.ins_note_hint')"
                class="h-6 px-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center gap-1"
                @click="sd.autoInsertNote()"
              >
                <i class="ph ph-note"></i> {{ t("studio:page.ins_note") }}
              </button>
              <span class="ml-auto">
                <button
                  :title="
                    t(sd.autoClearArmed ? 'studio:page.clear_armed_hint' : 'studio:page.clear_script_hint')
                  "
                  class="h-6 px-1.5 rounded flex items-center gap-1"
                  :class="
                    sd.autoClearArmed
                      ? 'bg-red-600 text-white'
                      : 'text-slate-400 hover:text-red-600 hover:bg-red-50'
                  "
                  @click="sd.autoClearCode()"
                >
                  <i class="ph ph-broom"></i
                  ><span v-if="sd.autoClearArmed">{{ t("common:actions.confirm") }}</span>
                </button>
              </span>
            </div>

            <!-- API cheat sheet -->
            <div
              v-if="sd.autoHelpOpen"
              class="shrink-0 max-h-40 overflow-y-auto custom-scrollbar border-b border-slate-200 bg-slate-50 px-3 py-2"
            >
              <pre class="text-xs leading-4 text-slate-600 whitespace-pre-wrap font-mono">{{
                sd.API_HELP
              }}</pre>
            </div>

            <!-- Editor: Monaco mounted in this container; the textarea stays until it is ready -->
            <div class="flex-1 min-h-0 relative bg-slate-900">
              <div
                v-if="sd.studioTab === 'script'"
                class="absolute inset-0"
                @vue:mounted="sd.autoMountEditor($event.el)"
                @vue:unmounted="sd.autoUnmountEditor()"
              ></div>
              <textarea
                v-if="!sd.autoEditorReady"
                :value="sd.autoCode"
                spellcheck="false"
                :aria-label="t('studio:page.code_label')"
                class="auto-code absolute inset-0 w-full h-full resize-none bg-slate-900 text-slate-100 font-mono text-xs leading-5 p-3 outline-none custom-scrollbar"
                @input="sd.autoOnTextarea($event)"
                @click="sd.autoOnTextarea($event)"
                @keyup="sd.autoOnTextarea($event)"
              ></textarea>
            </div>

            <!-- AI help: a request in French → lines at the cursor -->
            <!-- Run on the VM: state, report steps, repairs, failure capture -->
            <div
              v-if="sd.autoRun"
              class="shrink-0 border-t border-slate-200 bg-slate-50/70 elpis-run-panel"
              :class="sd.autoRunOpen ? 'max-h-64' : ''"
            >
              <div class="px-2 py-1 flex items-center gap-2 text-xs">
                <i
                  class="ph shrink-0"
                  :class="
                    sd.autoRun.running
                      ? 'ph-spinner animate-spin text-blue-600'
                      : sd.autoRun.error
                        ? 'ph-warning text-red-600'
                        : sd.autoRun.code === 0
                          ? 'ph-check-circle text-emerald-600'
                          : 'ph-x-circle text-red-600'
                  "
                ></i>
                <span class="font-medium text-slate-800 truncate">{{
                  sd.autoRun.running
                    ? (sd.autoRun.mode === "matrix"
                        ? sd.autoRun.summary
                        : t("studio:page.running_on", { target: sd.autoRun.target })) +
                      (sd.autoRun.warning ? " — " + sd.autoRun.warning : "")
                    : sd.autoRun.error ||
                      (sd.autoRun.report && sd.autoRun.report.summary) ||
                      sd.autoRun.summary ||
                      t("studio:auto.run_done", { code: sd.autoRun.code })
                }}</span>
                <span
                  v-if="sd.autoRun.mode === 'dry'"
                  class="text-xs px-1 rounded bg-blue-100 text-blue-700 shrink-0"
                  >{{ t("studio:page.run_dry") }}</span
                >
                <span
                  v-if="sd.autoRun.mode === 'trace'"
                  class="text-xs px-1 rounded bg-violet-100 text-violet-700 shrink-0"
                  >{{ t("studio:page.run_trace") }}</span
                >
                <span
                  v-if="sd.autoRun.report && sd.autoRun.report.healed && sd.autoRun.report.healed.length"
                  class="text-xs px-1 rounded bg-amber-100 text-amber-700 shrink-0"
                  >{{ t("studio:page.repairs", { count: sd.autoRun.report.healed.length }) }}</span
                >
                <button
                  v-if="sd.autoRun.running && sd.autoRun.run_id"
                  class="ml-auto text-xs px-1.5 rounded border border-slate-200 text-slate-600 hover:bg-white shrink-0"
                  @click="sd.autoRunStop()"
                >
                  {{ t("studio:page.stop") }}
                </button>
                <button
                  :class="sd.autoRun.running && sd.autoRun.run_id ? '' : 'ml-auto'"
                  class="text-xs px-1.5 rounded text-slate-500 hover:bg-white shrink-0"
                  @click="sd.autoRunOpen = !sd.autoRunOpen"
                >
                  <i class="ph" :class="sd.autoRunOpen ? 'ph-caret-down' : 'ph-caret-up'"></i>
                </button>
                <button
                  :title="t('common:actions.close')"
                  class="text-slate-400 hover:text-slate-700 shrink-0"
                  @click="sd.autoRunClose()"
                >
                  <i class="ph ph-x"></i>
                </button>
              </div>
              <div
                v-if="sd.autoRunOpen"
                class="max-h-52 overflow-y-auto custom-scrollbar border-t border-slate-100 bg-white"
              >
                <template v-if="sd.autoRun.matrix">
                  <div
                    v-for="r in sd.autoRun.matrix.results"
                    :key="r.target"
                    class="px-2 py-1 text-xs flex items-center gap-2 border-b border-slate-50"
                  >
                    <i
                      class="ph shrink-0"
                      :class="r.ok ? 'ph-check text-emerald-600' : 'ph-x text-red-600'"
                    ></i>
                    <span class="font-medium text-slate-700 shrink-0">{{ r.target }}</span>
                    <span class="text-slate-500 truncate">{{ r.summary || r.message || r.error || "" }}</span>
                    <span v-if="r.duration_s" class="ml-auto text-slate-400 shrink-0">{{
                      t("studio:model.duration.seconds", { value: r.duration_s })
                    }}</span>
                  </div>
                </template>
                <template v-else>
                  <div
                    v-for="st in sd.autoRunSteps"
                    :key="st.index"
                    class="px-2 py-1 text-xs flex items-center gap-2 border-b border-slate-50"
                    :class="st.ok ? '' : 'bg-red-50'"
                  >
                    <i
                      class="ph shrink-0"
                      :class="st.ok ? 'ph-check text-emerald-600' : 'ph-x text-red-600'"
                    ></i>
                    <button
                      v-if="st.line"
                      :title="t('studio:page.line_n', { n: st.line })"
                      class="font-mono text-slate-400 shrink-0 hover:text-blue-700"
                      @click="sd.autoGotoLine(st.line - 1)"
                    >
                      {{ t("studio:page.line_short", { line: st.line }) }}
                    </button>
                    <span class="text-slate-700 truncate">{{ st.label }}</span>
                    <span v-if="st.method" class="text-xs px-1 rounded bg-slate-100 text-slate-500 shrink-0"
                      >{{ st.method }}{{ st.resolved_by ? " · " + st.resolved_by : "" }}</span
                    >
                    <span v-if="st.waited_ms" class="text-xs text-amber-600 shrink-0">{{
                      t("studio:page.waited", { ms: st.waited_ms })
                    }}</span>
                    <span class="text-slate-400 shrink-0">{{ t("studio:page.ms", { value: st.ms }) }}</span>
                    <button
                      v-if="st.healed && st.healed.suggest"
                      :title="t('studio:page.repaired_by', { by: st.healed.by, suggest: st.healed.suggest })"
                      class="text-xs px-1.5 rounded border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 shrink-0"
                      @click="sd.autoApplyHeal(st)"
                    >
                      {{ t("studio:page.apply", { suggest: st.healed.suggest }) }}
                    </button>
                    <a
                      v-if="st.screenshot"
                      :href="sd.autoRunFileUrl(st.screenshot)"
                      target="_blank"
                      :title="t('studio:page.failure_capture')"
                      class="text-xs px-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 shrink-0"
                      ><i class="ph ph-image"></i> {{ t("studio:page.capture_lower") }}</a
                    >
                    <a
                      v-if="st.trace_png"
                      :href="sd.autoRunFileUrl(st.trace_png)"
                      target="_blank"
                      :title="t('studio:page.step_capture_hint')"
                      class="text-xs px-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 shrink-0"
                      ><i class="ph ph-image"></i
                    ></a>
                    <button
                      v-if="!st.ok && !st.dry"
                      :disabled="sd.autoRepairBusy"
                      :title="t('studio:page.repair_hint')"
                      class="text-xs px-1.5 rounded border border-blue-200 text-blue-700 hover:bg-blue-50 disabled:opacity-50 shrink-0 flex items-center gap-1"
                      @click="sd.autoRepairWithAi(st)"
                    >
                      <i class="ph" :class="sd.autoRepairBusy ? 'ph-spinner animate-spin' : 'ph-sparkle'"></i>
                      {{ t("studio:page.repair") }}
                    </button>
                    <span v-if="st.error" class="text-red-600 truncate max-w-[40%]" :title="st.error">{{
                      st.error
                    }}</span>
                  </div>
                  <div
                    v-if="!sd.autoRunSteps.length && sd.autoRun.log && sd.autoRun.log.length"
                    class="px-2 py-1 font-mono text-xs text-slate-500 whitespace-pre-wrap"
                  >
                    {{ sd.autoRun.log.slice(-12).join("\n") }}
                  </div>
                  <div
                    v-if="
                      !sd.autoRunSteps.length &&
                      !(sd.autoRun.log && sd.autoRun.log.length) &&
                      !sd.autoRun.running
                    "
                    class="px-2 py-2 text-xs text-slate-400"
                  >
                    {{ t("studio:page.no_steps") }}
                  </div>
                </template>
              </div>
            </div>
            <div class="shrink-0 border-t border-slate-200 px-2 py-1.5 flex items-center gap-1.5 bg-white">
              <i class="ph ph-sparkle text-blue-500 shrink-0"></i>
              <input
                v-model="sd.autoAiPrompt"
                type="text"
                :disabled="sd.autoAiBusy"
                :placeholder="t('studio:page.ai_placeholder')"
                class="flex-1 min-w-0 h-7 text-xs px-2 rounded-md border border-slate-200 outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-60"
                @keydown.enter.prevent="sd.autoAiAsk()"
              />
              <button
                v-if="!sd.autoAiBusy"
                :disabled="!sd.autoAiPrompt.trim()"
                :title="t('studio:page.insert_lines_hint')"
                class="h-7 px-2 rounded-md text-xs font-medium border border-blue-200 text-blue-700 hover:bg-blue-50 disabled:opacity-50 shrink-0"
                @click="sd.autoAiAsk()"
              >
                {{ t("studio:page.insert") }}
              </button>
              <button
                v-else
                :title="t('studio:page.stop_hint')"
                class="h-7 px-2 rounded-md text-xs border border-slate-200 text-slate-600 flex items-center gap-1 shrink-0"
                @click="sd.autoAiStop()"
              >
                <i class="ph ph-spinner animate-spin"></i> {{ t("studio:page.stop") }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Context menu (right click on the stage) → action on element/point/area -->
    <StudioContextMenu />

    <!-- Clean input modal (replaces window.prompt): Type / Paste / Value / Run -->
    <div
      v-if="sd.studioTextModal"
      class="fixed inset-0 z-[70] bg-black/40 flex items-center justify-center p-4"
      @click.self="sd.textModalCancel()"
      @keydown.escape="sd.textModalCancel()"
    >
      <div class="bg-white rounded-xl shadow-2xl border border-slate-200 w-[min(92vw,540px)] p-4">
        <div class="text-sm font-semibold text-slate-800 mb-2">{{ sd.studioTextModal.title }}</div>
        <textarea
          :ref="bindModalInput"
          v-model="sd.studioTextModal.value"
          :placeholder="sd.studioTextModal.placeholder"
          rows="5"
          class="w-full text-sm px-3 py-2 rounded-lg border border-slate-200 outline-none focus:ring-2 focus:ring-blue-500 font-mono resize-y"
          @keydown.ctrl.enter="sd.textModalOk()"
          @keydown.meta.enter="sd.textModalOk()"
        ></textarea>
        <div class="flex items-center justify-between mt-3">
          <span class="text-xs text-slate-400">{{ t("studio:page.modal_help") }}</span>
          <div class="flex items-center gap-2">
            <button
              class="text-sm px-3 py-1.5 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50"
              @click="sd.textModalCancel()"
            >
              {{ t("common:actions.cancel") }}
            </button>
            <button
              class="text-sm px-3 py-1.5 rounded-md bg-blue-600 text-white hover:bg-blue-700"
              @click="sd.textModalOk()"
            >
              {{ t("common:actions.validate") }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
