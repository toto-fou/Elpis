<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/SkinPreview.vue — preview dialog for a skin (chat and Settings): mockup of the appearance skill in isolated light and dark iframes, contrasts and lists rendered by the app, import on click. -->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";

import { openPreview } from "../../features/chat/render/preview";
import {
  skinPreview,
  composePreview,
  closeSkinPreview,
  importSkin,
  importMessage,
  readPreviewArtifact,
} from "../../features/settings/personal-skins";
import { t } from "../../platform/i18n";

const state = skinPreview;
const mockup = ref<string | null>(null);
const feedback = ref("");
const exists = ref(false);
const applyRequested = ref(false);
const frames: (HTMLIFrameElement | null)[] = [];
let cancels: (() => void)[] = [];

const views = computed(() =>
  state.value?.darkBase
    ? [
        {
          title: t("settings:skin_preview.preview"),
          frame: t("settings:skin_preview.preview"),
          dark: false,
        },
      ]
    : [
        {
          title: t("settings:skin_preview.light"),
          frame: t("settings:skin_preview.frame_light"),
          dark: false,
        },
        {
          title: t("settings:skin_preview.dark"),
          frame: t("settings:skin_preview.frame_dark"),
          dark: true,
        },
      ],
);
const problems = computed(() => state.value?.report?.erreurs.length ?? 0);

function stop(): void {
  for (const a of cancels) a();
  cancels = [];
}

watch(
  state,
  async (e) => {
    stop();
    feedback.value = "";
    exists.value = false;
    mockup.value = null;
    if (!e || !e.css) return;
    const model = await readPreviewArtifact();
    if (state.value !== e) return;
    if (!model) feedback.value = t("settings:skin_preview.unavailable");
    mockup.value = model;
    await nextTick();
    if (state.value !== e || !model) return;
    views.value.forEach((v, i) => {
      const frame = frames[i];
      if (frame) cancels.push(openPreview(frame, composePreview(model, e.css, v.dark)));
    });
  },
  { immediate: true },
);
onBeforeUnmount(stop);

async function runImport(overwrite: boolean, apply: boolean): Promise<void> {
  const e = state.value;
  if (!e?.body) return;
  feedback.value = t("settings:skin_preview.importing");
  applyRequested.value = apply;
  const r = await importSkin(e.body, { overwrite, apply });
  feedback.value = importMessage(r);
  exists.value = r.type === "existe";
}
</script>

<template>
  <!-- z-[6000]: above the Settings modal (z-[5000]); closed by Esc (global keyboard cascade). -->
  <Transition name="modal">
    <div
      v-if="state"
      role="dialog"
      aria-modal="true"
      data-apercu-skin
      :aria-label="t('settings:skin_preview.label', { name: state.name })"
      class="fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="closeSkinPreview()"
    >
      <div class="bg-white rounded-xl shadow-xl w-full max-w-4xl max-h-[92vh] overflow-y-auto p-5 space-y-3">
        <div class="flex items-center gap-2">
          <span class="inline-flex gap-0.5">
            <span
              v-for="(c, i) in state.swatches"
              :key="i"
              class="w-4 h-4 rounded-full border border-slate-300 inline-block"
              :style="{ backgroundColor: c }"
            ></span>
          </span>
          <h3 class="font-semibold text-slate-900 text-sm flex-1">
            {{ t("settings:skin_preview.heading", { name: state.name }) }}
          </h3>
          <button type="button" class="skl-btn skl-btn--ghost" @click="closeSkinPreview()">
            {{ t("common:actions.close") }}
          </button>
        </div>

        <div v-if="mockup && state.css" class="grid gap-3" :class="views.length > 1 ? 'md:grid-cols-2' : ''">
          <div v-for="(v, i) in views" :key="v.title">
            <div class="text-xs font-medium text-slate-500 mb-1">{{ v.title }}</div>
            <iframe
              :ref="(el) => (frames[i] = el as HTMLIFrameElement | null)"
              class="w-full h-80 rounded-lg border border-slate-200 bg-white"
              :title="v.frame"
            ></iframe>
          </div>
        </div>
        <p v-else class="text-xs text-slate-500">
          {{ state.css ? t("settings:skin_preview.mockup_missing") : t("settings:skin_preview.no_sheet") }}
        </p>

        <template v-if="state.report">
          <ul v-if="state.report.erreurs.length" class="list-disc pl-5 text-xs space-y-0.5 text-red-600">
            <li v-for="(message, i) in state.report.erreurs" :key="'e' + i">{{ message }}</li>
          </ul>
          <ul
            v-if="state.report.avertissements.length"
            class="list-disc pl-5 text-xs space-y-0.5 text-amber-600"
          >
            <li v-for="(message, i) in state.report.avertissements" :key="'a' + i">{{ message }}</li>
          </ul>
          <table v-if="state.report.contrastes.length" class="w-full text-xs border-collapse">
            <thead>
              <tr class="text-left text-slate-500">
                <th class="py-1 pr-2 font-medium">{{ t("settings:skin_preview.pair") }}</th>
                <th class="py-1 pr-2 font-medium">{{ t("settings:skin_preview.mode") }}</th>
                <th class="py-1 pr-2 font-medium">{{ t("settings:skin_preview.ratio") }}</th>
                <th class="py-1 font-medium">{{ t("settings:skin_preview.threshold") }}</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(c, i) in state.report.contrastes"
                :key="i"
                class="border-t border-slate-100"
                :class="c.ok ? 'text-slate-700' : 'text-red-600 font-medium'"
              >
                <td class="py-0.5 pr-2">{{ c.paire }}</td>
                <td class="py-0.5 pr-2">
                  {{
                    c.mode === "light"
                      ? t("settings:skin_preview.mode_light")
                      : t("settings:skin_preview.mode_dark")
                  }}
                </td>
                <td class="py-0.5 pr-2">
                  {{
                    t(c.ok ? "settings:skin_preview.ratio_ok" : "settings:skin_preview.ratio_fail", {
                      value: c.ratio,
                    })
                  }}
                </td>
                <td class="py-0.5">{{ t("settings:skin_preview.threshold_value", { value: c.seuil }) }}</td>
              </tr>
            </tbody>
          </table>
        </template>

        <div v-if="state.body" class="flex items-center justify-end gap-2 flex-wrap pt-1">
          <span v-if="feedback" class="text-xs text-slate-600 mr-auto" role="status">{{ feedback }}</span>
          <button
            v-if="exists"
            type="button"
            class="skl-btn skl-btn--secondary"
            @click="runImport(true, applyRequested)"
          >
            {{ t("settings:skin_preview.replace") }}
          </button>
          <button
            type="button"
            class="skl-btn skl-btn--secondary"
            :disabled="problems > 0"
            @click="runImport(false, false)"
          >
            {{ t("settings:skin_preview.import") }}
          </button>
          <button
            type="button"
            class="skl-btn bg-blue-600 text-white hover:bg-blue-700"
            :disabled="problems > 0"
            @click="runImport(false, true)"
          >
            {{ t("settings:skin_preview.import_apply") }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>
