<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/AuthProviderDrawer.vue — SSO OpenID Connect: drawer for one source as a four-step wizard (provider, client, access, activation), each saved when moving to the next. -->
<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import {
  LOGOUT_URL,
  SSO_TEMPLATES,
  CALLBACK_URL,
  templateOf,
  templateText,
} from "../../features/admin/sso-templates";
import type { SsoTemplateId } from "../../features/admin/sso-templates";
import {
  TOKEN_ALGORITHMS,
  providerState,
  rightsRows,
  claimRows,
  decisionPhrase,
  secondFactorPhrase,
} from "../../features/admin/identity";
import TestSteps from "./TestSteps.vue";
import ProviderGroupList from "./ProviderGroupList.vue";
import ProviderRightsSection from "./ProviderRightsSection.vue";
import { t } from "../../platform/i18n";

const NO_REQUIREMENT = { required_acr: [], required_amr: [], mfa_acr: [] } as const;
const ROLES_BLOCKED_REASON = "admin:sso.editor.roles_blocked";
const STEPS = [
  "admin:sso.editor.steps.provider",
  "admin:sso.editor.steps.client",
  "admin:sso.editor.steps.access",
  "admin:sso.editor.steps.activation",
] as const;
const MODEL_IDS = Object.keys(SSO_TEMPLATES) as SsoTemplateId[];

const adm = useAdminDomain();
const ZERO_PLACEHOLDER = "0";
/** Protocol and field names shown as they are, whatever the language. */
const FIELD_CODES = {
  id: "id",
  issuer: "issuer",
  client_id: "client_id",
  client_secret: "client_secret",
  groups: "groups",
  required_acr: "required_acr",
  mfa_acr: "mfa_acr",
  required_amr: "required_amr",
  scope: "scope",
} as const;
const CLIENT_AUTH_METHODS = { basic: "client_secret_basic", post: "client_secret_post" } as const;
const CLAIM_EXAMPLES = {
  subject: "sub",
  identifier: "preferred_username",
  email: "email",
  name: "name",
} as const;
const METADATA_NAMES = {
  end_session: "end_session_endpoint",
  backchannel: "backchannel_logout_uri",
  max_age: "max_age (s)",
} as const;
const FORMAT_NAMES = { pem: "PEM" } as const;
const SCOPES_EXAMPLE = "openid profile email";
const PEM_EXAMPLE = "-----BEGIN CERTIFICATE-----";
const f = computed(() => adm.authForm);
const p = computed(() => adm.authProvider);
const bounds = computed(() => adm.authState?.bounds ?? null);
const lockAll = computed(() => adm.authFrozen(""));
const active = computed(() => !!p.value?.enabled);
const step = ref(1);
const model = ref<SsoTemplateId>("autre");
const m = computed(() => SSO_TEMPLATES[model.value]);

/** Step done, according to the saved settings. */
const done = computed(() => {
  const x = p.value;
  return [!!x, !!x && x.client_id !== "" && x.has_secret, !!x && x.required_groups.length > 0, !!x?.enabled];
});
const title = computed(() =>
  f.value?.isNew ? t("admin:sso.editor.title_new") : (p.value?.label ?? f.value?.label ?? ""),
);
/** State of the issuer check: discovery, certificate, keys. */
const check = computed(() => {
  const r = adm.authCheck;
  if (adm.authCheckRunning) return "cours";
  if (!r) return "";
  if (!r.ok || r.steps.length === 0 || r.steps.some((s) => s.level === "fail")) return "echec";
  return r.steps.some((s) => s.level === "warn") ? "avertissement" : "ok";
});
const helpLocked = (fieldKey: string, aide: string): string => adm.authFrozen(fieldKey) || aide;
const address = (v: string): string | null =>
  !adm.authAddresses ? null : v === CALLBACK_URL ? adm.authAddresses.retour : adm.authAddresses.deconnexion;
