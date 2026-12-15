<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SubagentsPage.vue — Sandbox › Subagents page: read-only and thinking per type, thinking budget, concurrent subagents and per-turn caps, the account web session. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import ConsoleSwitch from "./ConsoleSwitch.vue";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
</script>

<template>
  <div v-if="adm.adminTab === 'sandbox-agents'" class="animate-[fadeIn_0.2s]">
    <div class="space-y-6 min-w-0">
      <section id="sandbox-agents-ro" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-lock-simple adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:subagents.readonly.title") }}</h3>
            <p class="adm-card__hint">
              {{ t("admin:subagents.readonly.help") }}
            </p>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row" data-agent-type="explore">
            <div>
              <span class="adm-row__label font-mono" :title="t('admin:subagents.types.explore_help')">{{
                t("admin:subagents.types.explore")
              }}</span>
              <span class="sr-only">{{ t("admin:subagents.types.explore_help") }}</span>
            </div>
            <div class="flex items-center gap-6 flex-wrap">
              <ConsoleSwitch
                id="ag-ro-defaut-explore"
                v-model="adm.agentsConfig.read_only.defaults.explore"
                data-field="agents:read_only.defaults.explore"
                :aria-label="
                  t('admin:subagents.readonly.default_aria', { type: t('admin:subagents.types.explore') })
                "
                :text="t('admin:subagents.readonly.default')"
              />
              <ConsoleSwitch
                id="ag-ro-impose-explore"
                v-model="adm.agentsConfig.read_only.forced.explore"
                data-field="agents:read_only.forced.explore"
                :aria-label="
                  t('admin:subagents.readonly.enforce_aria', { type: t('admin:subagents.types.explore') })
                "
                :text="t('admin:subagents.readonly.enforce')"
              />
            </div>
          </div>
          <div class="adm-row" data-agent-type="implement">
            <div>
              <span class="adm-row__label font-mono" :title="t('admin:subagents.types.implement_help')">{{
                t("admin:subagents.types.implement")
              }}</span>
              <span class="sr-only">{{ t("admin:subagents.types.implement_help") }}</span>
            </div>
            <div class="flex items-center gap-6 flex-wrap">
              <ConsoleSwitch
                id="ag-ro-defaut-implement"
                v-model="adm.agentsConfig.read_only.defaults.implement"
                data-field="agents:read_only.defaults.implement"
                :aria-label="
                  t('admin:subagents.readonly.default_aria', { type: t('admin:subagents.types.implement') })
                "
                :text="t('admin:subagents.readonly.default')"
              />
              <ConsoleSwitch
                id="ag-ro-impose-implement"
                v-model="adm.agentsConfig.read_only.forced.implement"
                data-field="agents:read_only.forced.implement"
                :aria-label="
                  t('admin:subagents.readonly.enforce_aria', { type: t('admin:subagents.types.implement') })
                "
                :text="t('admin:subagents.readonly.enforce')"
              />
            </div>
          </div>
          <div class="adm-row" data-agent-type="verify">
            <div>
              <span class="adm-row__label font-mono" :title="t('admin:subagents.types.verify_help')">{{
                t("admin:subagents.types.verify")
              }}</span>
              <span class="sr-only">{{ t("admin:subagents.types.verify_help") }}</span>
            </div>
            <div class="flex items-center gap-6 flex-wrap">
              <ConsoleSwitch
                id="ag-ro-defaut-verify"
                v-model="adm.agentsConfig.read_only.defaults.verify"
                data-field="agents:read_only.defaults.verify"
                :aria-label="
                  t('admin:subagents.readonly.default_aria', { type: t('admin:subagents.types.verify') })
                "
                :text="t('admin:subagents.readonly.default')"
              />
              <ConsoleSwitch
                id="ag-ro-impose-verify"
                v-model="adm.agentsConfig.read_only.forced.verify"
                data-field="agents:read_only.forced.verify"
                :aria-label="
                  t('admin:subagents.readonly.enforce_aria', { type: t('admin:subagents.types.verify') })
                "
                :text="t('admin:subagents.readonly.enforce')"
              />
            </div>
          </div>
          <div class="adm-row" data-agent-type="web">
            <div>
              <span class="adm-row__label font-mono" :title="t('admin:subagents.types.web_help')">{{
                t("admin:subagents.types.web")
              }}</span>
              <span class="sr-only">{{ t("admin:subagents.types.web_help") }}</span>
            </div>
            <div class="flex items-center gap-6 flex-wrap">
              <ConsoleSwitch
                id="ag-ro-defaut-web"
                v-model="adm.agentsConfig.read_only.defaults.web"
                data-field="agents:read_only.defaults.web"
                :aria-label="
                  t('admin:subagents.readonly.default_aria', { type: t('admin:subagents.types.web') })
                "
                :text="t('admin:subagents.readonly.default')"
              />
              <ConsoleSwitch
                id="ag-ro-impose-web"
                v-model="adm.agentsConfig.read_only.forced.web"
                data-field="agents:read_only.forced.web"
                :aria-label="
                  t('admin:subagents.readonly.enforce_aria', { type: t('admin:subagents.types.web') })
                "
                :text="t('admin:subagents.readonly.enforce')"
              />
            </div>
          </div>
          <div class="adm-row" data-agent-type="pr">
            <div>
              <span class="adm-row__label font-mono" :title="t('admin:subagents.types.pr_help')">{{
                t("admin:subagents.types.pr")
              }}</span>
              <span class="sr-only">{{ t("admin:subagents.types.pr_help") }}</span>
            </div>
            <div class="flex items-center gap-6 flex-wrap">
              <ConsoleSwitch
                id="ag-ro-defaut-pr"
                v-model="adm.agentsConfig.read_only.defaults.pr"
                data-field="agents:read_only.defaults.pr"
                :aria-label="
                  t('admin:subagents.readonly.default_aria', { type: t('admin:subagents.types.pr') })
                "
                :text="t('admin:subagents.readonly.default')"
              />
              <ConsoleSwitch
                id="ag-ro-impose-pr"
                v-model="adm.agentsConfig.read_only.forced.pr"
                data-field="agents:read_only.forced.pr"
                :aria-label="
                  t('admin:subagents.readonly.enforce_aria', { type: t('admin:subagents.types.pr') })
                "
                :text="t('admin:subagents.readonly.enforce')"
              />
            </div>
          </div>
          <div class="adm-row" data-agent-type="custom">
            <div>
              <span class="adm-row__label" :title="t('admin:subagents.types.custom_help')">{{
                t("admin:subagents.types.custom")
              }}</span>
              <span class="sr-only">{{ t("admin:subagents.types.custom_help") }}</span>
            </div>
            <div class="flex items-center gap-6 flex-wrap">
              <ConsoleSwitch
                id="ag-ro-defaut-custom"
                v-model="adm.agentsConfig.read_only.defaults.custom"
                data-field="agents:read_only.defaults.custom"
                :aria-label="
                  t('admin:subagents.readonly.default_aria', { type: t('admin:subagents.types.custom') })
                "
                :text="t('admin:subagents.readonly.default')"
              />
              <ConsoleSwitch
                id="ag-ro-impose-custom"
                v-model="adm.agentsConfig.read_only.forced.custom"
                data-field="agents:read_only.forced.custom"
                :aria-label="
                  t('admin:subagents.readonly.enforce_aria', { type: t('admin:subagents.types.custom') })
                "
                :text="t('admin:subagents.readonly.enforce')"
              />
            </div>
          </div>
        </div>
      </section>

      <section id="sandbox-agents-thinking" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-brain adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:subagents.thinking.title") }}</h3>
            <p class="adm-card__hint">
              {{ t("admin:subagents.thinking.help") }}
            </p>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row" data-agent-type="explore">
            <div>
              <span class="adm-row__label font-mono" :title="t('admin:subagents.types.explore_help')">{{
                t("admin:subagents.types.explore")
              }}</span>
              <span class="sr-only">{{ t("admin:subagents.types.explore_help") }}</span>
            </div>
            <select
              id="ag-reflexion-explore"
              v-model="adm.agentsConfig.thinking.defaults.explore"
              data-field="agents:thinking.defaults.explore"
              :data-field-control="t('admin:subagents.thinking.title')"
              :aria-label="t('admin:subagents.thinking.aria', { type: t('admin:subagents.types.explore') })"
              class="set-select w-fit"
            >
              <option value="off">{{ t("admin:subagents.thinking.off") }}</option>
              <option value="on">{{ t("admin:subagents.thinking.on") }}</option>
              <option value="inherit">{{ t("admin:subagents.thinking.inherited") }}</option>
            </select>
          </div>
          <div class="adm-row" data-agent-type="implement">
            <div>
              <span class="adm-row__label font-mono" :title="t('admin:subagents.types.implement_help')">{{
                t("admin:subagents.types.implement")
              }}</span>
              <span class="sr-only">{{ t("admin:subagents.types.implement_help") }}</span>
            </div>
            <select
              id="ag-reflexion-implement"
              v-model="adm.agentsConfig.thinking.defaults.implement"
              data-field="agents:thinking.defaults.implement"
              :data-field-control="t('admin:subagents.thinking.title')"
              :aria-label="t('admin:subagents.thinking.aria', { type: t('admin:subagents.types.implement') })"
              class="set-select w-fit"
            >
              <option value="off">{{ t("admin:subagents.thinking.off") }}</option>
              <option value="on">{{ t("admin:subagents.thinking.on") }}</option>
              <option value="inherit">{{ t("admin:subagents.thinking.inherited") }}</option>
            </select>
          </div>
          <div class="adm-row" data-agent-type="verify">
            <div>
              <span class="adm-row__label font-mono" :title="t('admin:subagents.types.verify_help')">{{
                t("admin:subagents.types.verify")
              }}</span>
              <span class="sr-only">{{ t("admin:subagents.types.verify_help") }}</span>
            </div>
            <select
              id="ag-reflexion-verify"
              v-model="adm.agentsConfig.thinking.defaults.verify"
              data-field="agents:thinking.defaults.verify"
              :data-field-control="t('admin:subagents.thinking.title')"
              :aria-label="t('admin:subagents.thinking.aria', { type: t('admin:subagents.types.verify') })"
              class="set-select w-fit"
            >
              <option value="off">{{ t("admin:subagents.thinking.off") }}</option>
              <option value="on">{{ t("admin:subagents.thinking.on") }}</option>
              <option value="inherit">{{ t("admin:subagents.thinking.inherited") }}</option>
            </select>
          </div>
          <div class="adm-row" data-agent-type="web">
            <div>
              <span class="adm-row__label font-mono" :title="t('admin:subagents.types.web_help')">{{
                t("admin:subagents.types.web")
              }}</span>
              <span class="sr-only">{{ t("admin:subagents.types.web_help") }}</span>
            </div>
            <select
              id="ag-reflexion-web"
              v-model="adm.agentsConfig.thinking.defaults.web"
              data-field="agents:thinking.defaults.web"
              :data-field-control="t('admin:subagents.thinking.title')"
              :aria-label="t('admin:subagents.thinking.aria', { type: t('admin:subagents.types.web') })"
              class="set-select w-fit"
            >
              <option value="off">{{ t("admin:subagents.thinking.off") }}</option>
              <option value="on">{{ t("admin:subagents.thinking.on") }}</option>
              <option value="inherit">{{ t("admin:subagents.thinking.inherited") }}</option>
            </select>
          </div>
          <div class="adm-row" data-agent-type="pr">
            <div>
              <span class="adm-row__label font-mono" :title="t('admin:subagents.types.pr_help')">{{
                t("admin:subagents.types.pr")
              }}</span>
              <span class="sr-only">{{ t("admin:subagents.types.pr_help") }}</span>
            </div>
            <select
              id="ag-reflexion-pr"
              v-model="adm.agentsConfig.thinking.defaults.pr"
              data-field="agents:thinking.defaults.pr"
              :data-field-control="t('admin:subagents.thinking.title')"
              :aria-label="t('admin:subagents.thinking.aria', { type: t('admin:subagents.types.pr') })"
              class="set-select w-fit"
            >
              <option value="off">{{ t("admin:subagents.thinking.off") }}</option>
              <option value="on">{{ t("admin:subagents.thinking.on") }}</option>
              <option value="inherit">{{ t("admin:subagents.thinking.inherited") }}</option>
            </select>
          </div>
          <div class="adm-row" data-agent-type="custom">
            <div>
              <span class="adm-row__label" :title="t('admin:subagents.types.custom_help')">{{
                t("admin:subagents.types.custom")
              }}</span>
              <span class="sr-only">{{ t("admin:subagents.types.custom_help") }}</span>
            </div>
            <select
              id="ag-reflexion-custom"
              v-model="adm.agentsConfig.thinking.defaults.custom"
              data-field="agents:thinking.defaults.custom"
              :data-field-control="t('admin:subagents.thinking.title')"
              :aria-label="t('admin:subagents.thinking.aria', { type: t('admin:subagents.types.custom') })"
              class="set-select w-fit"
            >
              <option value="off">{{ t("admin:subagents.thinking.off") }}</option>
              <option value="on">{{ t("admin:subagents.thinking.on") }}</option>
              <option value="inherit">{{ t("admin:subagents.thinking.inherited") }}</option>
            </select>
          </div>
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:subagents.budget.help')"
                for="ag-reflexion-budget"
                >{{ t("admin:subagents.budget.title") }}</label
              >
              <span class="sr-only">{{ t("admin:subagents.budget.help") }}</span>
            </div>
            <div class="flex items-center gap-2">
              <input
                id="ag-reflexion-budget"
                v-model.number="adm.agentsConfig.thinking_budget_tokens"
                data-field="agents:thinking_budget_tokens"
                type="number"
                :min="adm.agentsBoundsThinking[0]"
                :max="adm.agentsBoundsThinking[1]"
                class="set-input adm-num font-mono"
              />
              <span class="adm-unit">{{
                t("admin:subagents.limits.tokens_range", {
                  min: adm.agentsBoundsThinking[0],
                  max: adm.agentsBoundsThinking[1],
                })
              }}</span>
            </div>
          </div>
          <p
            v-if="
              !Number.isInteger(adm.agentsConfig.thinking_budget_tokens) ||
              adm.agentsConfig.thinking_budget_tokens < adm.agentsBoundsThinking[0] ||
              adm.agentsConfig.thinking_budget_tokens > adm.agentsBoundsThinking[1]
            "
            role="alert"
            class="py-2 text-[11px] text-red-600 flex items-center gap-1.5"
          >
            <i class="ph ph-warning-circle shrink-0" aria-hidden="true"></i>
            {{
              t("admin:subagents.limits.integer_range", {
                min: adm.agentsBoundsThinking[0],
                max: adm.agentsBoundsThinking[1],
              })
            }}
          </p>
        </div>
      </section>

      <section id="sandbox-agents-plafonds" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-gauge adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:subagents.caps.title") }}</h3>
            <p class="adm-card__hint">
              {{ t("admin:subagents.caps.help") }}
            </p>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:subagents.caps.launches_help')"
                for="ag-taches-tour"
                >{{ t("admin:subagents.caps.launches") }}</label
              >
              <span class="sr-only">{{ t("admin:subagents.caps.launches_help") }}</span>
            </div>
            <div class="flex items-center gap-2">
              <input
                id="ag-taches-tour"
                v-model.number="adm.agentsConfig.max_tasks_per_turn"
                data-field="agents:max_tasks_per_turn"
                type="number"
                :min="adm.agentsBoundsTasks[0]"
                :max="adm.agentsBoundsTasks[1]"
                class="set-input adm-num font-mono"
              />
              <span class="adm-unit">{{
                t("admin:subagents.limits.range", {
                  min: adm.agentsBoundsTasks[0],
                  max: adm.agentsBoundsTasks[1],
                })
              }}</span>
            </div>
          </div>
          <p
            v-if="
              !Number.isInteger(adm.agentsConfig.max_tasks_per_turn) ||
              adm.agentsConfig.max_tasks_per_turn < adm.agentsBoundsTasks[0] ||
              adm.agentsConfig.max_tasks_per_turn > adm.agentsBoundsTasks[1]
            "
            role="alert"
            class="py-2 text-[11px] text-red-600 flex items-center gap-1.5"
          >
            <i class="ph ph-warning-circle shrink-0" aria-hidden="true"></i>
            {{
              t("admin:subagents.limits.integer_range", {
                min: adm.agentsBoundsTasks[0],
                max: adm.agentsBoundsTasks[1],
              })
            }}
          </p>
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:subagents.caps.tokens_help')"
                for="ag-jetons-tour"
                >{{ t("admin:subagents.caps.tokens") }}</label
              >
              <span class="sr-only">{{ t("admin:subagents.caps.tokens_help") }}</span>
            </div>
            <div class="flex items-center gap-2">
              <input
                id="ag-jetons-tour"
                v-model.number="adm.agentsConfig.max_child_tokens_per_turn"
                data-field="agents:max_child_tokens_per_turn"
                type="number"
                min="0"
                :max="adm.agentsBoundsTokens[1]"
                step="1000"
                class="set-input adm-num font-mono"
              />
              <span class="adm-unit">{{
                t("admin:subagents.limits.no_cap_or_range", {
                  min: adm.agentsBoundsTokens[0],
                  max: adm.agentsBoundsTokens[1],
                })
              }}</span>
            </div>
          </div>
          <p
            v-if="
              !Number.isInteger(adm.agentsConfig.max_child_tokens_per_turn) ||
              (adm.agentsConfig.max_child_tokens_per_turn !== 0 &&
                (adm.agentsConfig.max_child_tokens_per_turn < adm.agentsBoundsTokens[0] ||
                  adm.agentsConfig.max_child_tokens_per_turn > adm.agentsBoundsTokens[1]))
            "
            role="alert"
            class="py-2 text-[11px] text-red-600 flex items-center gap-1.5"
          >
            <i class="ph ph-warning-circle shrink-0" aria-hidden="true"></i>
            {{
              t("admin:subagents.limits.no_cap_or_integer_range", {
                min: adm.agentsBoundsTokens[0],
                max: adm.agentsBoundsTokens[1],
              })
            }}
          </p>
        </div>
      </section>

      <section id="sandbox-agents-fond" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-clock-countdown adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:subagents.background.title") }}</h3>
            <p class="adm-card__hint">
              {{ t("admin:subagents.background.help") }}
            </p>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:subagents.background.timeout_help')"
                for="ag-fond-delai"
                >{{ t("admin:subagents.background.timeout") }}</label
              >
              <span class="sr-only">{{ t("admin:subagents.background.timeout_help") }}</span>
            </div>
            <div class="flex items-center gap-2">
              <input
                id="ag-fond-delai"
                v-model.number="adm.agentsConfig.background_timeout_s"
                data-field="agents:background_timeout_s"
                type="number"
                :min="adm.agentsBoundsBackgroundDelay[0]"
                :max="adm.agentsBoundsBackgroundDelay[1]"
                step="60"
                class="set-input adm-num font-mono"
              />
              <span class="adm-unit">{{
                t("admin:subagents.limits.seconds_range", {
                  min: adm.agentsBoundsBackgroundDelay[0],
                  max: adm.agentsBoundsBackgroundDelay[1],
                })
              }}</span>
            </div>
          </div>
          <p
            v-if="
              !Number.isInteger(adm.agentsConfig.background_timeout_s) ||
              adm.agentsConfig.background_timeout_s < adm.agentsBoundsBackgroundDelay[0] ||
              adm.agentsConfig.background_timeout_s > adm.agentsBoundsBackgroundDelay[1]
            "
            role="alert"
            class="py-2 text-[11px] text-red-600 flex items-center gap-1.5"
          >
            <i class="ph ph-warning-circle shrink-0" aria-hidden="true"></i>
            {{
              t("admin:subagents.limits.integer_seconds_range", {
                min: adm.agentsBoundsBackgroundDelay[0],
                max: adm.agentsBoundsBackgroundDelay[1],
              })
            }}
          </p>
        </div>
      </section>
      <section id="sandbox-agents-navigateur" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-browser adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:subagents.browser.title") }}</h3>
            <p class="adm-card__hint">
              {{ t("admin:subagents.browser.help") }}
            </p>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row">
            <div>
              <span class="adm-row__label" :title="t('admin:subagents.browser.session_help')">{{
                t("admin:subagents.browser.session")
              }}</span>
              <span class="sr-only">{{ t("admin:subagents.browser.session_help") }}</span>
            </div>
            <ConsoleSwitch
              id="ag-session-web"
              v-model="adm.agentsConfig.user_browser_session_allowed"
              data-field="agents:user_browser_session_allowed"
              :aria-label="t('admin:subagents.browser.aria')"
              :text="t('admin:subagents.browser.allowed')"
            />
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
