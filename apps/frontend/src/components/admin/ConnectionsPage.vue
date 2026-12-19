<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConnectionsPage.vue — Models and services pages (inference, compression, vision, voice, images and video, MCP). -->
<script setup lang="ts">
import { computed, ref } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { consoleProfile, declaredType } from "../../features/admin/engines";
import { IMAGES_TABS, VOICE_TABS, tabsWithChanges } from "../../features/admin/tabs";
import EngineCapabilities from "./EngineCapabilities.vue";
import ConsoleSubtabs from "./ConsoleSubtabs.vue";
import ConsoleSwitch from "./ConsoleSwitch.vue";
import ConsoleNumberField from "./ConsoleNumberField.vue";
import VideoEngineCard from "./VideoEngineCard.vue";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
const HOST_PLACEHOLDER = "127.0.0.1";
/** Prompt names and a certificate header, shown as they are whatever the language. */
const VISION_PROMPTS = {
  detect: "VISION_DETECT",
  edge: "VISION_DETECT_EDGE",
  query: "VISION_DETECT_QUERY",
} as const;
const PEM_EXAMPLE = "-----BEGIN CERTIFICATE-----";

const tabImages = ref("connexion");
const tabVoice = ref("dictee");
const tabsImages = computed(() => tabsWithChanges(IMAGES_TABS, "image.", adm.adminPageChanges));
const tabsVoice = computed(() => tabsWithChanges(VOICE_TABS, "voice.", adm.adminPageChanges));
/** Only the chosen tab is shown. */
const onTab = (page: "images" | "voice", tabId: string): boolean =>
  (page === "images" ? tabImages.value : tabVoice.value) === tabId;