const deleteReason = computed(() => {
  const x = p.value;
  if (!x) return "";
  if (x.enabled) return t("admin:sso.editor.disable_first");
  return x.identities > 0 ? t("admin:sso.editor.linked_accounts") : "";
});

// On opening: model recognized from the issuer, and first step to do.
watch(
  () => adm.authForm === null,
  (closed) => {
    if (closed || !f.value) return;
    model.value = templateOf(f.value.issuer);
    const i = done.value.findIndex((ok) => !ok);
    step.value = f.value.isNew ? 1 : i === -1 ? 4 : i + 1;
  },
  { immediate: true },
);

/** Changes step; changes go out first (a new source, when leaving the Client step). */
async function goTo(n: number): Promise<void> {
  const x = f.value;
  if (!x || n === step.value || adm.authBusy) return;
  const save = x.isNew ? n > 2 : adm.authChanged;
  if (save && !(await adm.authSave())) return;
  step.value = n;
  await nextTick();
  const body = adm.authDrawer?.querySelector("[data-etape-corps]");
  body
    ?.querySelector<HTMLElement>("input:not(:disabled), select:not(:disabled), button:not(:disabled)")
    ?.focus();
}
function verify(): void {
  if (f.value?.issuer.trim()) void adm.authTest();
}
/** Ticks or unticks "Enabled"; refused or cancelled, the box goes back to the saved state. */
async function toggle(ev: Event): Promise<void> {
  const enabledBox = ev.target as HTMLInputElement;
  await adm.authToggle(!active.value);
  enabledBox.checked = active.value;
}
</script>

