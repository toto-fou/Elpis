<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SsoSource.vue — a source of single sign-on: the provider and its test, what to declare there, the client, who may enter, the trial, then what rarely changes. -->
<script setup lang="ts">
import type { ReponseEssaiFournisseur } from "@elpis/contracts";
import { computed, onMounted } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import {
  claimRows,
  decisionPhrase,
  rightsRows,
  secondFactorPhrase,
  TOKEN_ALGORITHMS,
} from "../../features/admin/identity";
import {
  CALLBACK_URL,
  LOGOUT_URL,
  SSO_TEMPLATES,
  templateOf,
  templateText,
} from "../../features/admin/sso-templates";
import { probed } from "../../features/admin/state";
import type { Probe } from "../../features/admin/state";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import AccountLinks from "./AccountLinks.vue";
import AddressInput from "./AddressInput.vue";
import ConsoleRow from "./ConsoleRow.vue";
import ConsoleSwitch from "./ConsoleSwitch.vue";
import CopyText from "./CopyText.vue";
import ProviderGroupList from "./ProviderGroupList.vue";
import ProviderRightsSection from "./ProviderRightsSection.vue";
import TestSteps from "./TestSteps.vue";

type Step = ReponseEssaiFournisseur["steps"][number];
const NO_REQUIREMENT = { required_acr: [], required_amr: [], mfa_acr: [] };
/** Values written as they are at the provider; `example`: what applies when nothing is typed. */
const TEXTS = [
  { key: "groups_claim", hint: "admin:sso.editor.groups_claim_hint", example: "groups" },
  { key: "required_acr", hint: "admin:sso.editor.separated_hint" },
  { key: "mfa_acr", hint: "admin:sso.editor.mfa_acr_hint" },
  { key: "required_amr", hint: "admin:sso.editor.separated_hint" },
  { key: "scopes", hint: "admin:sso.editor.scopes_hint", example: "openid profile email" },
  { key: "subject_claim", hint: "admin:sso.editor.subject_hint", example: "sub" },
  { key: "username_claim", hint: "admin:sso.editor.identifier_hint", example: "preferred_username" },
  { key: "email_claim", hint: "admin:sso.editor.email_hint", example: "email" },
  { key: "name_claim", hint: "admin:sso.editor.name_claim_hint", example: "name" },
] as const;
const TEXT_LABELS = {
  groups_claim: "admin:sso.editor.groups_claim",
  required_acr: "admin:sso.editor.required_acr_label",
  mfa_acr: "admin:sso.editor.mfa_acr_label",
  required_amr: "admin:sso.editor.required_amr_label",
  scopes: "admin:sso.editor.scopes",
  subject_claim: "admin:sso.editor.subject_claim",
  username_claim: "admin:sso.editor.identifier_claim",
  email_claim: "admin:sso.editor.email_claim",
  name_claim: "admin:sso.editor.name_claim",
} as const satisfies Record<(typeof TEXTS)[number]["key"], TextKey>;
const NUMBERS = [
  {
    key: "freshness_days",
    label: "admin:sso.fields.freshness",
    hint: "admin:sso.editor.freshness_hint",
    unit: "admin:units.day",
  },
  {
    key: "session_max_age_sec",
    label: "admin:sso.fields.session_duration",
    hint: "admin:sso.editor.session_hint",
    unit: "admin:units.second",
  },
  {
    key: "clock_skew_sec",
    label: "admin:sso.fields.clock_skew",
    hint: "admin:sso.editor.clock_skew_hint",
    unit: "admin:units.second",
  },
  {
    key: "max_age_sec",
    label: "admin:sso.editor.max_age",
    hint: "admin:sso.editor.max_age_hint",
    unit: "admin:units.second",
  },
] as const;
const LOGOUTS = [
  { key: "rp_initiated", label: "admin:sso.editor.provider_logout", field: "end_session_endpoint" },
  { key: "backchannel", label: "admin:sso.editor.backchannel", field: "backchannel_logout_uri" },
] as const;

const PEM = "-----BEGIN CERTIFICATE-----";

const adm = useAdminDomain();
const f = computed(() => adm.authForm!);
const p = computed(() => adm.authProvider);
const active = computed(() => !!p.value?.enabled);
const bounds = computed(() => adm.authState!.bounds);
const template = computed(() => SSO_TEMPLATES[templateOf(f.value.issuer)]);
const locked = (field: string): string => adm.authFrozen(field);