// Type declared in the form (alias included) and its profile: what the console shows and hides.
const engineType = computed(() => declaredType(adm.configForm?.llama?.engine));
const profile = computed(() => consoleProfile(engineType.value));
// The report describes the saved engine: another type in the form waits for a save.
const pendingType = computed(() => !!adm.engineReport && adm.engineReport.type !== engineType.value);
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <div
    v-if="['inference', 'compression', 'vision', 'voice', 'images', 'mcp'].includes(adm.adminTab)"
    class="animate-[fadeIn_0.2s]"
  >
    <div class="space-y-6 min-w-0">
      <section v-if="adm.adminTab === 'inference'" id="engine" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-cpu adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:connections.engine.title") }}</h3>
            <span class="sr-only">{{ t("admin:connections.engine.help") }}</span>
          </div>
        </header>

        <div class="adm-rows">
          <div class="adm-row adm-row--full adm-row--top">
            <div class="w-full min-w-0">
              <div class="flex items-end justify-between gap-3 mb-2">
                <div>
                  <span
                    id="cnx-engine-lbl"
                    class="adm-row__label"
                    :title="t('admin:connections.engine.picker_title')"
                    >{{ t("admin:connections.engine.picker") }}</span
                  >
                  <span class="sr-only">{{ t("admin:connections.engine.picker_title") }}</span>
                </div>
                <button
                  type="button"
                  class="adm-btn adm-tool adm-btn--sm"
                  :class="adm.engineSel === '__new__' ? 'border-blue-300 bg-blue-50 text-blue-700' : ''"
                  @click="
                    adm.engineSel = '__new__';
                    adm.onEngineSelect();
                  "
                >
                  <i class="ph ph-plus" aria-hidden="true"></i> {{ t("common:actions.add") }}
                </button>
              </div>

              <div class="space-y-1.5" role="listbox" aria-labelledby="cnx-engine-lbl">
                <div
                  role="option"
                  tabindex="0"
                  :aria-selected="adm.engineSel === '__local__' ? 'true' : 'false'"
                  class="bg-slate-50 hover:bg-white border rounded-lg p-3 flex items-center gap-3 cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  :class="
                    adm.engineSel === '__local__'
                      ? 'border-blue-300 bg-blue-50/50'
                      : 'border-transparent hover:border-slate-200'
                  "
                  @click="
                    adm.engineSel = '__local__';
                    adm.onEngineSelect();
                  "
                  @keydown.enter.prevent="
                    adm.engineSel = '__local__';
                    adm.onEngineSelect();
                  "
                  @keydown.space.prevent="
                    adm.engineSel = '__local__';
                    adm.onEngineSelect();
                  "
                >
                  <i
                    class="ph ph-cpu text-base shrink-0"
                    :class="adm.engineSel === '__local__' ? 'text-blue-500' : 'text-slate-400'"
                    aria-hidden="true"
                  ></i>
                  <div class="min-w-0 flex-1">
                    <div class="font-medium text-slate-800 text-sm truncate">
                      {{ t("admin:connections.engine.local") }}
                    </div>
                    <div class="text-[11px] text-slate-500 mt-0.5 font-mono truncate">
                      {{
                        adm.configForm && adm.configForm.llama
                          ? (adm.configForm.llama.url || "").trim() ||
                            (adm.configForm.llama.ip || "127.0.0.1") +
                              ":" +
                              (adm.configForm.llama.port || 8080)
                          : "—"
                      }}
                    </div>
                  </div>
                  <span class="text-[11px] text-slate-400 shrink-0">{{
                    t("admin:connections.engine.default")
                  }}</span>
                </div>

                <div
                  v-for="c in adm.admLlmConnectors"
                  :key="'eng' + c.id"
                  role="option"
                  tabindex="0"
                  :aria-selected="String(adm.engineSel) === String(c.id) ? 'true' : 'false'"
                  class="bg-slate-50 hover:bg-white border rounded-lg p-3 flex items-center gap-3 group cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  :class="
                    String(adm.engineSel) === String(c.id)
                      ? 'border-blue-300 bg-blue-50/50'
                      : 'border-transparent hover:border-slate-200'
                  "
                  @click="
                    adm.engineSel = String(c.id);
                    adm.onEngineSelect();
                  "
                  @keydown.enter.prevent="
                    adm.engineSel = String(c.id);
                    adm.onEngineSelect();
                  "
                  @keydown.space.prevent="
                    adm.engineSel = String(c.id);
                    adm.onEngineSelect();
                  "
                >
                  <i
                    class="ph ph-plugs-connected text-base shrink-0"
                    :class="String(adm.engineSel) === String(c.id) ? 'text-blue-500' : 'text-slate-400'"
                    aria-hidden="true"
                  ></i>
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1.5 min-w-0">
                      <span class="font-medium text-slate-800 text-sm truncate">{{
                        c.label || adm.admLlmLabel(c.provider_type)
                      }}</span>
                      <span
                        class="text-[10px] px-1.5 py-0.5 rounded bg-white text-slate-500 border border-slate-200 shrink-0"
                        >{{ c.provider_type }}</span
                      >
                      <span
                        v-if="c.has_key"
                        class="text-[10px] text-emerald-700 shrink-0"
                        :title="t('admin:connections.engine.key_saved_title')"
                        ><i class="ph ph-key" aria-hidden="true"></i
                      ></span>
                      <span
                        v-else-if="c.key_error"
                        class="text-[10px] text-red-600 shrink-0"
                        :title="adm.admLlmReasonKey(c.key_error)"
                        >{{ t("admin:connections.engine.key_reenter") }}</span
                      >
                      <span v-if="c.enabled === false" class="text-[10px] text-amber-700 shrink-0">{{
                        t("admin:connections.engine.disabled")
                      }}</span>
                    </div>
                    <div
                      class="text-[11px] mt-0.5 font-mono truncate"
                      :class="
                        adm.admLlmTest[c.id] && !adm.admLlmTest[c.id]?.testing && !adm.admLlmTest[c.id]?.ok
                          ? 'text-red-600'
                          : 'text-slate-500'
                      "
                    >
                      <template v-if="adm.admLlmTest[c.id] && adm.admLlmTest[c.id]?.testing">
                        <i class="ph ph-spinner-gap animate-spin" aria-hidden="true"></i>
                        {{ t("admin:connections.engine.testing_inline") }}
                      </template>
                      <template v-else-if="adm.admLlmTest[c.id] && adm.admLlmTest[c.id]?.ok">
                        {{
                          t("admin:connections.engine.models_count_url", {
                            value: adm.admLlmTest[c.id]?.models_count,
                            url: c.base_url,
                          })
                        }}
                      </template>
                      <template v-else-if="adm.admLlmTest[c.id]">
                        {{
                          adm.admLlmTest[c.id]?.hint ||
                          adm.admLlmTest[c.id]?.error ||
                          t("admin:connections.engine.failed_inline")
                        }}
                      </template>
                      <template v-else>{{ c.base_url || "—" }}</template>
                    </div>
                  </div>
                  <div class="flex gap-1 shrink-0">
                    <button
                      type="button"
                      :title="t('admin:connections.engine.test_connection')"
                      :aria-label="t('admin:connections.engine.test_connection')"
                      class="adm-btn adm-btn--icon adm-tool"
                      @click.stop="adm.testAdmLlmConnector(c)"
                    >
                      <i class="ph ph-pulse" aria-hidden="true"></i>
                    </button>
                    <button
                      type="button"
                      :title="t('common:actions.delete')"
                      :aria-label="t('admin:connections.engine.delete_connector')"
                      class="adm-btn adm-btn--icon adm-tool adm-btn--icon-danger"
                      @click.stop="adm.deleteAdmLlmConnector(c)"
                    >
                      <i class="ph ph-trash" aria-hidden="true"></i>
                    </button>
                  </div>
                </div>

                <div
                  v-if="!adm.admLlmConnectors.length"
                  class="text-center px-4 py-5 bg-slate-50 rounded-lg border border-dashed border-slate-200"
                >
                  <i class="ph ph-plugs text-2xl text-slate-300 block mb-1" aria-hidden="true"></i>
                  <p class="text-xs text-slate-500">{{ t("admin:connections.engine.no_connector") }}</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="border-t border-slate-100">
          <div v-if="adm.configForm && adm.configForm.llama" class="adm-rows">
            <div class="adm-row">
              <div>
                <label
                  class="adm-row__label"
                  :title="t('admin:connections.engine.type_help')"
                  for="cnx-llama-engine"
                  >{{ t("admin:connections.engine.type") }}</label
                >
                <span class="sr-only">{{ t("admin:connections.engine.type_help") }}</span>
              </div>
              <div class="min-w-0 space-y-1">
                <select
                  id="cnx-llama-engine"
                  v-model="adm.configForm.llama.engine"
                  data-field="config:llama.engine"
                  class="set-select w-full max-w-sm"
                >
                  <option value="llamacpp">{{ t("admin:connections.engine.type_llamacpp") }}</option>
                  <option value="vllm">{{ t("admin:connections.engine.type_vllm") }}</option>
                  <option value="sglang">{{ t("admin:connections.engine.type_sglang") }}</option>
                  <option value="generic">{{ t("admin:connections.engine.type_generic") }}</option>
                </select>
                <p class="text-[11px] text-slate-500">{{ t(profile.summary) }}</p>
              </div>
            </div>

            <div class="adm-row adm-row--top">
              <div>
                <span class="adm-row__label" :title="t('admin:connections.engine.capabilities_help')">{{
                  t("admin:connections.engine.capabilities")
                }}</span>
                <span class="sr-only">{{ t("admin:connections.engine.capabilities_help") }}</span>
              </div>
              <div class="min-w-0 space-y-1">
                <p v-if="pendingType" class="text-[11px] text-amber-700" data-type-en-attente>
                  {{ t("admin:connections.engine.type_pending", { name: adm.engineReport?.libelle }) }}
                </p>
                <EngineCapabilities
                  :report="adm.engineReport"
                  :in-progress="adm.engineReportTest"
                  testable
                  @test="adm.testBuiltinEngine()"
                />
              </div>
            </div>

            <div class="adm-row">
              <div>
                <span class="adm-row__label" :title="t('admin:connections.engine.address_help')">{{
                  t("admin:connections.engine.address")
                }}</span>
                <span class="sr-only">{{ t("admin:connections.engine.address_help") }}</span>
              </div>
              <div class="flex items-center gap-2 flex-wrap">
                <input
                  v-model="adm.configForm.llama.ip"
                  data-field="config:llama.ip"
                  :placeholder="HOST_PLACEHOLDER"
                  :aria-label="t('admin:connections.engine.host_aria')"
                  class="set-input font-mono text-xs flex-1 min-w-[10rem]"
                />
                <input
                  v-model.number="adm.configForm.llama.port"
                  data-field="config:llama.port"
                  type="number"
                  min="1"
                  max="65535"
                  :placeholder="t('admin:connections.engine.port')"
                  :aria-label="t('admin:connections.engine.port')"
                  class="set-input adm-num--sm"
                />
                <input
                  v-model.number="adm.configForm.llama.timeout_sec"
                  data-field="config:llama.timeout_sec"
                  type="number"
                  min="1"
                  max="3600"
                  :placeholder="t('admin:connections.engine.timeout')"
                  :aria-label="t('admin:connections.engine.timeout_aria')"
                  class="set-input adm-num--sm"
                />
                <span class="adm-unit">{{ t("admin:fields.unit_s") }}</span>

                <span
                  v-if="(adm.configForm.llama.url || '').trim()"
                  class="adm-pill"
                  :title="t('admin:connections.engine.full_url_overrides')"
                  >{{ t("admin:connections.engine.full_url_active") }}</span
                >
              </div>
            </div>

            <div class="adm-row">
              <div>
                <label
                  class="adm-row__label"
                  :title="t('admin:connections.engine.model_help')"
                  for="cnx-llama-model"
                  >{{ t("admin:connections.engine.model") }}</label
                >
                <span class="sr-only">{{ t("admin:connections.engine.model_help") }}</span>
              </div>
              <input
                id="cnx-llama-model"
                v-model="adm.configForm.llama.model"
                data-field="config:llama.model"
                :placeholder="t('admin:connections.engine.model_placeholder')"
                class="set-input"
              />
            </div>

            <details class="adm-details adm-details--rows">
              <summary>{{ t("admin:connections.engine.advanced") }}</summary>
              <div class="adm-row">
                <div>
                  <label
                    class="adm-row__label"
                    :title="t('admin:connections.engine.url_help')"
                    for="cnx-llama-url"
                    >{{ t("admin:connections.engine.url") }}</label
                  >
                  <span class="sr-only">{{ t("admin:connections.engine.url_help") }}</span>
                </div>
                <input
                  id="cnx-llama-url"
                  v-model="adm.configForm.llama.url"
                  data-field="config:llama.url"
                  :placeholder="'http://hote:' + profile.port"
                  class="set-input font-mono text-xs"
                />
              </div>

              <div class="adm-row">
                <div>
                  <label
                    class="adm-row__label"
                    :title="t('admin:connections.engine.api_key_help')"
                    for="cnx-llama-key"
                    >{{ t("admin:connections.engine.api_key") }}</label
                  >
                  <span class="sr-only">{{ t("admin:connections.engine.api_key_help") }}</span>
                </div>
                <input
                  id="cnx-llama-key"
                  v-model="adm.configForm.llama.api_key"
                  data-field="config:llama.api_key"
                  type="password"
                  autocomplete="new-password"
                  :placeholder="t('admin:connections.engine.none')"
                  class="set-input font-mono text-xs"
                />
              </div>

              <div class="adm-row">
                <div>
                  <span class="adm-row__label" :title="t('admin:connections.engine.retry_help')">{{
                    t("admin:connections.engine.retry")
                  }}</span>
                  <span class="sr-only">{{ t("admin:connections.engine.retry_help") }}</span>
                </div>
                <div class="flex items-center gap-2">
                  <input
                    v-model.number="adm.configForm.llama.retries"
                    data-field="config:llama.retries"
                    type="number"
                    min="0"
                    max="20"
                    :aria-label="t('admin:connections.engine.attempts_aria')"
                    class="set-input adm-num--sm"
                  />
                  <span class="adm-unit">{{ t("admin:connections.engine.attempts_delay") }}</span>
                  <input
                    v-model.number="adm.configForm.llama.retry_backoff_sec"
                    data-field="config:llama.retry_backoff_sec"
                    type="number"
                    step="0.1"
                    min="0"
                    max="60"
                    :aria-label="t('admin:connections.engine.initial_delay_aria')"
                    class="set-input adm-num--sm"
                  />
                  <span class="adm-unit">{{ t("admin:fields.unit_s") }}</span>
                </div>
              </div>

              <div class="adm-row">
                <div>
                  <span class="adm-row__label" :title="t('admin:connections.engine.per_account_help')">{{
                    t("admin:connections.engine.per_account")
                  }}</span>
                  <span class="sr-only">{{ t("admin:connections.engine.per_account_help") }}</span>
                </div>
                <div class="flex items-center gap-2 flex-wrap">
                  <input
                    v-model.number="adm.configForm.llm.max_requests_per_user"
                    data-field="config:llm.max_requests_per_user"
                    type="number"
                    min="0"
                    step="1"
                    :aria-label="t('admin:connections.engine.per_account_aria')"
                    class="set-input adm-num--sm"
                  />
                  <span class="adm-unit">{{ t("admin:connections.engine.simultaneous_cap") }}</span>
                </div>
              </div>
              <p
                v-if="
                  !Number.isInteger(adm.configForm.llm.max_requests_per_user) ||
                  adm.configForm.llm.max_requests_per_user < 0
                "
                role="alert"
                class="py-2 text-[11px] text-red-600 flex items-center gap-1.5"
              >
                <i class="ph ph-warning-circle shrink-0" aria-hidden="true"></i>
                {{ t("admin:connections.engine.per_account_error") }}
              </p>

              <div class="adm-row" data-concurrence-moteur>
                <div>
                  <span class="adm-row__label" :title="t('admin:connections.engine.capacity_help')">{{
                    t("admin:connections.engine.capacity")
                  }}</span>
                  <span class="sr-only">{{ t("admin:connections.engine.capacity_help") }}</span>
                </div>
                <p class="text-xs text-slate-600">{{ t(profile.concurrence) }}</p>
              </div>
            </details>
          </div>
          <div v-else class="px-5 py-6">
            <div class="adm-skeleton w-48"></div>
          </div>
        </div>

        <teleport to="body">
          <Transition name="adm-tiroir">
            <div
              v-if="adm.admLlmForm && adm.adminTab === 'inference'"
              class="adm-drawer-backdrop"
              @click.self="adm.closeEngineDrawer()"
            >
              <aside
                :ref="
                  (el) => {
                    adm.engineDrawer = el as typeof adm.engineDrawer;
                  }
                "
                class="adm-drawer"
                role="dialog"
                aria-modal="true"
                aria-labelledby="cnx-drawer-title"
                tabindex="-1"
                @keydown.tab="adm.onEngineDrawerKey"
              >
                <header class="adm-drawer__head">
                  <i class="ph ph-plugs-connected adm-card__icon" aria-hidden="true"></i>
                  <h2 id="cnx-drawer-title" class="adm-drawer__title">
                    {{
                      adm.admLlmForm.id
                        ? adm.engineConnector
                          ? adm.engineConnector.label || adm.admLlmLabel(adm.engineConnector.provider_type)
                          : t("admin:connections.connector.title")
                        : t("admin:connections.connector.new")
                    }}
                  </h2>
                  <span v-if="adm.admLlmForm.id && adm.engineConnector" class="adm-pill">{{
                    adm.engineConnector.provider_type
                  }}</span>
                  <button
                    type="button"
                    class="adm-btn adm-btn--icon ml-auto"
                    :aria-label="t('common:actions.close')"
                    :title="t('admin:connections.connector.close_title')"
                    @click="adm.closeEngineDrawer()"
                  >
                    <i class="ph ph-x" aria-hidden="true"></i>
                  </button>
                </header>

                <div class="adm-drawer__body">
                  <p
                    v-if="adm.admLlmForm.id && adm.engineConnector && adm.admLlmTest[adm.engineConnector.id]"
                    class="text-xs"
                    role="status"
                    :class="
                      adm.admLlmTest[adm.engineConnector.id]?.testing
                        ? 'text-slate-500'
                        : adm.admLlmTest[adm.engineConnector.id]?.ok
                          ? 'text-emerald-700'
                          : 'text-red-600'
                    "
                  >
                    <span v-if="adm.admLlmTest[adm.engineConnector.id]?.testing"
                      ><i class="ph ph-spinner-gap animate-spin" aria-hidden="true"></i>
                      {{ t("admin:connections.connector.testing") }}</span
                    >
                    <span v-else-if="adm.admLlmTest[adm.engineConnector.id]?.ok"
                      ><i class="ph ph-check-circle" aria-hidden="true"></i>
                      {{
                        t("admin:connections.connector.reachable_models", {
                          value: adm.admLlmTest[adm.engineConnector.id]?.models_count,
                        })
                      }}</span
                    >
                    <span v-else
                      ><i class="ph ph-warning-circle" aria-hidden="true"></i>
                      {{
                        adm.admLlmTest[adm.engineConnector.id]?.hint ||
                        adm.admLlmTest[adm.engineConnector.id]?.error ||
                        t("admin:connections.connector.failed")
                      }}</span
                    >
                  </p>

                  <EngineCapabilities
                    v-if="
                      adm.admLlmForm.id &&
                      adm.engineConnector &&
                      adm.admLlmTest[adm.engineConnector.id]?.sonde
                    "
                    :report="adm.admLlmTest[adm.engineConnector.id]?.sonde ?? null"
                  />

                  <label v-if="!adm.admLlmForm.id" class="adm-field">
                    <span class="adm-field__label">{{ t("admin:connections.connector.provider") }}</span>
                    <select v-model="adm.admLlmForm.provider_type" class="set-select w-full">
                      <option v-for="pt in adm.admLlmAllProviders" :key="pt" :value="pt">
                        {{ adm.admLlmLabel(pt) }}
                      </option>
                    </select>
                  </label>
                  <label class="adm-field">
                    <span class="adm-field__label" :title="t('admin:connections.connector.base_url_help')">{{
                      t("admin:connections.engine.address")
                    }}</span>
                    <input
                      v-model="adm.admLlmForm.base_url"
                      :placeholder="t('admin:connections.connector.base_url_placeholder')"
                      class="set-input font-mono text-xs"
                    />
                  </label>
                  <label class="adm-field">
                    <span class="adm-field__label">{{ t("admin:connections.engine.api_key") }}</span>
                    <input
                      v-model="adm.admLlmForm.api_key"
                      type="password"
                      autocomplete="new-password"
                      :placeholder="
                        adm.admLlmForm.id
                          ? adm.engineConnector && adm.engineConnector.has_key
                            ? t('admin:connections.connector.key_saved')
                            : t('admin:connections.engine.none')
                          : t('admin:connections.connector.key_optional')
                      "
                      class="set-input"
                    />
                  </label>
                  <div class="grid grid-cols-2 gap-3">
                    <label class="adm-field">
                      <span class="adm-field__label">{{ t("admin:connections.engine.model") }}</span>
                      <input
                        v-model="adm.admLlmForm.default_model"
                        :placeholder="t('admin:connections.connector.model_placeholder')"
                        :title="t('admin:connections.connector.default_model')"
                        class="set-input"
                      />
                    </label>
                    <label class="adm-field">
                      <span class="adm-field__label">{{ t("admin:connections.connector.label") }}</span>
                      <input
                        v-model="adm.admLlmForm.label"
                        :placeholder="t('admin:connections.connector.label_placeholder')"
                        class="set-input"
                      />
                    </label>
                  </div>

                  <div v-if="adm.admLlmForm.provider_type === 'llamacpp'" class="grid grid-cols-3 gap-3">
                    <label class="adm-field">
                      <span class="adm-field__label">{{ t("admin:connections.connector.context") }}</span>
                      <input
                        v-model.number="adm.admLlmForm.context_window"
                        type="number"
                        min="0"
                        :placeholder="t('admin:connections.connector.context_placeholder')"
                        :title="t('admin:connections.connector.context_help')"
                        class="set-input"
                      />
                    </label>
                  </div>
                  <details class="adm-details">
                    <summary>{{ t("admin:connections.engine.advanced") }}</summary>
                    <label class="adm-field mt-2">
                      <span class="adm-field__label" :title="t('admin:connections.connector.models_help')">{{
                        t("admin:connections.connector.models")
                      }}</span>
                      <textarea
                        v-model="adm.admLlmForm.models_json"
                        rows="3"
                        :placeholder="t('admin:connections.connector.models_placeholder')"
                        class="set-textarea"
                      ></textarea>
                    </label>
                  </details>
                </div>

                <footer class="adm-drawer__foot">
                  <button
                    v-if="adm.admLlmForm.id && adm.engineConnector"
                    type="button"
                    class="adm-btn adm-btn--quiet adm-btn--danger-quiet mr-auto"
                    @click="adm.deleteAdmLlmConnector(adm.engineConnector)"
                  >
                    <i class="ph ph-trash" aria-hidden="true"></i> {{ t("common:actions.delete") }}
                  </button>
                  <button
                    v-if="adm.admLlmForm.id && adm.engineConnector"
                    type="button"
                    class="adm-btn adm-tool"
                    @click="adm.testAdmLlmConnector(adm.engineConnector)"
                  >
                    {{ t("admin:connections.connector.test") }}
                  </button>
                  <button type="button" class="adm-btn adm-btn--quiet" @click="adm.closeEngineDrawer()">
                    {{ t("common:actions.cancel") }}
                  </button>
                  <button
                    type="button"
                    :disabled="adm.admLlmBusy"
                    class="adm-btn adm-btn--primary"
                    @click="adm.saveAdmLlmConnector()"
                  >
                    {{ adm.admLlmForm.id ? t("common:actions.save") : t("common:actions.add") }}
                  </button>
                </footer>
              </aside>
            </div>
          </Transition>
        </teleport>
      </section>

      <section v-if="adm.adminTab === 'compression'" id="compression-endpoint" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-arrows-in-line-vertical adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:connections.vision.service") }}</h3>
          </div>
        </header>
        <div v-if="adm.compressionCfg" class="adm-rows">
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:connections.vision.service_help')"
                for="cnx-comp-url"
                >{{ t("admin:connections.engine.address") }}</label
              >
              <span class="sr-only">{{ t("admin:connections.vision.service_help") }}</span>
            </div>
            <input
              id="cnx-comp-url"
              v-model="adm.compressionCfg.endpoint_url"
              data-field="compression:endpoint_url"
              :placeholder="t('admin:connections.vision.url_placeholder')"
              class="set-input font-mono text-xs"
            />
          </div>
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:connections.vision.model_help')"
                for="cnx-comp-model"
                >{{ t("admin:connections.engine.model") }}</label
              >
              <span class="sr-only">{{ t("admin:connections.vision.model_help") }}</span>
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              <input
                id="cnx-comp-model"
                v-model="adm.compressionCfg.endpoint_model"
                data-field="compression:endpoint_model"
                :placeholder="t('admin:connections.vision.model_placeholder')"
                class="set-input font-mono text-xs flex-1 min-w-[10rem]"
              />
              <input
                v-model.number="adm.compressionCfg.endpoint_timeout_sec"
                data-field="compression:endpoint_timeout_sec"
                type="number"
                min="10"
                max="600"
                :aria-label="t('admin:connections.engine.timeout_aria')"
                class="set-input adm-num--sm"
              />
              <span class="adm-unit">{{ t("admin:fields.unit_s") }}</span>
            </div>
          </div>
        </div>
        <div v-else class="px-5 py-6"><div class="adm-skeleton w-48"></div></div>
      </section>

      <section v-if="adm.adminTab === 'vision'" id="vision" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-scan adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:connections.vision.title") }}</h3>
            <span class="sr-only">{{ t("admin:connections.vision.help") }}</span>
          </div>
        </header>
        <div v-if="adm.configForm && adm.configForm.vision" class="adm-rows">
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:connections.vision.url_help')"
                for="cnx-vision-url"
                >{{ t("admin:connections.engine.address") }}</label
              >
              <span class="sr-only">{{ t("admin:connections.vision.url_help") }}</span>
            </div>
            <input
              id="cnx-vision-url"
              v-model="adm.configForm.vision.endpoint_url"
              data-field="config:vision.endpoint_url"
              :placeholder="t('admin:connections.vision.parse_placeholder')"
              class="set-input font-mono text-xs"
            />
          </div>

          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:connections.vision.format_help')"
                for="cnx-vision-format"
                >{{ t("admin:connections.vision.format") }}</label
              >
              <span class="sr-only">{{ t("admin:connections.vision.format_help") }}</span>
            </div>
            <select
              id="cnx-vision-format"
              v-model="adm.configForm.vision.format"
              data-field="config:vision.format"
              class="set-select w-full max-w-sm"
            >
              <option value="omniparser">{{ t("admin:connections.vision.omniparser") }}</option>
              <option value="florence">{{ t("admin:connections.vision.florence") }}</option>
              <option value="grounding-dino">{{ t("admin:connections.vision.dino") }}</option>
              <option value="nvidia-locate-anything">{{ t("admin:connections.vision.nvidia") }}</option>
              <option value="llm-chat">{{ t("admin:connections.vision.llm") }}</option>
              <option value="custom">{{ t("admin:connections.vision.custom") }}</option>
            </select>
          </div>

          <div v-if="adm.configForm.vision.format === 'llm-chat'" class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:connections.vision.model_router_help')"
                for="cnx-vision-model"
                >{{ t("admin:connections.engine.model") }}</label
              >
              <span class="sr-only">{{ t("admin:connections.vision.model_router_help") }}</span>
            </div>
            <input
              id="cnx-vision-model"
              v-model="adm.configForm.vision.model"
              data-field="config:vision.model"
              :placeholder="t('admin:connections.vision.model_vision_placeholder')"
              class="set-input font-mono text-xs max-w-sm"
            />
          </div>

          <div v-if="adm.configForm.vision.format === 'llm-chat'" class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:connections.vision.passes_help')"
                for="cnx-vision-passes"
                >{{ t("admin:connections.vision.passes") }}</label
              >
              <span class="sr-only">{{ t("admin:connections.vision.passes_help") }}</span>
            </div>
            <select
              id="cnx-vision-passes"
              v-model.number="adm.configForm.vision.passes"
              data-field="config:vision.passes"
              class="set-select w-full max-w-[16rem]"
            >
              <option :value="1">{{ t("admin:connections.vision.pass_fast") }}</option>
              <option :value="2">{{ t("admin:connections.vision.pass_exhaustive") }}</option>
            </select>
          </div>

          <div class="adm-row adm-row--top">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:connections.vision.hint_help')"
                for="cnx-vision-prompt"
                >{{ t("admin:connections.vision.hint") }}</label
              >
              <span class="sr-only">{{ t("admin:connections.vision.hint_help") }}</span>
            </div>
            <textarea
              id="cnx-vision-prompt"
              v-model="adm.configForm.vision.prompt"
              data-field="config:vision.prompt"
              rows="2"
              :placeholder="t('admin:connections.vision.hint_placeholder')"
              class="set-textarea"
            ></textarea>
          </div>

          <details class="adm-details">
            <summary>{{ t("admin:connections.vision.where_prompts") }}</summary>
            <p class="text-xs text-slate-500 mt-2 max-w-[68ch]">
              {{ t("admin:connections.vision.in_page") }}
              <button type="button" class="adm-link" @click="adm.goAdminPage('prompts')">
                {{ t("admin:connections.vision.prompts") }}</button>{{
                t("admin:connections.vision.entries")
              }}
              <code class="font-mono">{{ VISION_PROMPTS.detect }}</code>,
              <code class="font-mono">{{ VISION_PROMPTS.edge }}</code>
              {{ t("admin:connections.vision.and") }}
              <code class="font-mono">{{ VISION_PROMPTS.query }}</code>{{
                t("admin:connections.vision.llm_timeout")
              }}
            </p>
          </details>
        </div>
      </section>

      <section v-if="adm.adminTab === 'voice'" id="voice" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-microphone adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:connections.voice.title") }}</h3>
            <span class="sr-only">{{ t("admin:connections.voice.help") }}</span>
          </div>
        </header>
        <div v-if="adm.configForm && adm.configForm.voice" class="adm-rows">
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:connections.voice.enable_help')"
                for="cnx-voice-on"
                >{{ t("admin:connections.voice.activation") }}</label
              >
              <span class="sr-only">{{ t("admin:connections.voice.enable_help") }}</span>
            </div>
            <ConsoleSwitch
              id="cnx-voice-on"
              v-model="adm.configForm.voice.enabled"
              data-field="config:voice.enabled"
            />
          </div>

          <div class="adm-row adm-row--full">
            <ConsoleSubtabs
              v-model="tabVoice"
              :label="t('admin:connections.voice.settings_label')"
              page="voice"
              :tabs="tabsVoice"
            />
          </div>
          <div
            v-show="onTab('voice', 'dictee')"
            id="onglet-voice-dictee"
            class="adm-onglet"
            role="tabpanel"
            aria-labelledby="onglet-bouton-voice-dictee"
          >
            <div v-if="adm.configForm.voice.stt" class="adm-row adm-row--full">
              <span class="text-sm font-medium text-slate-700">{{
                t("admin:connections.voice.recognition")
              }}</span>
            </div>

            <template v-if="adm.configForm.voice.stt">
              <div class="adm-row">
                <label class="adm-row__label" for="cnx-voice-stt-url">{{
                  t("admin:connections.engine.address")
                }}</label>
                <input
                  id="cnx-voice-stt-url"
                  v-model="adm.configForm.voice.stt.endpoint_url"
                  data-field="config:voice.stt.endpoint_url"
                  :placeholder="t('admin:connections.voice.stt_placeholder')"
                  :title="t('admin:connections.voice.stt_help')"
                  class="set-input font-mono text-xs"
                />
              </div>

              <div class="adm-row">
                <label class="adm-row__label" for="cnx-voice-stt-fmt">{{
                  t("admin:connections.voice.format")
                }}</label>
                <select
                  id="cnx-voice-stt-fmt"
                  v-model="adm.configForm.voice.stt.format"
                  data-field="config:voice.stt.format"
                  class="set-select w-full max-w-sm"
                >
                  <option value="whisper.cpp">{{ t("admin:connections.voice.whisper") }}</option>
                  <option value="openai">{{ t("admin:connections.voice.openai_compatible") }}</option>
                  <option value="llama-audio">{{ t("admin:connections.voice.llama_server") }}</option>
                </select>
              </div>

              <div class="adm-row">
                <label class="adm-row__label" for="cnx-voice-lang">{{
                  t("admin:connections.voice.language")
                }}</label>
                <input
                  id="cnx-voice-lang"
                  v-model="adm.configForm.voice.stt.language"
                  data-field="config:voice.stt.language"
                  :placeholder="t('admin:connections.voice.language_placeholder')"
                  :title="t('admin:connections.voice.language_help')"
                  class="set-input adm-num font-mono text-xs"
                />
              </div>

              <div v-if="adm.configForm.voice.stt.endpoint_url" class="adm-row">
                <div>
                  <label
                    class="adm-row__label"
                    :title="t('admin:connections.voice.read_from_server')"
                    for="cnx-voice-stt-model"
                    >{{ t("admin:connections.engine.model") }}</label
                  >
                  <span class="sr-only">{{ t("admin:connections.voice.read_from_server") }}</span>
                </div>
                <div class="flex items-center gap-2">
                  <span
                    v-if="adm.configForm.voice.stt.format === 'whisper.cpp'"
                    class="text-sm text-slate-600"
                    :title="adm.voiceModels.stt.detail"
                  >
                    {{
                      adm.voiceModels.stt.state === "err"
                        ? adm.voiceModels.stt.error
                        : t("admin:connections.voice.default_loaded")
                    }}
                  </span>
                  <template v-else>
                    <select
                      v-if="adm.voiceModels.stt.models.length"
                      id="cnx-voice-stt-model"
                      v-model="adm.configForm.voice.stt.model"
                      data-field="config:voice.stt.model"
                      class="set-select w-full max-w-sm font-mono text-xs"
                    >
                      <option
                        v-if="
                          adm.configForm.voice.stt.model &&
                          !adm.voiceModels.stt.models.some((m) => m.id === adm.configForm?.voice.stt.model)
                        "
                        :value="adm.configForm.voice.stt.model"
                      >
                        {{
                          t("admin:connections.voice.absent_from_server", {
                            name: adm.configForm.voice.stt.model,
                          })
                        }}
                      </option>
                      <option v-for="m in adm.voiceModels.stt.models" :key="m.id" :value="m.id">
                        {{ m.label || m.id }}
                      </option>
                    </select>
                    <input
                      v-else
                      id="cnx-voice-stt-model"
                      v-model="adm.configForm.voice.stt.model"
                      data-field="config:voice.stt.model"
                      :placeholder="t('admin:connections.voice.model_placeholder')"
                      :title="adm.voiceModels.stt.error || t('admin:connections.voice.list_unavailable')"
                      class="set-input font-mono text-xs"
                    />
                  </template>
                  <button
                    type="button"
                    :disabled="adm.voiceModels.stt.state === 'busy'"
                    class="adm-btn adm-btn--icon"
                    :title="t('admin:connections.voice.reread_title')"
                    :aria-label="t('admin:connections.voice.reread_models')"
                    @click="adm.loadVoiceModels('stt')"
                  >
                    <i
                      class="ph ph-arrows-clockwise"
                      :class="adm.voiceModels.stt.state === 'busy' ? 'animate-spin' : ''"
                      aria-hidden="true"
                    ></i>
                  </button>
                </div>
              </div>
              <div
                v-if="
                  adm.configForm.voice.stt.endpoint_url &&
                  adm.configForm.voice.stt.endpoint_url.startsWith('https')
                "
                class="adm-row"
              >
                <label class="adm-row__label" for="cnx-voice-stt-verify">{{
                  t("admin:connections.voice.certificate")
                }}</label>
                <ConsoleSwitch
                  id="cnx-voice-stt-verify"
                  v-model="adm.configForm.voice.stt.verify"
                  data-field="config:voice.stt.verify"
                  :on-label="t('admin:connections.voice.verified')"
                  :off-label="t('admin:connections.voice.unverified_selfsigned')"
                />
              </div>

              <div class="adm-row adm-row--top">
                <div>
                  <label
                    class="adm-row__label"
                    :title="t('admin:connections.voice.vocabulary_help')"
                    for="cnx-voice-prompt"
                    >{{ t("admin:connections.voice.vocabulary") }}</label
                  >
                  <span class="sr-only">{{ t("admin:connections.voice.vocabulary_help") }}</span>
                </div>
                <textarea
                  id="cnx-voice-prompt"
                  v-model="adm.configForm.voice.stt.prompt"
                  data-field="config:voice.stt.prompt"
                  rows="2"
                  :placeholder="t('admin:connections.voice.vocabulary_placeholder')"
                  class="set-textarea font-mono text-xs"
                ></textarea>
              </div>

              <div class="adm-row">
                <label class="adm-row__label" for="cnx-voice-stt-token">{{
                  t("admin:connections.voice.token")
                }}</label>
                <input
                  id="cnx-voice-stt-token"
                  v-model="adm.configForm.voice.stt.token"
                  data-field="config:voice.stt.token"
                  type="password"
                  autocomplete="new-password"
                  :placeholder="t('admin:connections.voice.optional_lower')"
                  class="set-input font-mono text-xs"
                />
              </div>
            </template>
          </div>

          <div
            v-show="onTab('voice', 'lecture')"
            id="onglet-voice-lecture"
            class="adm-onglet"
            role="tabpanel"
            aria-labelledby="onglet-bouton-voice-lecture"
          >
            <div v-if="adm.configForm.voice.tts" class="adm-row adm-row--full">
              <span class="text-sm font-medium text-slate-700">{{
                t("admin:connections.voice.synthesis")
              }}</span>
            </div>

            <template v-if="adm.configForm.voice.tts">
              <div class="adm-row">
                <label class="adm-row__label" for="cnx-voice-tts-url">{{
                  t("admin:connections.engine.address")
                }}</label>
                <input
                  id="cnx-voice-tts-url"
                  v-model="adm.configForm.voice.tts.endpoint_url"
                  data-field="config:voice.tts.endpoint_url"
                  :placeholder="t('admin:connections.voice.tts_placeholder')"
                  :title="t('admin:connections.voice.tts_help')"
                  class="set-input font-mono text-xs"
                />
              </div>

              <div class="adm-row">
                <label class="adm-row__label" for="cnx-voice-tts-fmt">{{
                  t("admin:connections.voice.format")
                }}</label>
                <select
                  id="cnx-voice-tts-fmt"
                  v-model="adm.configForm.voice.tts.format"
                  data-field="config:voice.tts.format"
                  class="set-select w-full max-w-sm"
                >
                  <option value="elpis-tts">{{ t("admin:connections.voice.elpis_piper") }}</option>
                  <option value="piper-http">{{ t("admin:connections.voice.piper") }}</option>
                  <option value="openai">{{ t("admin:connections.voice.openai_compatible") }}</option>
                </select>
              </div>

              <div v-if="adm.configForm.voice.tts.format === 'openai'" class="adm-row">
                <label class="adm-row__label" for="cnx-voice-tts-model">{{
                  t("admin:connections.engine.model")
                }}</label>
                <div class="flex items-center gap-2">
                  <select
                    v-if="adm.voiceModels.tts.models.length"
                    id="cnx-voice-tts-model"
                    v-model="adm.configForm.voice.tts.model"
                    data-field="config:voice.tts.model"
                    class="set-select w-full max-w-sm font-mono text-xs"
                  >
                    <option v-if="!adm.configForm.voice.tts.model" value="" disabled>
                      {{ t("admin:connections.voice.choose") }}
                    </option>
                    <option v-for="m in adm.voiceModels.tts.models" :key="m.id" :value="m.id">
                      {{ m.label || m.id }}
                    </option>
                  </select>
                  <input
                    v-else
                    id="cnx-voice-tts-model"
                    v-model="adm.configForm.voice.tts.model"
                    data-field="config:voice.tts.model"
                    :placeholder="t('admin:connections.voice.tts_model_placeholder')"
                    :title="adm.voiceModels.tts.error || t('admin:connections.voice.list_unavailable')"
                    class="set-input font-mono text-xs"
                  />
                  <button
                    type="button"
                    :disabled="adm.voiceModels.tts.state === 'busy'"
                    class="adm-btn adm-btn--icon"
                    :title="t('admin:connections.voice.reread_title')"
                    :aria-label="t('admin:connections.voice.reread_models')"
                    @click="adm.loadVoiceModels('tts')"
                  >
                    <i
                      class="ph ph-arrows-clockwise"
                      :class="adm.voiceModels.tts.state === 'busy' ? 'animate-spin' : ''"
                      aria-hidden="true"
                    ></i>
                  </button>
                </div>
              </div>

              <div class="adm-row">
                <div>
                  <label class="adm-row__label" for="cnx-voice-voix">{{
                    t("admin:connections.voice.voice")
                  }}</label>
                  <p v-if="adm.configForm.voice.tts.format !== 'openai'" class="adm-row__hint">
                    {{ t("admin:connections.voice.read_from_server_f") }}
                  </p>
                </div>
                <div class="flex items-center gap-2">
                  <select
                    v-if="adm.configForm.voice.tts.format !== 'openai' && adm.voiceModels.tts.models.length"
                    id="cnx-voice-voix"
                    v-model="adm.configForm.voice.tts.voice"
                    data-field="config:voice.tts.voice"
                    class="set-select w-full max-w-sm font-mono text-xs"
                  >
                    <option
                      v-if="
                        adm.configForm.voice.tts.voice &&
                        !adm.voiceModels.tts.models.some((m) => m.id === adm.configForm?.voice.tts.voice)
                      "
                      :value="adm.configForm.voice.tts.voice"
                    >
                      {{
                        t("admin:connections.voice.absent_voice", { name: adm.configForm.voice.tts.voice })
                      }}
                    </option>
                    <option v-for="m in adm.voiceModels.tts.models" :key="m.id" :value="m.id">
                      {{ m.label || m.id }}
                    </option>
                  </select>
                  <input
                    v-else
                    id="cnx-voice-voix"
                    v-model="adm.configForm.voice.tts.voice"
                    data-field="config:voice.tts.voice"
                    :placeholder="
                      adm.configForm.voice.tts.format === 'openai' ? 'alloy' : 'fr_FR-siwis-medium'
                    "
                    :title="
                      adm.configForm.voice.tts.format === 'openai'
                        ? t('admin:connections.voice.voice_hint')
                        : adm.voiceModels.tts.error || t('admin:connections.voice.list_unavailable')
                    "
                    class="set-input font-mono text-xs"
                  />
                  <button
                    v-if="adm.configForm.voice.tts.format !== 'openai'"
                    type="button"
                    :disabled="adm.voiceModels.tts.state === 'busy'"
                    class="adm-btn adm-btn--icon"
                    :title="t('admin:connections.voice.reread_title')"
                    :aria-label="t('admin:connections.voice.reread_voices')"
                    @click="adm.loadVoiceModels('tts')"
                  >
                    <i
                      class="ph ph-arrows-clockwise"
                      :class="adm.voiceModels.tts.state === 'busy' ? 'animate-spin' : ''"
                      aria-hidden="true"
                    ></i>
                  </button>
                </div>
              </div>

              <div class="adm-row">
                <label class="adm-row__label" for="cnx-voice-vitesse">{{
                  t("admin:connections.voice.speed")
                }}</label>
                <ConsoleNumberField
                  id="cnx-voice-vitesse"
                  v-model="adm.configForm.voice.tts.speed"
                  data-field="config:voice.tts.speed"
                  min="0.5"
                  max="2"
                  step="0.1"
                  :title="t('admin:connections.voice.speed_help')"
                  unit="×"
                />
              </div>

              <div class="adm-row">
                <label class="adm-row__label" for="cnx-voice-tts-token">{{
                  t("admin:connections.voice.token")
                }}</label>
                <input
                  id="cnx-voice-tts-token"
                  v-model="adm.configForm.voice.tts.token"
                  data-field="config:voice.tts.token"
                  type="password"
                  autocomplete="new-password"
                  :placeholder="t('admin:connections.voice.optional_lower')"
                  :title="t('admin:connections.voice.token_help')"
                  class="set-input font-mono text-xs"
                />
              </div>
              <div
                v-if="
                  adm.configForm.voice.tts.endpoint_url &&
                  adm.configForm.voice.tts.endpoint_url.startsWith('https')
                "
                class="adm-row"
              >
                <label class="adm-row__label" for="cnx-voice-tts-verify">{{
                  t("admin:connections.voice.certificate")
                }}</label>
                <ConsoleSwitch
                  id="cnx-voice-tts-verify"
                  v-model="adm.configForm.voice.tts.verify"
                  data-field="config:voice.tts.verify"
                  :on-label="t('admin:connections.voice.verified')"
                  :off-label="t('admin:connections.voice.unverified_selfsigned')"
                />
              </div>
            </template>
          </div>

          <div class="adm-row adm-row--top">
            <div>
              <span class="adm-row__label" :title="t('admin:connections.voice.check_help')">{{
                t("admin:connections.voice.check")
              }}</span>
              <span class="sr-only">{{ t("admin:connections.voice.check_help") }}</span>
            </div>
            <div>
              <button
                type="button"
                :disabled="adm.voiceTest.state === 'busy'"
                class="adm-btn adm-tool"
                @click="adm.testVoiceConnection"
              >
                <i
                  class="ph"
                  :class="adm.voiceTest.state === 'busy' ? 'ph-circle-notch animate-spin' : 'ph-pulse'"
                  aria-hidden="true"
                ></i>
                {{
                  adm.voiceTest.state === "busy"
                    ? t("admin:connections.connector.testing")
                    : t("admin:connections.voice.test_both")
                }}
              </button>

              <div v-if="adm.voiceTest.state === 'done'" class="mt-3 space-y-2">
                <div
                  v-for="part in adm.voiceTest.parts"
                  :key="part.id"
                  class="p-3 rounded-lg border"
                  :class="part.ok ? 'bg-emerald-50 border-emerald-200' : 'bg-rose-50 border-rose-200'"
                >
                  <div class="flex items-start gap-2">
                    <i
                      class="ph text-base shrink-0 mt-0.5"
                      :class="part.ok ? 'ph-check-circle text-emerald-600' : 'ph-x-circle text-rose-600'"
                      aria-hidden="true"
                    ></i>
                    <div class="min-w-0">
                      <div
                        class="text-sm font-medium"
                        :class="part.ok ? 'text-emerald-900' : 'text-rose-900'"
                      >
                        {{ part.title }}
                      </div>
                      <p
                        class="mt-1 text-xs break-words"
                        :class="part.ok ? 'text-emerald-800' : 'text-rose-800'"
                      >
                        {{ part.detail }}
                      </p>
                    </div>
                  </div>
                </div>
                <p v-if="!adm.voiceTest.allOk" class="text-xs text-slate-500">
                  {{ t("admin:connections.voice.check_hint") }}
                </p>
                <ul
                  v-if="adm.voiceTest.warnings && adm.voiceTest.warnings.length"
                  class="p-3 rounded-lg bg-amber-50 border border-amber-200 space-y-1"
                >
                  <li
                    v-for="w in adm.voiceTest.warnings"
                    :key="w"
                    class="flex items-start gap-2 text-xs text-amber-800"
                  >
                    <i class="ph ph-warning shrink-0 mt-0.5" aria-hidden="true"></i><span>{{ w }}</span>
                  </li>
                </ul>
              </div>

              <div
                v-else-if="adm.voiceTest.state === 'err'"
                class="mt-3 p-3 rounded-lg bg-rose-50 border border-rose-200"
              >
                <p class="text-xs text-rose-800 break-words">{{ adm.voiceTest.error }}</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section v-if="adm.adminTab === 'images'" id="images" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-image adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:connections.images.title") }}</h3>
            <span class="sr-only">{{ t("admin:connections.images.help") }}</span>
          </div>
        </header>
        <div v-if="adm.configForm && adm.configForm.image" class="adm-rows">
          <div class="adm-row">
            <label
              class="adm-row__label"
              for="cnx-image-on"
              :title="t('admin:connections.images.enable_help')"
              >{{ t("admin:connections.voice.activation") }}</label
            >
            <ConsoleSwitch
              id="cnx-image-on"
              v-model="adm.configForm.image.enabled"
              data-field="config:image.enabled"
            />
          </div>

          <div class="adm-row adm-row--full">
            <ConsoleSubtabs
              v-model="tabImages"
              :label="t('admin:connections.images.settings_label')"
              page="images"
              :tabs="tabsImages"
            />
          </div>
          <div
            v-show="onTab('images', 'connexion')"
            id="onglet-images-connexion"
            class="adm-onglet"
            role="tabpanel"
            aria-labelledby="onglet-bouton-images-connexion"
          >
            <div class="adm-row adm-row--full">
              <span class="text-sm font-medium text-slate-700">{{
                t("admin:connections.images.connection")
              }}</span>
            </div>
            <div class="adm-row">
              <label class="adm-row__label" for="cnx-image-provider">{{
                t("admin:connections.images.engine")
              }}</label>
              <select
                id="cnx-image-provider"
                v-model="adm.configForm.image.provider"
                data-field="config:image.provider"
                class="set-select w-full max-w-sm"
              >
                <option value="sdcpp">{{ t("admin:connections.images.sd_server") }}</option>
                <option value="openai">{{ t("admin:connections.voice.openai_compatible") }}</option>
              </select>
            </div>
            <div class="adm-row">
              <label class="adm-row__label" for="cnx-image-url">{{
                t("admin:connections.engine.address")
              }}</label>
              <input
                id="cnx-image-url"
                v-model="adm.configForm.image.url"
                data-field="config:image.url"
                :placeholder="
                  adm.configForm.image.provider === 'openai'
                    ? 'https://images.lan/v1'
                    : 'http://machine-gpu:8083'
                "
                :title="t('admin:connections.images.url_help')"
                class="set-input font-mono text-xs"
              />
            </div>

            <div class="adm-row">
              <label
                class="adm-row__label"
                for="cnx-image-key"
                :title="
                  adm.configForm.image.provider === 'openai'
                    ? t('admin:connections.images.key_help_sent')
                    : t('admin:connections.images.key_help_optional')
                "
                >{{ t("admin:connections.images.key") }}</label
              >
              <div class="flex items-center gap-2 min-w-0">
                <input
                  id="cnx-image-key"
                  v-model="adm.imageKey.draft"
                  type="password"
                  autocomplete="new-password"
                  :placeholder="
                    adm.imageKey.has
                      ? t('admin:connections.images.key_saved_replace')
                      : adm.imageKey.stale
                        ? t('admin:connections.images.reenter')
                        : t('admin:connections.engine.none')
                  "
                  class="set-input font-mono text-xs"
                  @keydown.enter.prevent="adm.saveImageKey(false)"
                />
                <span
                  v-if="!adm.imageKey.has && adm.imageKey.stale"
                  class="elpis-img-status is-warn whitespace-nowrap"
                  :title="t('admin:connections.images.key_other_address')"
                  data-image-key-stale
                  >{{ t("admin:connections.images.reenter") }}</span
                >
                <button
                  type="button"
                  class="adm-btn"
                  :disabled="!adm.imageKey.draft || adm.imageKey.state === 'busy'"
                  data-image-key-save
                  @click="adm.saveImageKey(false)"
                >
                  {{ t("common:actions.save") }}
                </button>
                <button
                  v-if="adm.imageKey.has"
                  type="button"
                  class="adm-btn adm-btn--icon"
                  :disabled="adm.imageKey.state === 'busy'"
                  :title="t('admin:connections.images.clear_key')"
                  :aria-label="t('admin:connections.images.clear_key')"
                  @click="adm.saveImageKey(true)"
                >
                  <i class="ph ph-trash" aria-hidden="true"></i>
                </button>
              </div>
            </div>
            <p v-if="adm.imageKey.state === 'err'" class="elpis-img-status is-err px-1">
              {{ adm.imageKey.error }}
            </p>
            <div v-if="adm.configForm.image.url" class="adm-row">
              <label
                class="adm-row__label"
                for="cnx-image-model"
                :title="t('admin:connections.voice.read_from_server')"
                >{{ t("admin:connections.engine.model") }}</label
              >
              <div class="flex items-center gap-2 min-w-0">
                <span
                  v-if="adm.configForm.image.provider === 'sdcpp'"
                  class="text-sm text-slate-600 font-mono truncate"
                  :title="adm.imageModels.error"
                >
                  {{
                    adm.imageModels.state === "err"
                      ? adm.imageModels.error
                      : (adm.imageModels.models[0] &&
                          (adm.imageModels.models[0].label || adm.imageModels.models[0].id)) ||
                        t("admin:connections.voice.default_loaded")
                  }}
                </span>
                <template v-else>
                  <select
                    v-if="adm.imageModels.models.length"
                    id="cnx-image-model"
                    v-model="adm.configForm.image.model"
                    data-field="config:image.model"
                    class="set-select w-full max-w-sm font-mono text-xs"
                  >
                    <option
                      v-if="
                        adm.configForm.image.model &&
                        !adm.imageModels.models.some((m) => m.id === adm.configForm?.image.model)
                      "
                      :value="adm.configForm.image.model"
                    >
                      {{
                        t("admin:connections.images.absent_from_server", { name: adm.configForm.image.model })
                      }}
                    </option>
                    <option v-for="m in adm.imageModels.models" :key="m.id" :value="m.id">
                      {{ m.label || m.id }}
                    </option>
                  </select>
                  <input
                    v-else
                    id="cnx-image-model"
                    v-model="adm.configForm.image.model"
                    data-field="config:image.model"
                    :placeholder="t('admin:connections.images.model_placeholder')"
                    :title="adm.imageModels.error || t('admin:connections.voice.list_unavailable')"
                    class="set-input font-mono text-xs"
                  />
                </template>
                <button
                  type="button"
                  :disabled="adm.imageModels.state === 'busy'"
                  class="adm-btn adm-btn--icon"
                  :title="t('admin:connections.voice.reread_title')"
                  :aria-label="t('admin:connections.voice.reread_models')"
                  @click="adm.loadImageModels()"
                >
                  <i
                    class="ph ph-arrows-clockwise"
                    :class="adm.imageModels.state === 'busy' ? 'animate-spin' : ''"
                    aria-hidden="true"
                  ></i>
                </button>
              </div>
            </div>
            <template v-if="adm.configForm.image.url && adm.configForm.image.url.startsWith('https')">
              <div class="adm-row">
                <label class="adm-row__label" for="cnx-image-verify">{{
                  t("admin:connections.voice.certificate")
                }}</label>
                <ConsoleSwitch
                  id="cnx-image-verify"
                  v-model="adm.configForm.image.verify"
                  data-field="config:image.verify"
                  :on-label="t('admin:connections.voice.verified')"
                  :off-label="t('admin:connections.images.unverified')"
                />
              </div>
              <div v-if="adm.configForm.image.verify" class="adm-row adm-row--top">
                <label
                  class="adm-row__label"
                  for="cnx-image-ca"
                  :title="t('admin:connections.images.ca_help')"
                  >{{ t("admin:connections.images.ca") }}</label
                >
                <textarea
                  id="cnx-image-ca"
                  v-model="adm.configForm.image.ca_pem"
                  data-field="config:image.ca_pem"
                  rows="2"
                  :placeholder="PEM_EXAMPLE"
                  class="set-textarea font-mono text-xs"
                ></textarea>
              </div>
            </template>
            <div class="adm-row adm-row--top">
              <span class="adm-row__label" :title="t('admin:connections.voice.check_help')">{{
                t("admin:connections.voice.check")
              }}</span>
              <div class="min-w-0">
                <button
                  type="button"
                  :disabled="adm.imageTest.state === 'busy' || !adm.configForm.image.url"
                  class="adm-btn adm-tool"
                  data-image-test
                  @click="adm.testImageEngine"
                >
                  <i
                    class="ph"
                    :class="adm.imageTest.state === 'busy' ? 'ph-circle-notch animate-spin' : 'ph-pulse'"
                    aria-hidden="true"
                  ></i>
                  {{
                    adm.imageTest.state === "busy"
                      ? t("admin:connections.images.testing")
                      : t("admin:connections.connector.test")
                  }}
                </button>
                <p
                  v-if="adm.imageTest.state === 'done' && adm.imageTest.res"
                  class="elpis-img-status mt-2"
                  :class="adm.imageTest.res.ok ? 'is-ok' : 'is-err'"
                  role="status"
                  data-image-test-result
                >
                  {{ adm.imageTestLine(adm.imageTest.res) }}
                </p>
                <p
                  v-else-if="adm.imageTest.state === 'err'"
                  class="elpis-img-status is-err mt-2"
                  role="status"
                >
                  ✗ {{ adm.imageTest.error }}
                </p>
                <ul
                  v-if="
                    adm.imageTest.state === 'done' &&
                    adm.imageTest.res &&
                    adm.imageTest.res.warnings &&
                    adm.imageTest.res.warnings.length
                  "
                  class="mt-1 space-y-0.5"
                >
                  <li v-for="w in adm.imageTest.res.warnings" :key="w" class="elpis-img-status is-warn">
                    ⚠ {{ w }}
                  </li>
                </ul>
                <p v-if="adm.imageTest.adjusted" class="elpis-img-status mt-1">
                  {{ t("admin:connections.images.limits_adjusted") }}
                </p>
              </div>
            </div>
          </div>

          <div
            v-show="onTab('images', 'limites')"
            id="onglet-images-limites"
            class="adm-onglet"
            role="tabpanel"
            aria-labelledby="onglet-bouton-images-limites"
          >
            <div class="adm-row adm-row--full">
              <span class="text-sm font-medium text-slate-700">{{
                t("admin:connections.images.limits")
              }}</span>
            </div>
            <div class="adm-row">
              <label
                class="adm-row__label"
                for="cnx-image-maxside"
                :title="t('admin:connections.images.max_side_help')"
                >{{ t("admin:connections.images.max_side") }}</label
              >
              <ConsoleNumberField
                id="cnx-image-maxside"
                v-model="adm.configForm.image.max_side"
                data-field="config:image.max_side"
                min="256"
                max="4096"
                step="64"
                unit="px"
              />
            </div>
            <div class="adm-row">
              <label
                class="adm-row__label"
                for="cnx-image-defside"
                :title="t('admin:connections.images.default_side_help')"
                >{{ t("admin:connections.images.default_side") }}</label
              >
              <select
                id="cnx-image-defside"
                v-model.number="adm.configForm.image.default_side"
                data-field="config:image.default_side"
                class="set-select w-full max-w-[10rem] font-mono text-xs"
              >
                <option v-for="v in adm.imageSideChoices" :key="v" :value="v">
                  {{ t("admin:connections.images.side_px", { value: v }) }}
                </option>
              </select>
            </div>
            <div class="adm-row">
              <label class="adm-row__label" for="cnx-image-n">{{
                t("admin:connections.images.per_request")
              }}</label>
              <ConsoleNumberField
                id="cnx-image-n"
                v-model="adm.configForm.image.max_n"
                data-field="config:image.max_n"
                min="1"
                max="8"
                unit="images"
              />
            </div>
            <div v-if="adm.configForm.image.provider === 'openai'" class="adm-row">
              <label
                class="adm-row__label"
                for="cnx-image-conc"
                :title="t('admin:connections.images.concurrent_help')"
                >{{ t("admin:connections.images.concurrent") }}</label
              >
              <input
                id="cnx-image-conc"
                v-model.number="adm.configForm.image.max_concurrent"
                data-field="config:image.max_concurrent"
                type="number"
                min="1"
                max="8"
                class="set-input adm-num"
              />
            </div>
            <div class="adm-row">
              <label
                class="adm-row__label"
                for="cnx-image-timeout"
                :title="t('admin:connections.images.timeout_help')"
                >{{ t("admin:connections.engine.timeout") }}</label
              >
              <ConsoleNumberField
                id="cnx-image-timeout"
                v-model="adm.configForm.image.timeout_sec"
                data-field="config:image.timeout_sec"
                min="10"
                max="1800"
                unit="s"
              />
            </div>
            <div v-if="adm.configForm.image.provider === 'openai'" class="adm-row">
              <label
                class="adm-row__label"
                for="cnx-image-policy"
                :title="t('admin:connections.images.sizes_fixed_help')"
                >{{ t("admin:connections.images.sizes") }}</label
              >
              <select
                id="cnx-image-policy"
                v-model="adm.configForm.image.size_policy"
                data-field="config:image.size_policy"
                class="set-select w-full max-w-[12rem]"
              >
                <option value="free">{{ t("admin:connections.images.sizes_free") }}</option>
                <option value="fixed">{{ t("admin:connections.images.sizes_fixed") }}</option>
              </select>
            </div>
            <div
              v-if="
                adm.configForm.image.provider === 'openai' && adm.configForm.image.size_policy === 'fixed'
              "
              class="adm-row"
            >
              <label
                class="adm-row__label"
                for="cnx-image-sizes"
                :title="t('admin:connections.images.list_help')"
                >{{ t("admin:connections.images.list") }}</label
              >
              <input
                id="cnx-image-sizes"
                :value="(adm.configForm.image.sizes || []).join(', ')"
                data-field="config:image.sizes"
                :placeholder="t('admin:connections.images.list_placeholder')"
                class="set-input font-mono text-xs"
                @change="adm.setImageSizesText(($event.target as HTMLInputElement).value)"
              />
            </div>
            <div v-if="adm.configForm.image.provider === 'sdcpp'" class="adm-row">
              <label
                class="adm-row__label"
                for="cnx-image-edit"
                :title="t('admin:connections.images.edit_help')"
                >{{ t("admin:connections.images.edit") }}</label
              >
              <select
                id="cnx-image-edit"
                v-model="adm.configForm.image.edit_mode"
                data-field="config:image.edit_mode"
                class="set-select w-full max-w-sm"
              >
                <option value="init">{{ t("admin:connections.images.edit_img2img") }}</option>
                <option value="ref">{{ t("admin:connections.images.edit_reference") }}</option>
              </select>
            </div>
          </div>

          <div
            v-show="onTab('images', 'acces')"
            id="onglet-images-acces"
            class="adm-onglet"
            role="tabpanel"
            aria-labelledby="onglet-bouton-images-acces"
          >
            <div class="adm-row adm-row--full">
              <span class="text-sm font-medium text-slate-700">{{
                t("admin:connections.images.access")
              }}</span>
            </div>
            <div class="adm-row adm-row--top">
              <span class="adm-row__label" :title="t('admin:connections.images.groups_help')">{{
                t("admin:connections.images.groups")
              }}</span>
              <div
                class="flex flex-wrap gap-1.5"
                role="group"
                :aria-label="t('admin:connections.images.groups_aria')"
                data-field="config:image.groups"
              >
                <button
                  type="button"
                  class="elpis-img-chip"
                  :aria-pressed="!(adm.configForm.image.groups || []).length ? 'true' : 'false'"
                  @click="adm.setImageGroups([])"
                >
                  {{ t("admin:connections.images.all") }}
                </button>
                <button
                  v-for="g in adm.groupsList"
                  :key="g.id"
                  type="button"
                  class="elpis-img-chip"
                  :aria-pressed="(adm.configForm.image.groups || []).includes(g.id) ? 'true' : 'false'"
                  @click="adm.toggleImageGroup(g.id)"
                >
                  {{ g.name }}
                </button>
                <span
                  v-for="gid in adm.imageGroupsMissing"
                  :key="'x' + gid"
                  class="elpis-img-chip is-gone"
                  :title="t('admin:connections.images.group_deleted')"
                  >#{{ gid }}
                  <button
                    type="button"
                    class="elpis-img-chip__x"
                    :aria-label="t('common:actions.remove')"
                    @click="adm.toggleImageGroup(gid)"
                  >
                    <i class="ph ph-x" aria-hidden="true"></i>
                  </button>
                </span>
              </div>
            </div>
            <div class="adm-row">
              <label
                class="adm-row__label"
                for="cnx-image-tool"
                :title="t('admin:connections.images.tool_help')"
                >{{ t("admin:connections.images.tool") }}</label
              >
              <ConsoleNumberField
                id="cnx-image-tool"
                v-model="adm.configForm.image.tool_max_calls"
                data-field="config:image.tool_max_calls"
                min="1"
                max="20"
                unit="appels/tour"
              />
            </div>
            <div class="adm-row">
              <label
                class="adm-row__label"
                for="cnx-image-enhance"
                :title="t('admin:connections.images.enrich_help')"
                >{{ t("admin:connections.images.enrich") }}</label
              >
              <ConsoleSwitch
                id="cnx-image-enhance"
                v-model="adm.configForm.image.enhance_enabled"
                data-field="config:image.enhance_enabled"
                :on-label="t('admin:connections.images.offered')"
                :off-label="t('admin:connections.images.removed')"
              />
            </div>
            <div class="adm-row">
              <label
                class="adm-row__label"
                for="cnx-image-keep"
                :title="t('admin:connections.images.keep_help')"
                >{{ t("admin:connections.images.keep") }}</label
              >
              <ConsoleNumberField
                id="cnx-image-keep"
                v-model="adm.configForm.image.keep_per_user"
                data-field="config:image.keep_per_user"
                min="1"
                max="1000"
                :unit="t('admin:connections.images.per_account')"
              />
            </div>
          </div>
        </div>
      </section>
      <VideoEngineCard v-if="adm.adminTab === 'images'" />

      <section v-if="adm.adminTab === 'mcp'" id="mcp" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-plug adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:connections.mcp.title") }}</h3>
            <span class="sr-only">{{ t("admin:connections.mcp.help") }}</span>
          </div>
        </header>
        <div v-if="adm.configForm && adm.configForm.mcp" class="adm-rows">
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:connections.mcp.folder_help')"
                for="cnx-mcp-dir"
                >{{ t("admin:connections.mcp.folder") }}</label
              >
              <span class="sr-only">{{ t("admin:connections.mcp.folder_help") }}</span>
            </div>
            <input
              id="cnx-mcp-dir"
              v-model="adm.configForm.mcp.servers_dir"
              data-field="config:mcp.servers_dir"
              :placeholder="t('admin:connections.mcp.folder_placeholder')"
              class="set-input font-mono text-xs"
            />
          </div>

          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:connections.mcp.cache_help')"
                for="cnx-mcp-ttl"
                >{{ t("admin:connections.mcp.cache") }}</label
              >
              <span class="sr-only">{{ t("admin:connections.mcp.cache_help") }}</span>
            </div>
            <ConsoleNumberField
              id="cnx-mcp-ttl"
              v-model="adm.configForm.mcp.tools_cache_ttl_sec"
              data-field="config:mcp.tools_cache_ttl_sec"
              min="0"
              max="86400"
              unit="s"
            />
          </div>
        </div>
      </section>

      <section v-if="adm.adminTab === 'mcp'" id="mcp-tokens" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-key adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:connections.mcp.tokens_title") }}</h3>
            <span class="sr-only">{{ t("admin:connections.mcp.tokens_help") }}</span>
          </div>
        </header>
        <div v-if="adm.configForm && adm.configForm.mcp && adm.configForm.mcp.tokens" class="adm-rows">
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:connections.mcp.tokens_enable_help')"
                for="cnx-tok-on"
                >{{ t("admin:connections.mcp.tokens") }}</label
              >
              <span class="sr-only">{{ t("admin:connections.mcp.tokens_enable_help") }}</span>
            </div>
            <ConsoleSwitch
              id="cnx-tok-on"
              v-model="adm.configForm.mcp.tokens.tools_enabled"
              data-field="config:mcp.tokens.tools_enabled"
              :on-label="t('admin:connections.mcp.enabled')"
              :off-label="t('admin:connections.mcp.disabled')"
            />
          </div>

          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:connections.mcp.families_help')"
                for="cnx-tok-fam"
                >{{ t("admin:connections.mcp.families") }}</label
              >
              <span class="sr-only">{{ t("admin:connections.mcp.families_help") }}</span>
            </div>
            <input
              id="cnx-tok-fam"
              v-model="adm.configForm.mcp.tokens.tools_families"
              data-field="config:mcp.tokens.tools_families"
              :placeholder="t('admin:connections.mcp.families_placeholder')"
              class="set-input font-mono text-xs"
            />
          </div>

          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:connections.mcp.max_duration_help')"
                for="cnx-tok-days"
                >{{ t("admin:connections.mcp.max_duration") }}</label
              >
              <span class="sr-only">{{ t("admin:connections.mcp.max_duration_help") }}</span>
            </div>
            <ConsoleNumberField
              id="cnx-tok-days"
              v-model="adm.configForm.mcp.tokens.max_days"
              data-field="config:mcp.tokens.max_days"
              min="0"
              max="3650"
              unit="jours"
            />
          </div>

          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:connections.mcp.per_account_help')"
                for="cnx-tok-max"
                >{{ t("admin:connections.mcp.per_account") }}</label
              >
              <span class="sr-only">{{ t("admin:connections.mcp.per_account_help") }}</span>
            </div>
            <input
              id="cnx-tok-max"
              v-model.number="adm.configForm.mcp.tokens.max_per_user"
              data-field="config:mcp.tokens.max_per_user"
              type="number"
              min="1"
              max="1000"
              class="set-input adm-num"
            />
          </div>
        </div>
      </section>

      <section v-if="adm.adminTab === 'mcp'" id="mcp-oauth" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-shield-check adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:connections.mcp.oauth_title") }}</h3>
            <span class="sr-only">{{ t("admin:connections.mcp.oauth_help") }}</span>
          </div>
        </header>
        <div v-if="adm.configForm && adm.configForm.mcp && adm.configForm.mcp.oauth" class="adm-rows">
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:connections.mcp.oauth_enable_help')"
                for="cnx-oa-on"
                >{{ t("admin:connections.mcp.oauth") }}</label
              >
              <span class="sr-only">{{ t("admin:connections.mcp.oauth_enable_help") }}</span>
            </div>
            <ConsoleSwitch
              id="cnx-oa-on"
              v-model="adm.configForm.mcp.oauth.enabled"
              data-field="config:mcp.oauth.enabled"
              :on-label="t('admin:connections.mcp.oauth_on')"
              :off-label="t('admin:connections.mcp.oauth_off')"
            />
          </div>

          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:connections.mcp.dynamic_help')"
                for="cnx-oa-dcr"
                >{{ t("admin:connections.mcp.dynamic") }}</label
              >
              <span class="sr-only">{{ t("admin:connections.mcp.dynamic_help") }}</span>
            </div>
            <ConsoleSwitch
              id="cnx-oa-dcr"
              v-model="adm.configForm.mcp.oauth.dcr_enabled"
              data-field="config:mcp.oauth.dcr_enabled"
              :on-label="t('admin:connections.mcp.dynamic_allowed')"
              :off-label="t('admin:connections.mcp.dynamic_refused')"
            />
          </div>

          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:connections.mcp.access_ttl_help')"
                for="cnx-oa-ttl"
                >{{ t("admin:connections.mcp.access_ttl") }}</label
              >
              <span class="sr-only">{{ t("admin:connections.mcp.access_ttl_help") }}</span>
            </div>
            <ConsoleNumberField
              id="cnx-oa-ttl"
              v-model="adm.configForm.mcp.oauth.access_ttl_s"
              data-field="config:mcp.oauth.access_ttl_s"
              min="300"
              max="86400"
              unit="secondes"
            />
          </div>

          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:connections.mcp.grant_ttl_help')"
                for="cnx-oa-days"
                >{{ t("admin:connections.mcp.grant_ttl") }}</label
              >
              <span class="sr-only">{{ t("admin:connections.mcp.grant_ttl_help") }}</span>
            </div>
            <ConsoleNumberField
              id="cnx-oa-days"
              v-model="adm.configForm.mcp.oauth.refresh_days"
              data-field="config:mcp.oauth.refresh_days"
              min="1"
              max="3650"
              unit="jours"
            />
          </div>

          <div class="adm-row">
            <div>
              <span class="adm-row__label">{{ t("admin:connections.mcp.clients") }}</span>
            </div>
            <div class="space-y-1.5 min-w-0">
              <p v-if="!adm.oauthClients.length" class="text-xs text-slate-500">
                {{ t("admin:connections.mcp.no_client") }}
              </p>
              <div
                v-for="c in adm.oauthClients"
                :key="c.client_id"
                class="flex items-center gap-2 text-xs min-w-0"
              >
                <span class="font-medium text-slate-700 truncate" :title="c.client_id">{{
                  c.name || c.client_id
                }}</span>
                <span class="text-slate-500 shrink-0"
                  >{{
                    c.kind === "dcr"
                      ? "dynamique"
                      : c.kind === "cimd"
                        ? t("admin:connections.mcp.document_https")
                        : "manuel"
                  }}
                  {{ t("admin:connections.mcp.grants", { count: c.grants }) }}</span
                >
                <button
                  type="button"
                  :title="t('admin:connections.mcp.delete_client')"
                  :aria-label="t('admin:connections.mcp.delete_client')"
                  class="ml-auto w-6 h-6 rounded text-slate-500 hover:bg-red-50 hover:text-red-600 flex items-center justify-center shrink-0"
                  @click="adm.deleteOauthClient(c)"
                >
                  <i class="ph ph-trash" aria-hidden="true"></i>
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section v-if="adm.adminTab === 'mcp'" id="mcp-manifest" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-toolbox adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:connections.mcp.default_tools") }}</h3>
            <span class="sr-only">{{ t("admin:connections.mcp.default_tools_help") }}</span>
          </div>
          <div class="ml-auto flex items-center gap-1.5">
            <select
              v-model="adm.mcpExportTransport"
              :aria-label="t('admin:connections.mcp.export_transport_aria')"
              class="text-xs px-2 py-1 rounded-md border border-slate-200 bg-white"
            >
              <option value="http">{{ t("admin:connections.mcp.http") }}</option>
              <option value="sse">{{ t("admin:connections.mcp.sse") }}</option>
              <option value="stdio">{{ t("admin:connections.mcp.stdio") }}</option>
            </select>
            <label
              class="text-xs text-slate-600 flex items-center gap-1"
              :title="t('admin:connections.mcp.insert_token_title')"
            >
              <input v-model="adm.mcpExportToken" type="checkbox" class="accent-blue-600" />
              {{ t("admin:connections.mcp.token") }}
            </label>
            <button
              type="button"
              :disabled="adm.mcpManifestBusy"
              class="adm-btn adm-tool adm-btn--sm"
              :title="t('admin:connections.mcp.export_title')"
              @click="adm.copyMcpExport"
            >
              <i class="ph ph-copy" aria-hidden="true"></i> {{ t("admin:connections.mcp.export") }}
            </button>
            <button
              type="button"
              :disabled="adm.mcpManifestBusy"
              class="adm-btn adm-tool adm-btn--sm"
              :title="t('admin:connections.mcp.reload_title')"
              @click="adm.reloadMcpManifest"
            >
              <i class="ph ph-arrow-clockwise" aria-hidden="true"></i> {{ t("common:actions.reload") }}
            </button>
          </div>
        </header>
        <div v-if="!adm.mcpManifest" class="text-xs text-slate-400 px-4 py-3">
          {{ t("common:states.loading") }}
        </div>
        <div v-else class="adm-rows">
          <div class="adm-row">
            <div>
              <span class="adm-row__label">{{ t("admin:connections.mcp.source") }}</span>
              <p class="adm-row__hint font-mono text-[11px] break-all">
                {{
                  adm.mcpManifest.source === "file"
                    ? adm.mcpManifest.path
                    : t("admin:connections.mcp.legacy_config")
                }}
              </p>
            </div>
            <span
              class="text-xs"
              :class="adm.mcpManifest.source === 'file' ? 'text-emerald-700' : 'text-amber-700'"
              >{{ adm.mcpManifest.source === "file" ? "fichier" : t("admin:connections.mcp.summary") }}</span
            >
          </div>
          <div v-if="adm.mcpManifest.errors && adm.mcpManifest.errors.length" class="adm-row">
            <div>
              <span class="adm-row__label text-red-700">{{ t("admin:connections.mcp.errors") }}</span>
              <ul class="adm-row__hint font-mono text-[11px]">
                <li v-for="e in adm.mcpManifest.errors" :key="e">{{ e }}</li>
              </ul>
            </div>
          </div>
          <div v-if="adm.mcpManifest.warnings && adm.mcpManifest.warnings.length" class="adm-row">
            <div>
              <span class="adm-row__label text-amber-700">{{ t("admin:connections.mcp.warnings") }}</span>
              <ul class="adm-row__hint font-mono text-[11px]">
                <li v-for="w in adm.mcpManifest.warnings" :key="w">{{ w }}</li>
              </ul>
            </div>
          </div>
          <div class="px-4 pb-3 overflow-x-auto">
            <table class="w-full text-xs">
              <thead>
                <tr class="text-left text-slate-500 border-b border-slate-200">
                  <th class="py-1.5 pr-3 font-semibold">{{ t("admin:connections.mcp.col_name") }}</th>
                  <th class="py-1.5 pr-3 font-semibold">{{ t("admin:connections.mcp.col_role") }}</th>
                  <th class="py-1.5 pr-3 font-semibold">{{ t("admin:connections.mcp.col_endpoints") }}</th>
                  <th class="py-1.5 pr-3 font-semibold">{{ t("admin:connections.mcp.col_families") }}</th>
                  <th class="py-1.5 pr-3 font-semibold">{{ t("admin:connections.mcp.col_default") }}</th>
                  <th class="py-1.5 pr-3 font-semibold">{{ t("admin:connections.mcp.col_state") }}</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="s in adm.mcpManifest.servers"
                  :key="s.name"
                  class="border-b border-slate-100 align-top"
                  :class="s.enabled ? '' : 'opacity-50'"
                >
                  <td class="py-1.5 pr-3 font-mono" :title="s.description">{{ s.name }}</td>
                  <td class="py-1.5 pr-3">{{ adm.mcpManifestRoleLabel(s.role) }}</td>
                  <td class="py-1.5 pr-3 font-mono text-[11px] break-all">
                    <template v-if="s.endpoints && (s.endpoints.http || s.endpoints.sse)">
                      <div v-if="s.endpoints.http">{{ s.endpoints.http }}</div>
                      <div v-if="s.endpoints.sse" class="text-slate-500">{{ s.endpoints.sse }}</div>
                      <div v-if="s.endpoints.stdio" class="text-slate-500">
                        {{
                          t("admin:connections.mcp.stdio_args", { args: s.endpoints.stdio.args.join(" ") })
                        }}
                      </div>
                    </template>
                    <template v-else>
                      {{ s.type }}<span v-if="s.url"> · {{ s.url }}</span
                      ><span v-else-if="s.command"> · {{ s.command }}</span>
                    </template>
                  </td>
                  <td class="py-1.5 pr-3 text-[11px]">
                    {{ s.families && s.families.length ? s.families.join(", ") : "—" }}
                  </td>
                  <td class="py-1.5 pr-3 text-[11px]">
                    {{
                      s.role === "external"
                        ? s.default_on_self
                          ? "oui"
                          : "non"
                        : s.default_on && s.default_on.length
                          ? s.default_on.join(", ")
                          : "—"
                    }}
                  </td>
                  <td class="py-1.5 pr-3">
                    <span v-if="!s.enabled" class="text-slate-500">{{
                      t("admin:connections.engine.disabled")
                    }}</span>
                    <span v-else-if="s.reachable === true" class="text-emerald-700">{{
                      t("admin:connections.mcp.reachable")
                    }}</span>
                    <span v-else-if="s.reachable === false" class="text-red-700"
                      >{{ t("admin:connections.mcp.unreachable")
                      }}<span v-if="s.fallback"> {{ t("admin:connections.mcp.stdio_fallback") }}</span></span
                    >
                    <span v-else class="text-slate-500">—</span>
                    <span
                      v-if="s.enabled && s.type !== 'stdio' && !s.has_token"
                      class="ml-1 text-amber-700"
                      :title="t('admin:connections.mcp.no_token_title')"
                      >{{ t("admin:connections.mcp.no_token") }}</span
                    >
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section v-if="adm.adminTab === 'vision'" id="desktop-targets" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-desktop adm-card__icon" aria-hidden="true"></i>
          <div class="min-w-0">
            <h3 class="adm-card__title">{{ t("admin:connections.desktop.title") }}</h3>
            <span class="sr-only">{{ t("admin:connections.desktop.help") }}</span>
          </div>
          <div class="adm-card__actions">
            <button type="button" class="adm-btn adm-tool" @click="adm.addDesktopTarget">
              <i class="ph ph-plus" aria-hidden="true"></i> {{ t("common:actions.add") }}
            </button>
          </div>
        </header>
        <div v-if="adm.configForm && adm.configForm.desktop" class="adm-rows">
          <div class="adm-row adm-row--full adm-row--top">
            <div v-if="!adm.configForm.desktop.targets.length" class="adm-empty">
              {{ t("admin:connections.desktop.none") }}
            </div>
            <div v-else class="space-y-2">
              <div
                v-for="(target, i) in adm.configForm.desktop.targets"
                :key="i"
                class="grid grid-cols-1 md:grid-cols-12 gap-2 items-center border border-slate-200 rounded-lg p-2.5"
              >
                <input
                  v-model="target.name"
                  :placeholder="t('admin:connections.desktop.name_placeholder')"
                  :aria-label="t('admin:connections.desktop.name_aria')"
                  class="md:col-span-2 set-input"
                />
                <select
                  v-model="target.os"
                  :aria-label="t('admin:connections.desktop.system_aria')"
                  class="md:col-span-2 set-select w-full"
                >
                  <option value="win">{{ t("admin:connections.desktop.windows") }}</option>
                  <option value="linux">{{ t("admin:connections.desktop.linux") }}</option>
                </select>
                <input
                  v-model="target.agent_url"
                  :placeholder="t('admin:connections.desktop.address_placeholder')"
                  :aria-label="t('admin:connections.desktop.address_aria')"
                  class="md:col-span-2 set-input font-mono text-xs"
                />
                <input
                  v-model="target.agent_token"
                  type="password"
                  autocomplete="new-password"
                  :placeholder="t('admin:connections.voice.token')"
                  :aria-label="t('admin:connections.desktop.token_aria')"
                  :title="t('admin:connections.desktop.token_title')"
                  class="md:col-span-2 set-input font-mono text-xs"
                />

                <select
                  :value="target.access || 'all'"
                  :aria-label="t('admin:connections.desktop.access_aria')"
                  class="md:col-span-2 set-select w-full"
                  :title="
                    (target.access || 'all') === 'list'
                      ? (target.allowed_users || []).length
                        ? t('admin:connections.desktop.accounts_title', {
                            names: target.allowed_users.join(', '),
                          })
                        : t('admin:connections.desktop.admins_only')
                      : t('admin:connections.desktop.any_account')
                  "
                  @change="
                    target.access = ($event.target as HTMLInputElement).value;
                    if (!Array.isArray(target.allowed_users)) target.allowed_users = [];
                  "
                >
                  <option value="all">{{ t("admin:connections.images.all") }}</option>
                  <option value="list">
                    {{
                      t("admin:connections.desktop.list_count", {
                        count: (target.allowed_users || []).length,
                      })
                    }}
                  </option>
                </select>
                <div class="md:col-span-2 flex items-center justify-end gap-2">
                  <label
                    class="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer"
                    :title="t('admin:connections.desktop.default_title')"
                  >
                    <input
                      type="radio"
                      name="desktop_default"
                      :checked="target.default"
                      class="text-blue-600 focus:ring-blue-500"
                      @change="adm.setDefaultTarget(i)"
                    />
                    {{ t("admin:connections.desktop.default") }}
                  </label>
                  <button
                    type="button"
                    :title="t('admin:connections.desktop.remove_title')"
                    class="adm-btn adm-btn--icon adm-btn--icon-danger"
                    @click="adm.removeDesktopTarget(i)"
                  >
                    <i class="ph ph-trash text-sm" aria-hidden="true"></i>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:connections.desktop.format_help')"
                for="cnx-shot-format"
                >{{ t("admin:connections.desktop.format") }}</label
              >
              <span class="sr-only">{{ t("admin:connections.desktop.format_help") }}</span>
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              <select
                id="cnx-shot-format"
                v-model="adm.configForm.desktop.screenshot_format"
                data-field="config:desktop.screenshot_format"
                class="set-select w-auto min-w-[9rem]"
              >
                <option value="png">{{ t("admin:connections.desktop.png") }}</option>
                <option value="jpeg">{{ t("admin:connections.desktop.jpeg") }}</option>
              </select>
              <template v-if="adm.configForm.desktop.screenshot_format === 'jpeg'">
                <span class="adm-unit">{{ t("admin:connections.desktop.quality") }}</span>
                <input
                  v-model.number="adm.configForm.desktop.screenshot_quality"
                  type="number"
                  min="40"
                  max="95"
                  data-field="config:desktop.screenshot_quality"
                  :aria-label="t('admin:connections.desktop.quality_aria')"
                  class="set-input adm-num--sm"
                />
              </template>
            </div>
          </div>

          <details class="adm-details">
            <summary>{{ t("admin:connections.desktop.install_title") }}</summary>
            <div class="mt-2 space-y-2">
              <p class="text-xs text-slate-500 max-w-[68ch]">
                {{ t("admin:connections.desktop.install_help") }}
              </p>
              <div class="flex items-center gap-2">
                <span class="text-xs font-medium text-slate-500 w-16 shrink-0">{{
                  t("admin:connections.desktop.linux")
                }}</span>
                <code class="adm-cmd">{{ adm.installShCmd }}</code>
                <button
                  type="button"
                  :title="t('admin:connections.desktop.copy_title')"
                  class="adm-btn adm-btn--icon"
                  @click="adm.copyInstallCmd(adm.installShCmd)"
                >
                  <i class="ph ph-copy text-sm" aria-hidden="true"></i>
                </button>
              </div>
              <div class="flex items-center gap-2">
                <span class="text-xs font-medium text-slate-500 w-16 shrink-0">{{
                  t("admin:connections.desktop.windows")
                }}</span>
                <code class="adm-cmd">{{ adm.installPs1Cmd }}</code>
                <button
                  type="button"
                  :title="t('admin:connections.desktop.copy_title')"
                  class="adm-btn adm-btn--icon"
                  @click="adm.copyInstallCmd(adm.installPs1Cmd)"
                >
                  <i class="ph ph-copy text-sm" aria-hidden="true"></i>
                </button>
              </div>
              <button
                type="button"
                class="adm-link inline-flex items-center gap-1.5"
                @click="adm.downloadAgentBundle"
              >
                <i class="ph ph-download-simple" aria-hidden="true"></i>
                {{ t("admin:connections.desktop.download") }}
              </button>
            </div>
          </details>
        </div>
      </section>
    </div>
  </div>
</template>