<template>
  <teleport to="body">
    <Transition name="adm-tiroir">
      <div
        v-if="f && adm.adminTab === 'oidc' && bounds"
        class="adm-drawer-backdrop"
        @click.self="adm.authClose()"
      >
        <aside
          :ref="
            (el) => {
              adm.authDrawer = el as typeof adm.authDrawer;
            }
          "
          class="adm-drawer"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ent-tiroir-titre"
          tabindex="-1"
          @keydown.tab="adm.authKey"
          @keydown.esc.stop="adm.authClose()"
        >
          <header class="adm-drawer__head">
            <i class="ph ph-key adm-card__icon" aria-hidden="true"></i>
            <h2 id="ent-tiroir-titre" class="adm-drawer__title">{{ title }}</h2>
            <span
              v-if="p"
              class="adm-pill"
              :class="{ 'adm-pill--warn': providerState(p).alert }"
              data-etat-pastille
              >{{ providerState(p).label }}</span
            >
            <button
              type="button"
              class="adm-btn adm-btn--icon ml-auto"
              :aria-label="t('common:actions.close')"
              :title="t('admin:sso.editor.close_title')"
              @click="adm.authClose()"
            >
              <i class="ph ph-x" aria-hidden="true"></i>
            </button>
          </header>

          <ol class="ent-etapes" :aria-label="t('admin:sso.editor.steps_aria')">
            <li v-for="(stepName, i) in STEPS" :key="stepName">
              <button
                type="button"
                class="ent-etape"
                :data-etape="i + 1"
                :aria-current="step === i + 1 ? 'step' : undefined"
                :disabled="adm.authBusy"
                @click="goTo(i + 1)"
              >
                <span class="ent-etape__num" :class="{ 'is-fait': done[i] }" aria-hidden="true">
                  <i v-if="done[i]" class="ph ph-check"></i><template v-else>{{ i + 1 }}</template>
                </span>
                {{ t(stepName)
                }}<span v-if="done[i]" class="sr-only"> {{ t("admin:sso.editor.step_done") }}</span>
              </button>
            </li>
          </ol>

          <p v-if="adm.authStateDrawer" class="ent-bandeau" role="status" data-etat-tiroir>
            <i class="ph ph-lock-simple" aria-hidden="true"></i> {{ adm.authStateDrawer }}
          </p>

          <div :key="step" class="adm-drawer__body ent-corps" :data-etape-corps="step">
            <template v-if="step === 1">
              <div class="adm-field">
                <span id="ent-modele-lbl" class="adm-field__label">{{
                  t("admin:sso.editor.steps.provider")
                }}</span>
                <div class="ent-modeles" role="radiogroup" aria-labelledby="ent-modele-lbl">
                  <label v-for="id in MODEL_IDS" :key="id" class="ent-modele" :data-modele="id">
                    <input v-model="model" type="radio" name="ent-modele" class="sr-only" :value="id" />
                    {{ templateText(SSO_TEMPLATES[id].name) }}
                  </label>
                </div>
              </div>
              <label class="adm-field">
                <span class="adm-field__label">{{ t("admin:sso.editor.name") }}</span>
                <input
                  id="ent-label"
                  v-model="f.label"
                  class="set-input"
                  :maxlength="bounds.label_max"
                  :disabled="!!adm.authFrozen('label')"
                  :title="adm.authFrozen('label') || t('admin:sso.editor.name_hint')"
                  :placeholder="t('admin:sso.editor.name_placeholder')"
                />
              </label>
              <div class="adm-field">
                <label class="adm-field__label" for="ent-id"
                  >{{ t("admin:sso.editor.identifier")
                  }}<code class="ent-tag">{{ FIELD_CODES.id }}</code></label
                >
                <input
                  id="ent-id"
                  v-model="f.id"
                  class="set-input font-mono text-xs"
                  autocomplete="off"
                  :placeholder="t('admin:sso.editor.id_placeholder')"
                  :disabled="!f.isNew"
                  :title="f.isNew ? t('admin:sso.editor.id_hint') : t('admin:sso.editor.id_frozen')"
                  @input="f.id_touche = true"
                />
              </div>
              <div class="adm-field">
                <label class="adm-field__label" for="ent-issuer"
                  >{{ t("admin:sso.editor.issuer_label")
                  }}<code class="ent-tag">{{ FIELD_CODES.issuer }}</code></label
                >
                <div class="adm-field__row">
                  <input
                    id="ent-issuer"
                    v-model="f.issuer"
                    class="set-input flex-1 font-mono text-xs"
                    :placeholder="m.issuer"
                    :disabled="!!adm.authFrozen('issuer')"
                    :title="helpLocked('issuer', t('admin:sso.editor.issuer_hint'))"
                    @change="verify()"
                  />
                  <button
                    id="ent-tester"
                    type="button"
                    class="adm-btn adm-btn--quiet adm-btn--sm"
                    :title="t('admin:sso.editor.verify_title')"
                    :disabled="adm.authCheckRunning || f.issuer.trim() === ''"
                    @click="adm.authTest()"
                  >
                    {{ t("admin:sso.editor.verify") }}
                  </button>
                </div>
                <div aria-live="polite" class="text-xs space-y-1" data-verification>
                  <p v-if="check === 'cours'" class="flex items-center gap-1.5 text-slate-600">
                    <i class="ph ph-spinner-gap animate-spin" aria-hidden="true"></i>
                    {{ t("admin:sso.editor.verifying") }}
                  </p>
                  <p v-else-if="check === 'ok'" id="ent-essai-synthese" class="ent-ok">
                    {{ t("admin:sso.editor.found") }}
                  </p>
                  <p v-else-if="check === 'avertissement'" id="ent-essai-synthese" class="text-amber-700">
                    {{ t("admin:sso.editor.found_warning") }}
                  </p>
                  <p v-else-if="check === 'echec'" id="ent-essai-synthese" class="text-red-600">
                    {{ t("admin:sso.editor.failed") }}
                  </p>
                  <p v-if="adm.authCheckError" id="ent-essai-erreur" class="adm-field__warn">
                    {{ adm.authCheckError }}
                  </p>
                  <TestSteps
                    v-if="adm.authCheck && (check === 'echec' || check === 'avertissement')"
                    :steps="adm.authCheck.steps"
                  />
                </div>
              </div>
            </template>

            <template v-else-if="step === 2">
              <div id="ent-conseils" class="ent-conseils" data-conseils>
                <p class="ent-conseils__tete">
                  {{
                    t("admin:sso.editor.at_provider", {
                      provider: model === "autre" ? t("admin:sso.editor.the_provider") : templateText(m.name),
                    })
                  }}<span class="ent-conseils__chemin">{{ templateText(m.path) }}</span>
                </p>
                <dl>
                  <template v-for="[cle, v] in m.rows" :key="templateText(cle)">
                    <dt :class="{ 'is-adresse': v === CALLBACK_URL || v === LOGOUT_URL }">
                      {{ templateText(cle) }}
                    </dt>
                    <dd v-if="v === CALLBACK_URL || v === LOGOUT_URL" class="is-adresse">
                      <template v-if="address(v)">
                        <code
                          :id="v === CALLBACK_URL ? 'ent-retour' : 'ent-deconnexion'"
                          class="font-mono break-all flex-1"
                          >{{ address(v) }}</code
                        >
                        <button
                          type="button"
                          class="adm-btn adm-btn--icon"
                          :aria-label="t('admin:sso.editor.copy_aria', { name: templateText(cle) })"
                          :aria-describedby="v === CALLBACK_URL ? 'ent-retour' : 'ent-deconnexion'"
                          :title="t('admin:sso.editor.copy_aria', { name: templateText(cle) })"
                          :data-copier-retour="v === CALLBACK_URL ? '' : undefined"
                          :data-copier-deconnexion="v === LOGOUT_URL ? '' : undefined"
                          @click="adm.authCopy(address(v) ?? '')"
                        >
                          <i class="ph ph-copy" aria-hidden="true"></i>
                        </button>
                      </template>
                      <span v-else class="text-red-600 font-normal" data-adresse-manque>{{
                        adm.authAddressesMissing
                      }}</span>
                    </dd>
                    <dd v-else>{{ templateText(v) }}</dd>
                  </template>
                </dl>
              </div>
              <div class="adm-field">
                <label class="adm-field__label" for="ent-client"
                  >{{ t("admin:sso.editor.client_id_label")
                  }}<code class="ent-tag">{{ FIELD_CODES.client_id }}</code></label
                >
                <input
                  id="ent-client"
                  v-model="f.client_id"
                  class="set-input font-mono text-xs"
                  :disabled="!!adm.authFrozen('client_id')"
                  :title="helpLocked('client_id', t('admin:sso.editor.client_id_hint'))"
                />
              </div>
              <div class="adm-field">
                <label class="adm-field__label" for="ent-secret"
                  >{{ t("admin:sso.editor.secret_label")
                  }}<code class="ent-tag">{{ FIELD_CODES.client_secret }}</code></label
                >
                <input
                  id="ent-secret"
                  v-model="f.secret"
                  type="password"
                  autocomplete="new-password"
                  class="set-input"
                  :maxlength="bounds.secret_max"
                  :placeholder="
                    p?.has_secret ? t('admin:sso.editor.unchanged') : t('admin:sso.editor.secret_placeholder')
                  "
                  :disabled="!!adm.authFrozen('secret')"
                  :title="adm.authFrozen('secret') || t('admin:sso.editor.secret_hint')"
                />
                <div class="adm-field__row text-xs">
                  <span id="ent-secret-etat" :class="p?.has_secret ? 'ent-ok' : 'text-slate-500'">
                    <i
                      class="ph"
                      :class="p?.has_secret ? 'ph-check-circle' : 'ph-warning-circle'"
                      aria-hidden="true"
                    ></i>
                    {{ p?.has_secret ? t("common:states.saved") : t("admin:sso.editor.none") }}
                  </span>
                  <button
                    v-if="p?.has_secret"
                    id="ent-secret-supprimer"
                    type="button"
                    class="adm-link"
                    :disabled="adm.authBusy || !!adm.authFrozen('secret')"
                    @click="adm.authDeleteSecret()"
                  >
                    {{ t("common:actions.delete") }}
                  </button>
                </div>
              </div>
            </template>

            <template v-else-if="step === 3">
              <div class="adm-field">
                <label class="adm-field__label" for="ent-claim-groupes"
                  >{{ t("admin:sso.editor.groups_claim")
                  }}<code class="ent-tag">{{ FIELD_CODES.groups }}</code></label
                >
                <input
                  id="ent-claim-groupes"
                  v-model="f.groups_claim"
                  class="set-input font-mono text-xs"
                  :placeholder="FIELD_CODES.groups"
                  :disabled="!!lockAll"
                  :title="lockAll || t('admin:sso.editor.groups_claim_hint')"
                />
              </div>
              <ProviderGroupList
                list="required_groups"
                field="ent-groupe"
                :label="t('admin:sso.editor.required_groups')"
                :example="templateText(m.value)"
                :hint="t('admin:sso.editor.required_groups_hint')"
              />
              <details class="adm-details" data-section-tiroir="second-facteur">
                <summary>
                  {{ t("admin:sso.editor.second_factor")
                  }}<span id="ent-second-facteur" class="font-normal" data-aide-second-facteur>
                    · {{ secondFactorPhrase(f, f.roles_enabled && f.admin_groups.length > 0) }}</span
                  >
                </summary>
                <div class="space-y-3 mt-3">
                  <div class="adm-field" data-champ-acces="required_acr">
                    <label class="adm-field__label" for="ent-acr"
                      >{{ t("admin:sso.editor.required_acr_label")
                      }}<code class="ent-tag">{{ FIELD_CODES.required_acr }}</code></label
                    >
                    <input
                      id="ent-acr"
                      v-model="f.required_acr"
                      class="set-input font-mono text-xs"
                      aria-describedby="ent-second-facteur"
                      :disabled="!!lockAll"
                      :title="lockAll || t('admin:sso.editor.separated_hint')"
                    />
                  </div>
                  <div class="adm-field" data-champ-acces="mfa_acr">
                    <label class="adm-field__label" for="ent-mfa-acr"
                      >{{ t("admin:sso.editor.mfa_acr_label")
                      }}<code class="ent-tag">{{ FIELD_CODES.mfa_acr }}</code></label
                    >
                    <input
                      id="ent-mfa-acr"
                      v-model="f.mfa_acr"
                      class="set-input font-mono text-xs"
                      aria-describedby="ent-second-facteur"
                      :disabled="!!lockAll"
                      :title="lockAll || t('admin:sso.editor.mfa_acr_hint')"
                    />
                  </div>
                  <div class="adm-field" data-champ-acces="required_amr">
                    <label class="adm-field__label" for="ent-amr"
                      >{{ t("admin:sso.editor.required_amr_label")
                      }}<code class="ent-tag">{{ FIELD_CODES.required_amr }}</code></label
                    >
                    <input
                      id="ent-amr"
                      v-model="f.required_amr"
                      class="set-input font-mono text-xs"
                      aria-describedby="ent-second-facteur"
                      :disabled="!!lockAll"
                      :title="lockAll || t('admin:sso.editor.separated_hint')"
                    />
                  </div>
                </div>
              </details>

              <ProviderRightsSection />

              <details class="adm-details" data-section-tiroir="avance">
                <summary>{{ t("admin:sso.editor.advanced") }}</summary>
                <div class="space-y-3 mt-3">
                  <div class="grid grid-cols-2 gap-3">
                    <label class="adm-field">
                      <span class="adm-field__label">{{ t("admin:sso.editor.client_auth") }}</span>
                      <select
                        v-model="f.client_auth"
                        class="set-select w-full"
                        :disabled="!!lockAll"
                        :title="lockAll || 'token_endpoint_auth_method'"
                      >
                        <option value="">{{ t("admin:sso.editor.default") }}</option>
                        <option value="basic">{{ CLIENT_AUTH_METHODS.basic }}</option>
                        <option value="post">{{ CLIENT_AUTH_METHODS.post }}</option>
                      </select>
                    </label>
                    <label class="adm-field">
                      <span class="adm-field__label">{{ t("admin:sso.editor.token_signature") }}</span>
                      <select
                        v-model="f.id_token_alg"
                        class="set-select w-full"
                        data-id-token-alg
                        :disabled="!!lockAll"
                        :title="lockAll || 'id_token_signed_response_alg'"
                      >
                        <option v-for="alg in TOKEN_ALGORITHMS" :key="alg" :value="alg">{{ alg }}</option>
                      </select>
                    </label>
                  </div>
                  <label class="adm-field">
                    <span class="adm-field__label"
                      >{{ t("admin:sso.editor.scopes")
                      }}<code class="ent-tag">{{ FIELD_CODES.scope }}</code></span
                    >
                    <input
                      v-model="f.scopes"
                      class="set-input font-mono text-xs"
                      :placeholder="SCOPES_EXAMPLE"
                      :disabled="!!lockAll"
                      :title="lockAll || t('admin:sso.editor.scopes_hint')"
                    />
                  </label>
                  <div class="grid grid-cols-2 gap-3">
                    <div class="adm-field">
                      <label class="adm-field__label" for="ent-sujet">{{
                        t("admin:sso.editor.subject_claim")
                      }}</label>
                      <input
                        id="ent-sujet"
                        v-model="f.subject_claim"
                        class="set-input font-mono text-xs"
                        :placeholder="CLAIM_EXAMPLES.subject"
                        :disabled="!!adm.authFrozen('subject_claim')"
                        :title="helpLocked('subject_claim', t('admin:sso.editor.subject_hint'))"
                      />
                    </div>
                    <label class="adm-field">
                      <span class="adm-field__label">{{ t("admin:sso.editor.identifier_claim") }}</span>
                      <input
                        v-model="f.username_claim"
                        class="set-input font-mono text-xs"
                        :placeholder="CLAIM_EXAMPLES.identifier"
                        :disabled="!!lockAll"
                        :title="lockAll"
                      />
                    </label>
                    <label class="adm-field">
                      <span class="adm-field__label">{{ t("admin:sso.editor.email_claim") }}</span>
                      <input
                        v-model="f.email_claim"
                        class="set-input font-mono text-xs"
                        :placeholder="CLAIM_EXAMPLES.email"
                        :disabled="!!lockAll"
                        :title="lockAll"
                      />
                    </label>
                    <label class="adm-field">
                      <span class="adm-field__label">{{ t("admin:sso.editor.name_claim") }}</span>
                      <input
                        v-model="f.name_claim"
                        class="set-input font-mono text-xs"
                        :placeholder="CLAIM_EXAMPLES.name"
                        :disabled="!!lockAll"
                        :title="lockAll"
                      />
                    </label>
                  </div>
                  <div class="grid grid-cols-3 gap-3">
                    <label class="adm-field">
                      <span class="adm-field__label">{{ METADATA_NAMES.max_age }}</span>
                      <input
                        v-model="f.max_age_sec"
                        type="number"
                        min="0"
                        :placeholder="ZERO_PLACEHOLDER"
                        class="set-input"
                        :disabled="!!lockAll"
                        :title="lockAll || t('admin:sso.editor.max_age_hint')"
                      />
                    </label>
                    <label class="adm-field">
                      <span class="adm-field__label">{{ t("admin:sso.editor.clock_skew") }}</span>
                      <input
                        v-model="f.clock_skew_sec"
                        type="number"
                        :min="bounds.clock_skew_sec.min"
                        :max="bounds.clock_skew_sec.max"
                        :placeholder="String(bounds.clock_skew_sec.default)"
                        class="set-input"
                        :disabled="!!lockAll"
                        :title="lockAll"
                      />
                    </label>
                    <label class="adm-field">
                      <span class="adm-field__label">{{ t("admin:sso.editor.session_duration") }}</span>
                      <input
                        v-model="f.session_max_age_sec"
                        type="number"
                        min="0"
                        :placeholder="ZERO_PLACEHOLDER"
                        class="set-input"
                        :disabled="!!lockAll"
                        :title="lockAll || t('admin:sso.editor.session_hint')"
                      />
                    </label>
                  </div>
                  <label class="adm-checks__item" :title="METADATA_NAMES.end_session">
                    <input v-model="f.rp_initiated" type="checkbox" :disabled="!!lockAll" :title="lockAll" />
                    {{ t("admin:sso.editor.provider_logout") }}
                  </label>
                  <label class="adm-checks__item" :title="METADATA_NAMES.backchannel">
                    <input v-model="f.backchannel" type="checkbox" :disabled="!!lockAll" :title="lockAll" />
                    {{ t("admin:sso.editor.backchannel") }}
                  </label>
                  <label class="adm-field">
                    <span class="adm-field__label">{{ t("admin:sso.editor.freshness") }}</span>
                    <input
                      id="ent-fraicheur"
                      v-model="f.freshness_days"
                      type="number"
                      :min="bounds.freshness_days.min"
                      :max="bounds.freshness_days.max"
                      :placeholder="String(bounds.freshness_days.default)"
                      class="set-input"
                      :disabled="!!adm.authFrozen('freshness_days')"
                      :title="adm.authFrozen('freshness_days') || t('admin:sso.editor.freshness_hint')"
                    />
                  </label>
                  <div class="adm-field">
                    <label class="adm-field__label" for="ent-ca"
                      >{{ t("admin:sso.editor.ca_label")
                      }}<code class="ent-tag">{{ FORMAT_NAMES.pem }}</code></label
                    >
                    <textarea
                      id="ent-ca"
                      v-model="f.ca_pem"
                      rows="3"
                      class="set-textarea font-mono text-xs"
                      :placeholder="PEM_EXAMPLE"
                      spellcheck="false"
                      :disabled="!!lockAll"
                      :title="lockAll || t('admin:sso.editor.ca_hint')"
                    ></textarea>
                  </div>
                </div>
              </details>
            </template>

            <template v-else>
              <div class="adm-field" data-essai-connexion>
                <span class="adm-field__label">{{ t("admin:sso.editor.test") }}</span>
                <div class="adm-field__row">
                  <button
                    id="ent-trial"
                    type="button"
                    class="adm-btn adm-tool adm-btn--sm"
                    :title="t('admin:sso.editor.test_title')"
                    :disabled="adm.authTrialRunning || adm.authTrialPending || !!adm.authTrialReason"
                    @click="adm.authTryConnection()"
                  >
                    <i
                      class="ph"
                      :class="
                        adm.authTrialRunning || adm.authTrialPending
                          ? 'ph-spinner-gap animate-spin'
                          : 'ph-sign-in'
                      "
                      aria-hidden="true"
                    ></i>
                    {{
                      adm.authTrialRunning
                        ? t("admin:sso.editor.launching")
                        : adm.authTrialPending
                          ? t("admin:sso.editor.waiting")
                          : t("admin:sso.editor.run_test")
                    }}
                  </button>
                  <span v-if="adm.authTrialReason" class="adm-card__hint" data-raison-essai>{{
                    adm.authTrialReason
                  }}</span>
                  <span v-else-if="p?.tested && !adm.authTrial" class="text-xs ent-ok" data-teste>{{
                    t("admin:sso.editor.tested")
                  }}</span>
                </div>
                <div aria-live="polite" class="space-y-2">
                  <p v-if="adm.authTrialError" id="ent-trial-erreur" class="adm-field__warn">
                    {{ adm.authTrialError }}
                  </p>
                  <TestSteps
                    v-if="adm.authTrialSteps.some((x) => x.level !== 'ok')"
                    :steps="adm.authTrialSteps"
                  />
                  <template v-if="adm.authTrial">
                    <p id="ent-trial-decision" class="text-xs font-medium text-slate-800">
                      {{ decisionPhrase(adm.authTrial.decision) }}
                    </p>
                    <ul
                      v-if="rightsRows(adm.authTrial.rights).length"
                      class="text-xs space-y-0.5"
                      data-droits-essai
                    >
                      <li v-for="l in rightsRows(adm.authTrial.rights)" :key="l">{{ l }}</li>
                    </ul>
                    <ul v-if="adm.authTrial.warnings.length" class="text-xs text-amber-700 space-y-0.5">
                      <li v-for="(w, i) in adm.authTrial.warnings" :key="i" data-avertissement-essai>
                        {{ w }}
                      </li>
                    </ul>
                    <details v-if="adm.authTrial.claims" class="adm-details">
                      <summary>{{ t("admin:sso.editor.claims_received") }}</summary>
                      <dl class="text-xs space-y-0.5 mt-2" data-revendications>
                        <div
                          v-for="[claim, claimValue] in claimRows(adm.authTrial.claims, p ?? NO_REQUIREMENT)"
                          :key="claim"
                          class="flex gap-2"
                        >
                          <dt class="shrink-0 text-slate-500">{{ claim }}</dt>
                          <dd class="min-w-0 break-words font-mono">{{ claimValue }}</dd>
                        </div>
                      </dl>
                    </details>
                  </template>
                </div>
              </div>
              <div class="adm-field" data-bascule>
                <span class="adm-field__label">{{ t("admin:sso.editor.steps.activation") }}</span>
                <label class="flex items-center gap-2 text-sm">
                  <input
                    :id="active ? 'ent-desactiver' : 'ent-activer'"
                    type="checkbox"
                    :checked="active"
                    :disabled="adm.authBusy || !p || (!active && !!adm.authActivationReason)"
                    :title="active ? t('admin:sso.editor.disable_hint') : ''"
                    @change="toggle($event)"
                  />
                  {{ t("admin:sso.editor.enabled") }}
                </label>
                <span v-if="!active && adm.authActivationReason" class="adm-card__hint" data-raison-activer>{{
                  adm.authActivationReason
                }}</span>
              </div>
            </template>
          </div>

          <p v-if="adm.authDrawerError" class="adm-field__warn px-5 pt-2" role="alert" data-tiroir-erreur>
            {{ adm.authDrawerError }}
          </p>
          <footer class="adm-drawer__foot">
            <button
              v-if="p"
              id="ent-supprimer"
              type="button"
              class="adm-btn adm-btn--quiet adm-btn--danger-quiet adm-btn--sm mr-auto"
              :disabled="adm.authBusy || !!deleteReason"
              :title="deleteReason || t('admin:sso.editor.delete_hint')"
              @click="adm.authDelete(f.id)"
            >
              <i class="ph ph-trash" aria-hidden="true"></i> {{ t("common:actions.delete") }}
            </button>
            <span v-if="adm.authRolesLocked" class="adm-field__warn mr-auto" data-raison-enregistrer>
              {{ t(ROLES_BLOCKED_REASON) }}
            </span>
            <button v-if="step === 1" type="button" class="adm-btn adm-btn--quiet" @click="adm.authClose()">
              {{ t("common:actions.cancel") }}
            </button>
            <button
              v-else
              type="button"
              class="adm-btn adm-btn--quiet"
              :disabled="adm.authBusy"
              @click="goTo(step - 1)"
            >
              {{ t("admin:sso.editor.previous") }}
            </button>
            <button
              v-if="step < 4"
              id="ent-suivant"
              type="button"
              class="adm-btn adm-btn--primary"
              :disabled="adm.authBusy || adm.authRolesLocked"
              :title="adm.authRolesLocked ? t(ROLES_BLOCKED_REASON) : undefined"
              @click="goTo(step + 1)"
            >
              {{ t("admin:sso.editor.next") }}
            </button>
            <button
              v-else
              id="ent-fermer"
              type="button"
              class="adm-btn adm-btn--primary"
              @click="adm.authClose()"
            >
              {{ t("common:actions.close") }}
            </button>
          </footer>
        </aside>
      </div>
    </Transition>
  </teleport>
</template>
