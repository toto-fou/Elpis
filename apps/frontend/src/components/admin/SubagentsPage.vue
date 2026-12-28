<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SubagentsPage.vue — Sandbox › Subagents page: read-only and thinking per type, thinking budget, concurrent subagents and per-turn caps, the account web session. -->
<script setup lang="ts">
import { AGENT_TYPES } from "../../features/admin/agent-types";
import { useAdminDomain } from "../../features/admin/domain";
import BoundedRow from "./BoundedRow.vue";
import ConsoleRow from "./ConsoleRow.vue";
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
          <ConsoleRow
            v-for="(text, type) in AGENT_TYPES"
            :key="type"
            :mono="type !== 'custom'"
            :label="t(text.label)"
            :hint="t(text.hint)"
            :data-agent-type="type"
          >
            <div class="flex items-center gap-6 flex-wrap">
              <ConsoleSwitch
                :id="`ag-ro-defaut-${type}`"
                v-model="adm.agentsConfig.read_only.defaults[type]"
                :data-field="`agents:read_only.defaults.${type}`"
                :aria-label="t('admin:subagents.readonly.default_aria', { type: t(text.label) })"
                :text="t('admin:subagents.readonly.default')"
              />
              <ConsoleSwitch
                :id="`ag-ro-impose-${type}`"
                v-model="adm.agentsConfig.read_only.forced[type]"
                :data-field="`agents:read_only.forced.${type}`"
                :aria-label="t('admin:subagents.readonly.enforce_aria', { type: t(text.label) })"
                :text="t('admin:subagents.readonly.enforce')"
              />
            </div>
          </ConsoleRow>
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
          <ConsoleRow
            v-for="(text, type) in AGENT_TYPES"
            :key="type"
            :mono="type !== 'custom'"
            :label="t(text.label)"
            :hint="t(text.hint)"
            :data-agent-type="type"
          >
            <select
              :id="`ag-reflexion-${type}`"
              v-model="adm.agentsConfig.thinking.defaults[type]"
              :data-field="`agents:thinking.defaults.${type}`"
              :data-field-control="t('admin:subagents.thinking.title')"
              :aria-label="t('admin:subagents.thinking.aria', { type: t(text.label) })"
              class="set-select w-fit"
            >
              <option value="off">{{ t("admin:subagents.thinking.off") }}</option>
              <option value="on">{{ t("admin:subagents.thinking.on") }}</option>
              <option value="inherit">{{ t("admin:subagents.thinking.inherited") }}</option>
            </select>
          </ConsoleRow>
          <BoundedRow
            id="ag-reflexion-budget"
            v-model="adm.agentsConfig.thinking_budget_tokens"
            data-field="agents:thinking_budget_tokens"
            :label="t('admin:subagents.budget.title')"
            :hint="t('admin:subagents.budget.help')"
            :bounds="adm.agentsBoundsThinking"
            unit-key="admin:subagents.limits.tokens_range"
            error-key="admin:subagents.limits.integer_range"
          />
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
          <BoundedRow
            id="ag-taches-tour"
            v-model="adm.agentsConfig.max_tasks_per_turn"
            data-field="agents:max_tasks_per_turn"
            :label="t('admin:subagents.caps.launches')"
            :hint="t('admin:subagents.caps.launches_help')"
            :bounds="adm.agentsBoundsTasks"
            unit-key="admin:subagents.limits.range"
            error-key="admin:subagents.limits.integer_range"
          />
          <BoundedRow
            id="ag-jetons-tour"
            v-model="adm.agentsConfig.max_child_tokens_per_turn"
            data-field="agents:max_child_tokens_per_turn"
            :label="t('admin:subagents.caps.tokens')"
            :hint="t('admin:subagents.caps.tokens_help')"
            :bounds="adm.agentsBoundsTokens"
            unit-key="admin:subagents.limits.no_cap_or_range"
            error-key="admin:subagents.limits.no_cap_or_integer_range"
            step="1000"
            zero
          />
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
          <BoundedRow
            id="ag-fond-delai"
            v-model="adm.agentsConfig.background_timeout_s"
            data-field="agents:background_timeout_s"
            :label="t('admin:subagents.background.timeout')"
            :hint="t('admin:subagents.background.timeout_help')"
            :bounds="adm.agentsBoundsBackgroundDelay"
            unit-key="admin:subagents.limits.seconds_range"
            error-key="admin:subagents.limits.integer_seconds_range"
            step="60"
          />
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
          <ConsoleRow
            :label="t('admin:subagents.browser.session')"
            :hint="t('admin:subagents.browser.session_help')"
          >
            <ConsoleSwitch
              id="ag-session-web"
              v-model="adm.agentsConfig.user_browser_session_allowed"
              data-field="agents:user_browser_session_allowed"
              :aria-label="t('admin:subagents.browser.aria')"
              :text="t('admin:subagents.browser.allowed')"
            />
          </ConsoleRow>
        </div>
      </section>
    </div>
  </div>
</template>