/** Steps about this server, that other rows of the page already tell. */
const OF_THE_PAGE: ReadonlySet<string> = new Set(["prerequisites", "secret"]);
const said = (state: Probe["state"], text: string, steps: readonly Step[] = []) => ({
  probe: probed(state, text),
  steps,
});
/** What the test of the provider found, in one line; its steps are only shown when one of them says something. */
const found = computed(() => {
  if (adm.authCheckRunning) return said("busy", "");
  if (adm.authCheckError) return said("down", adm.authCheckError);
  const steps = (adm.authCheck?.steps ?? []).filter((s) => !OF_THE_PAGE.has(s.id));
  if (!steps.length) return null;
  const spoken = steps.filter((s) => s.level !== "ok");
  if (spoken.some((s) => s.level === "fail")) return said("down", t("admin:sso.editor.failed"), steps);
  return spoken.length
    ? said("warn", t("admin:sso.editor.found_warning"), spoken)
    : said("ok", t("admin:sso.editor.found"));
});
const addressOf = (value: unknown): string | null =>
  value === CALLBACK_URL
    ? (adm.authAddresses?.retour ?? "")
    : value === LOGOUT_URL
      ? (adm.authAddresses?.deconnexion ?? "")
      : null;
const trying = computed(() => adm.authTrialRunning || adm.authTrialPending);
const undeletable = computed(() =>
  active.value
    ? t("admin:sso.editor.disable_first")
    : p.value?.identities
      ? t("admin:sso.editor.linked_accounts")
      : "",
);
/** What stands in an empty number: the value that applies. */
const usual = (key: (typeof NUMBERS)[number]["key"]): number =>
  key === "freshness_days" || key === "clock_skew_sec" ? bounds.value[key].default : 0;

onMounted(() => {
  if (f.value.isNew && adm.authState?.providers.length)
    globalThis.document.getElementById("sso-issuer")?.focus();
});
</script>

<template>
  <p v-if="adm.authFormState" class="sv-note">
    <i class="ph ph-lock-simple" aria-hidden="true"></i>{{ adm.authFormState }}
  </p>
  <ConsoleRow
    :label="t('admin:sso.editor.provider')"
    :hint="t('admin:sso.editor.issuer_hint')"
    for="sso-issuer"
  >
    <AddressInput
      id="sso-issuer"
      v-model="f.issuer"
      :probe="found?.probe"
      :placeholder="template.issuer"
      :locked="locked('issuer')"
      @test="adm.authTest()"
    >
      <TestSteps v-if="found?.steps.length" :steps="found.steps" />
    </AddressInput>
  </ConsoleRow>
  <ConsoleRow :label="t('admin:sso.editor.name')" :hint="t('admin:sso.editor.name_hint')" for="sso-label">
    <input
      id="sso-label"
      v-model="f.label"
      type="text"
      class="set-input sv-medium"
      :maxlength="bounds.label_max"
      :placeholder="t('admin:sso.editor.name_placeholder')"
    />
  </ConsoleRow>
  <ConsoleRow
    :label="t('admin:sso.editor.to_declare')"
    :hint="
      t('admin:sso.editor.at_provider', {
        provider: templateText(template.name),
        path: templateText(template.path),
      })
    "
  >
    <dl class="sv-declared">
      <div v-for="[name, value] in template.rows" :key="templateText(name)">
        <dt>{{ templateText(name) }}</dt>
        <dd v-if="addressOf(value) === null">{{ templateText(value) }}</dd>
        <dd v-else-if="addressOf(value)"><CopyText :text="addressOf(value)!" /></dd>
        <dd v-else class="sv-problem">{{ adm.authAddressesMissing }}</dd>
      </div>
    </dl>
  </ConsoleRow>
  <ConsoleRow
    :label="t('admin:sso.editor.client_id_label')"
    :hint="t('admin:sso.editor.client_id_hint')"
    for="sso-client_id"
  >
    <input
      id="sso-client_id"
      v-model="f.client_id"
      type="text"
      class="set-input sv-medium sv-code"
      :disabled="!!locked('client_id')"
      :title="locked('client_id') || undefined"
      spellcheck="false"
      autocomplete="off"
    />
  </ConsoleRow>
  <ConsoleRow
    :label="t('admin:sso.editor.secret_label')"
    :hint="t('admin:sso.editor.secret_hint')"
    for="sso-secret"
  >
    <input
      id="sso-secret"
      v-model="f.secret"
      type="password"
      autocomplete="new-password"
      class="set-input sv-medium sv-code"
      :maxlength="bounds.secret_max"
      :placeholder="p?.has_secret ? t('admin:secret.saved') : undefined"
      :disabled="!!locked('secret')"
      :title="locked('secret') || undefined"
    />
    <button
      v-if="p?.has_secret && !active"
      type="button"
      class="adm-btn adm-btn--icon"
      :title="t('common:actions.delete')"
      :aria-label="t('admin:sso.secret_delete_title')"
      :disabled="adm.authBusy"
      @click="adm.authDeleteSecret()"
    >
      <i class="ph ph-trash" aria-hidden="true"></i>
    </button>
  </ConsoleRow>
  <ProviderGroupList
    list="required_groups"
    :label="t('admin:sso.editor.required_groups')"
    :hint="t('admin:sso.editor.required_groups_hint')"
    :example="templateText(template.value)"
  />
  <ConsoleRow :label="t('admin:sso.editor.test')" :hint="t('admin:sso.editor.test_title')">
    <button
      type="button"
      class="adm-btn adm-tool"
      :disabled="trying || !!adm.authTrialReason"
      @click="adm.authTryConnection()"
    >
      <i class="ph" :class="trying ? 'ph-spinner-gap animate-spin' : 'ph-user-check'" aria-hidden="true"></i
      >{{ t(trying ? "admin:sso.editor.waiting" : "admin:sso.editor.run_test") }}
    </button>
    <span v-if="adm.authTrialReason" class="adm-unit">{{ adm.authTrialReason }}</span>
    <span v-else-if="p?.tested && !adm.authTrial" class="adm-status" data-state="ok">
      <i class="ph ph-check-circle" aria-hidden="true"></i>{{ t("admin:sso.editor.tested") }}
    </span>
    <div role="status" class="sv-trial">
      <p v-if="adm.authTrialError" class="sv-problem">{{ adm.authTrialError }}</p>
      <TestSteps v-if="adm.authTrialSteps.some((step) => step.level !== 'ok')" :steps="adm.authTrialSteps" />
      <template v-if="adm.authTrial">
        <b>{{ decisionPhrase(adm.authTrial.decision) }}</b>
        <p v-for="line in rightsRows(adm.authTrial.rights)" :key="line">{{ line }}</p>
        <p v-for="line in adm.authTrial.warnings" :key="line" class="sv-problem">{{ line }}</p>
        <dl v-if="adm.authTrial.claims" class="sv-declared">
          <div v-for="[name, value] in claimRows(adm.authTrial.claims, p ?? NO_REQUIREMENT)" :key="name">
            <dt>{{ name }}</dt>
            <dd>{{ value }}</dd>
          </div>
        </dl>
      </template>
    </div>
  </ConsoleRow>
  <ConsoleRow :label="t('admin:sso.editor.activation')">
    <button
      type="button"
      class="adm-btn"
      :class="active ? 'adm-tool' : 'adm-btn--primary'"
      :disabled="adm.authBusy || (!active && !!adm.authActivationReason)"
      :title="active ? t('admin:sso.editor.disable_hint') : undefined"
      @click="adm.authToggle(!active)"
    >
      {{ t(active ? "admin:sso.disable" : "admin:sso.enable") }}
    </button>
    <span v-if="!active && adm.authActivationReason" class="adm-unit">{{ adm.authActivationReason }}</span>
  </ConsoleRow>
  <p v-if="adm.authFormError" class="sv-problem" role="alert">
    <i class="ph ph-warning" aria-hidden="true"></i>{{ adm.authFormError }}
  </p>

  <AccountLinks v-if="p" />

  <details class="sv-more">
    <summary>
      <i class="ph ph-caret-right" aria-hidden="true"></i>{{ t("admin:sso.drawer_rights.title") }}
    </summary>
    <div><ProviderRightsSection /></div>
  </details>
  <details class="sv-more">
    <summary>
      <i class="ph ph-caret-right" aria-hidden="true"></i>{{ t("admin:settings.more")
      }}<span>{{ secondFactorPhrase(f, f.roles_enabled && f.admin_groups.length > 0) }}</span>
    </summary>
    <div class="sv-more__rows">
      <ConsoleRow
        :label="t('admin:sso.editor.identifier')"
        :hint="t(f.isNew ? 'admin:sso.editor.id_hint' : 'admin:sso.editor.id_frozen')"
        for="sso-id"
      >
        <input
          id="sso-id"
          v-model="f.id"
          type="text"
          class="set-input sv-medium sv-code"
          :placeholder="t('admin:sso.editor.id_placeholder')"
          :disabled="!f.isNew"
          autocomplete="off"
          @input="f.id_touche = true"
        />
      </ConsoleRow>
      <ConsoleRow
        v-for="x in TEXTS"
        :key="x.key"
        :label="t(TEXT_LABELS[x.key])"
        :hint="t(x.hint)"
        :for="`sso-${x.key}`"
      >
        <input
          :id="`sso-${x.key}`"
          v-model="f[x.key]"
          type="text"
          class="set-input sv-medium sv-code"
          :placeholder="'example' in x ? x.example : t('admin:settings.none')"
          :disabled="!!locked(x.key)"
          :title="locked(x.key) || undefined"
          autocomplete="off"
        />
      </ConsoleRow>
      <ConsoleRow
        :label="t('admin:sso.editor.client_auth')"
        :hint="'token_endpoint_auth_method'"
        for="sso-client_auth"
      >
        <select id="sso-client_auth" v-model="f.client_auth" class="set-select" :disabled="!!locked('')">
          <option value="">{{ t("admin:sso.editor.default") }}</option>
          <option value="basic">{{ "client_secret_basic" }}</option>
          <option value="post">{{ "client_secret_post" }}</option>
        </select>
      </ConsoleRow>
      <ConsoleRow
        :label="t('admin:sso.editor.token_signature')"
        :hint="'id_token_signed_response_alg'"
        for="sso-alg"
      >
        <select id="sso-alg" v-model="f.id_token_alg" class="set-select" :disabled="!!locked('')">
          <option v-for="alg in TOKEN_ALGORITHMS" :key="alg" :value="alg">{{ alg }}</option>
        </select>
      </ConsoleRow>
      <ConsoleRow
        v-for="x in NUMBERS"
        :key="x.key"
        :label="t(x.label)"
        :hint="t(x.hint)"
        :for="`sso-${x.key}`"
      >
        <input
          :id="`sso-${x.key}`"
          v-model="f[x.key]"
          type="number"
          min="0"
          class="set-input adm-num"
          :placeholder="String(usual(x.key))"
          :disabled="!!locked(x.key)"
          :title="locked(x.key) || undefined"
        />
        <span class="adm-unit">{{ t(x.unit, { count: Number(f[x.key]) || usual(x.key) }) }}</span>
      </ConsoleRow>
      <ConsoleRow v-for="x in LOGOUTS" :key="x.key" :label="t(x.label)" :hint="x.field" :for="`sso-${x.key}`">
        <ConsoleSwitch
          :id="`sso-${x.key}`"
          v-model="f[x.key]"
          :on-label="t('admin:settings.yes')"
          :off-label="t('admin:settings.no')"
          :disabled="!!locked('')"
        />
      </ConsoleRow>
      <ConsoleRow :label="t('admin:sso.editor.ca_label')" :hint="t('admin:sso.editor.ca_hint')" for="sso-ca">
        <textarea
          id="sso-ca"
          v-model="f.ca_pem"
          rows="3"
          class="set-textarea sv-code"
          :placeholder="PEM"
          spellcheck="false"
          :disabled="!!locked('')"
        ></textarea>
      </ConsoleRow>
    </div>
  </details>
  <div v-if="p" class="sv-foot">
    <button
      type="button"
      class="adm-btn adm-btn--quiet adm-btn--danger-quiet"
      :disabled="adm.authBusy || !!undeletable"
      :title="undeletable || t('admin:sso.editor.delete_hint')"
      @click="adm.authDelete(p.id)"
    >
      <i class="ph ph-trash" aria-hidden="true"></i>{{ t("common:actions.delete") }}
    </button>
  </div>
</template>
