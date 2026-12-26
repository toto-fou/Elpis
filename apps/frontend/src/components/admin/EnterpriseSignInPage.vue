<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/EnterpriseSignInPage.vue — Users & access › SSO OpenID Connect page: state and prerequisites, sign-in sources, accounts to link, local sign-in. -->
<script setup lang="ts">
import { computed, ref } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { shortDateTime } from "../../features/admin/timestamps";
import { providerState, inoperativeReason } from "../../features/admin/identity";
import AuthProviderDrawer from "./AuthProviderDrawer.vue";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
const BASE_URL_PLACEHOLDER = "https://elpis.example.lan";

const MODES = [
  { id: "all", label: "admin:sso.page.modes.all" },
  { id: "admins", label: "admin:sso.page.modes.admins" },
] as const;

const accounts = (n: number): string => t("admin:sso.page.accounts_linked", { count: n });
const prerequisites = computed(() => adm.authState?.prerequisites ?? null);
const full = computed(
  () => (adm.authState?.providers.length ?? 0) >= (adm.authState?.bounds.providers_max ?? 0),
);
const urlOpen = ref(false);
/** The base URL is typed automatically while it is missing, otherwise on request. */
const urlVisible = computed(() => urlOpen.value || !prerequisites.value?.public_url_https);
/** State warning: what prevents SSO from serving (empty text: nothing to report). */
const stateSentence = computed(() => {
  const state = adm.authState;
  if (!state) return "";
  if (adm.authActive.length)
    return t("admin:sso.page.active_sources", { sources: adm.authActive.map((p) => p.label).join(", ") });
  if (state.local.mode === "admins") return t("admin:sso.page.only_admins");
  return [...state.providers, ...state.invalid_providers].some((p) => p.enabled)
    ? t("admin:sso.page.inoperative_sources")
    : "";
});

async function saveUrl(): Promise<void> {
  if (await adm.authSaveSettings("url")) urlOpen.value = false;
}
/** The mode applies on click; refused or cancelled, the screen goes back to the saved mode. */
async function chooseMode(mode: (typeof MODES)[number]["id"]): Promise<void> {
  if (adm.authMode === mode) return;
  const before = adm.authMode;
  adm.authMode = mode;
  if (!(await adm.authSaveSettings("mode"))) adm.authMode = before;
}
</script>

<template>
  <div v-if="adm.adminTab === 'oidc'" class="animate-[fadeIn_0.2s]">
    <div v-if="!adm.authState || !prerequisites" class="space-y-6 min-w-0" aria-busy="true">
      <section v-for="n in 4" :key="n" class="adm-card">
        <div class="adm-card__head"><div class="adm-skeleton w-40"></div></div>
        <div class="adm-rows">
          <div class="adm-row">
            <div class="adm-skeleton w-32"></div>
            <div class="adm-skeleton w-full"></div>
          </div>
        </div>
      </section>
    </div>

    <div v-else class="space-y-6 min-w-0">
      <section id="ent-etat" class="adm-card scroll-mt-32" aria-labelledby="ent-etat-h">
        <header class="adm-card__head">
          <i class="ph ph-plugs-connected adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 id="ent-etat-h" class="adm-card__title">
              {{ adm.authActive.length ? t("admin:sso.page.sso_on") : t("admin:sso.page.sso_off") }}
            </h3>
            <p class="adm-card__hint" role="status" data-etat-page>{{ stateSentence }}</p>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row adm-row--full">
            <ul class="ent-puces" :aria-label="t('admin:sso.page.prerequisites_aria')">
              <li data-prerequis="public_url">
                <button
                  id="ent-url-puce"
                  type="button"
                  class="ent-puce"
                  :class="prerequisites.public_url_https ? 'is-ok' : 'is-ko'"
                  aria-controls="ent-url-edition"
                  :aria-expanded="urlVisible ? 'true' : 'false'"
                  @click="urlOpen = !urlOpen"
                >
                  <i
                    class="ph"
                    :class="prerequisites.public_url_https ? 'ph-check-circle' : 'ph-warning-circle'"
                    aria-hidden="true"
                  ></i>
                  {{ t("admin:sso.page.base_url")
                  }}<span class="sr-only">
                    {{
                      prerequisites.public_url_https
                        ? t("admin:sso.page.condition_met")
                        : t("admin:sso.page.condition_unmet")
                    }}</span
                  >
                  <span class="font-mono text-xs">{{
                    adm.authState.public_url || t("admin:sso.page.base_url_missing")
                  }}</span>
                </button>
              </li>
              <li data-prerequis="https">
                <button
                  id="ent-ouvrir-https"
                  type="button"
                  class="ent-puce"
                  :class="prerequisites.cookie_secure ? 'is-ok' : 'is-ko'"
                  :title="t('admin:sso.page.https_access')"
                  @click="adm.goAdminPage('https')"
                >
                  <i
                    class="ph"
                    :class="prerequisites.cookie_secure ? 'ph-check-circle' : 'ph-warning-circle'"
                    aria-hidden="true"
                  ></i>
                  {{ t("admin:sso.page.https")
                  }}<span class="sr-only">
                    {{
                      prerequisites.cookie_secure
                        ? t("admin:sso.page.condition_met")
                        : t("admin:sso.page.condition_unmet")
                    }}</span
                  >
                </button>
              </li>
              <li data-prerequis="local_admin">
                <button
                  id="ent-ouvrir-comptes"
                  type="button"
                  class="ent-puce"
                  :class="prerequisites.local_admins >= 1 ? 'is-ok' : 'is-ko'"
                  :title="t('admin:sso.page.local_admin_title')"
                  @click="adm.goAdminPage('accounts')"
                >
                  <i
                    class="ph"
                    :class="prerequisites.local_admins >= 1 ? 'ph-check-circle' : 'ph-warning-circle'"
                    aria-hidden="true"
                  ></i>
                  {{ t("admin:sso.page.local_admin")
                  }}<span class="sr-only">
                    {{
                      prerequisites.local_admins >= 1
                        ? t("admin:sso.page.condition_met")
                        : t("admin:sso.page.condition_unmet")
                    }}</span
                  >
                  <span class="font-mono text-xs">{{ prerequisites.local_admins }}</span>
                </button>
              </li>
            </ul>
            <div v-if="urlVisible" id="ent-url-edition" class="mt-3 max-w-xl space-y-1">
              <div class="adm-field__row">
                <input
                  id="ent-url"
                  v-model="adm.authUrl"
                  type="url"
                  class="set-input flex-1 font-mono text-xs"
                  :placeholder="BASE_URL_PLACEHOLDER"
                  autocomplete="off"
                  :aria-label="t('admin:sso.page.base_url')"
                  :disabled="!!adm.authUrlFrozen"
                  :title="adm.authUrlFrozen || t('admin:sso.page.base_url_help')"
                  @keydown.enter.prevent="saveUrl()"
                />
                <button
                  id="ent-enregistrer-url"
                  type="button"
                  class="adm-btn adm-btn--primary adm-btn--sm"
                  :disabled="adm.authBusy || !adm.authUrlChanged || !!adm.authUrlFrozen"
                  @click="saveUrl()"
                >
                  {{ t("common:actions.save") }}
                </button>
              </div>
              <p v-if="adm.authUrlFrozen" class="adm-card__hint" data-url-aide>{{ adm.authUrlFrozen }}</p>
              <p v-if="adm.authUrlError" class="adm-field__warn" role="alert">{{ adm.authUrlError }}</p>
            </div>
          </div>
        </div>
      </section>

      <section id="ent-fournisseurs" class="adm-card scroll-mt-32" aria-labelledby="ent-fournisseurs-h">
        <header class="adm-card__head">
          <i class="ph ph-identification-card adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 id="ent-fournisseurs-h" class="adm-card__title">{{ t("admin:sso.page.sources") }}</h3>
          </div>
          <div class="adm-card__actions">
            <button
              id="ent-ajouter"
              type="button"
              class="adm-btn adm-tool adm-btn--sm"
              :disabled="full"
              :title="
                full ? t('admin:sso.page.max_sources', { count: adm.authState.bounds.providers_max }) : ''
              "
              @click="adm.authNew()"
            >
              <i class="ph ph-plus" aria-hidden="true"></i> {{ t("common:actions.add") }}
            </button>
          </div>
        </header>
        <ul
          v-if="adm.authState.providers.length || adm.authState.invalid_providers.length"
          class="adm-rows"
          :aria-label="t('admin:sso.page.sources')"
        >
          <li
            v-for="p in adm.authState.providers"
            :key="p.id"
            class="adm-row adm-row--full"
            :data-fournisseur="p.id"
          >
            <div class="flex items-center gap-3 min-w-0">
              <div class="min-w-0 flex-1">
                <div class="font-medium text-sm truncate">{{ p.label }}</div>
                <div class="adm-card__hint">
                  {{ t("admin:sso.page.provider_line", { accounts: accounts(p.identities) })
                  }}<span v-if="providerState(p).alert" data-raison-inoperant>
                    · {{ inoperativeReason(adm.authState, p) }}</span
                  >
                </div>
              </div>
              <span class="adm-pill" :class="{ 'adm-pill--warn': providerState(p).alert }">{{
                providerState(p).label
              }}</span>
              <button
                type="button"
                class="adm-btn adm-btn--quiet adm-btn--sm"
                :aria-label="t('admin:sso.page.edit_aria', { name: p.label })"
                @click="adm.authEdit(p.id)"
              >
                <i class="ph ph-pencil-simple" aria-hidden="true"></i> {{ t("common:actions.edit") }}
              </button>
            </div>
          </li>
          <li
            v-for="(p, i) in adm.authState.invalid_providers"
            :key="'x' + i + (p.id ?? '')"
            class="adm-row adm-row--full"
          >
            <div class="flex items-center gap-3 min-w-0">
              <div class="min-w-0 flex-1">
                <div class="font-medium text-sm truncate">
                  {{ p.label ?? p.id ?? t("admin:sso.page.unreadable_source") }}
                </div>
                <div class="adm-card__hint">
                  {{ t("admin:sso.page.invalid_settings")
                  }}{{ p.id === null ? t("admin:sso.page.invalid_ask_admin") : "" }}
                </div>
              </div>
              <span class="adm-pill adm-pill--warn">{{ t("admin:sso.page.unreadable") }}</span>
              <button
                v-if="p.id !== null"
                type="button"
                class="adm-btn adm-btn--quiet adm-btn--danger-quiet adm-btn--sm"
                :disabled="adm.authBusy"
                @click="adm.authDelete(p.id, false)"
              >
                <i class="ph ph-trash" aria-hidden="true"></i> {{ t("common:actions.delete") }}
              </button>
            </div>
          </li>
        </ul>
        <p v-else class="adm-empty px-5 py-4">{{ t("admin:sso.page.no_source") }}</p>
        <p v-if="adm.authListError" class="adm-field__warn px-5 pb-3" role="alert">
          {{ adm.authListError }}
        </p>
      </section>

      <section id="ent-comptes" class="adm-card scroll-mt-32" aria-labelledby="ent-prelien-h" data-prelinks>
        <header class="adm-card__head">
          <i class="ph ph-link adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 id="ent-prelien-h" class="adm-card__title">{{ t("admin:sso.page.prelinks") }}</h3>
            <p id="ent-prelien-raison" class="adm-card__hint" data-prelinks-raison>{{ adm.prelinkReason }}</p>
          </div>
          <div v-if="adm.authState.providers.length > 1" class="adm-card__actions">
            <select
              id="ent-prelien-fournisseur"
              v-model="adm.prelinkProvider"
              class="set-select"
              :aria-label="t('admin:sso.page.source_aria')"
            >
              <option value="">{{ t("admin:sso.page.source_option") }}</option>
              <option v-for="p in adm.authState.providers" :key="p.id" :value="p.id">{{ p.label }}</option>
            </select>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row adm-row--full">
            <ul v-if="adm.prelinks.length" class="space-y-1" :aria-label="t('admin:sso.page.prelinks_aria')">
              <li
                v-for="p in adm.prelinks"
                :key="p.id"
                class="flex items-center gap-2 min-w-0 text-xs"
                data-prelink
              >
                <span class="font-medium">{{ p.username ?? t("admin:sso.page.deleted_account") }}</span>
                <i class="ph ph-arrow-right text-slate-500" aria-hidden="true"></i
                ><span class="sr-only">{{ t("admin:sso.page.sr_sso_id") }}</span>
                <span class="font-mono min-w-0 truncate" data-prelink-attendu>{{ p.expected }}</span>
                <span v-if="p.waiver" class="adm-pill">{{ t("admin:sso.page.no_old_password") }}</span>
                <span class="ml-auto text-slate-500 whitespace-nowrap">{{
                  t("admin:sso.page.expires_at", { time: shortDateTime(p.expires_at) })
                }}</span>
                <button
                  type="button"
                  class="adm-btn adm-btn--icon adm-btn--danger-hover"
                  data-prelink-supprimer
                  :aria-label="
                    t('admin:sso.page.delete_link_aria', {
                      name: p.username ?? t('admin:sso.page.this_account'),
                    })
                  "
                  :disabled="adm.prelinksBusy"
                  @click="adm.prelinkDelete(p)"
                >
                  <i class="ph ph-trash" aria-hidden="true"></i>
                </button>
              </li>
            </ul>
            <p v-else class="adm-card__hint">{{ t("admin:sso.page.no_prelink") }}</p>
          </div>
          <div class="adm-row adm-row--full">
            <div class="adm-field__row">
              <select
                id="ent-prelien-compte"
                v-model.number="adm.prelinkForm.user_id"
                class="set-select"
                :aria-label="t('admin:sso.page.local_account_aria')"
                aria-describedby="ent-prelien-raison"
                :disabled="!!adm.prelinkReason"
              >
                <option :value="0">{{ t("admin:sso.page.account_option") }}</option>
                <option v-for="u in adm.prelinkAccounts" :key="u.id" :value="u.id">
                  {{ u.username
                  }}{{
                    u.is_admin === 1
                      ? t("admin:sso.page.role_admin_suffix")
                      : u.is_admin === 2
                        ? t("admin:sso.page.role_moderator_suffix")
                        : ""
                  }}
                </option>
              </select>
              <input
                id="ent-prelien-attendu"
                v-model="adm.prelinkForm.expected"
                class="set-input flex-1 font-mono text-xs"
                maxlength="256"
                autocomplete="off"
                :placeholder="t('admin:sso.page.sso_id')"
                :aria-label="t('admin:sso.page.sso_id')"
                :title="t('admin:sso.page.sso_id_title')"
                aria-describedby="ent-prelien-raison"
                :disabled="!!adm.prelinkReason"
                @keydown.enter.prevent="adm.prelinkAdd()"
              />
              <label
                class="flex items-center gap-1.5 text-xs whitespace-nowrap"
                :title="
                  adm.prelinkAdmin ? t('admin:sso.page.never_admin') : t('admin:sso.page.offline_verified')
                "
              >
                <input
                  id="ent-prelien-dispense"
                  v-model="adm.prelinkForm.waiver"
                  type="checkbox"
                  :aria-describedby="
                    adm.prelinkAdmin ? 'ent-prelien-raison ent-prelien-dispense-admin' : 'ent-prelien-raison'
                  "
                  :disabled="!!adm.prelinkReason || adm.prelinkAdmin"
                />
                {{ t("admin:sso.page.no_old_password") }}
                <span v-if="adm.prelinkAdmin" id="ent-prelien-dispense-admin" class="sr-only">{{
                  t("admin:sso.page.never_admin")
                }}</span>
              </label>
              <button
                id="ent-prelien-ajouter"
                type="button"
                class="adm-btn adm-tool adm-btn--sm"
                :disabled="adm.prelinksBusy || !adm.prelinkReady"
                @click="adm.prelinkAdd()"
              >
                <i class="ph ph-link" aria-hidden="true"></i> {{ t("admin:sso.page.link") }}
              </button>
            </div>
            <p v-if="adm.prelinksError" class="adm-field__warn mt-1" role="alert" data-prelinks-erreur>
              {{ adm.prelinksError }}
            </p>
          </div>
        </div>
      </section>

      <section id="ent-local" class="adm-card scroll-mt-32" aria-labelledby="ent-local-h">
        <header class="adm-card__head">
          <i class="ph ph-password adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 id="ent-local-h" class="adm-card__title">{{ t("admin:sso.page.local_sign_in") }}</h3>
            <p v-if="adm.authModeHelp" class="adm-card__hint" role="status" data-mode-aide>
              {{ adm.authModeHelp }}
            </p>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row adm-row--top">
            <div>
              <span id="ent-mode-lbl" class="adm-row__label">{{ t("admin:sso.page.local_password") }}</span>
            </div>
            <div>
              <div class="adm-seg" role="group" aria-labelledby="ent-mode-lbl">
                <button
                  v-for="m in MODES"
                  :key="m.id"
                  type="button"
                  :data-mode="m.id"
                  class="disabled:opacity-50 disabled:cursor-not-allowed"
                  :class="['adm-seg__btn', adm.authMode === m.id ? 'is-active' : '']"
                  :aria-pressed="adm.authMode === m.id ? 'true' : 'false'"
                  :disabled="adm.authBusy || (m.id === 'admins' && !!adm.authModeAdminsReason)"
                  :title="m.id === 'admins' ? adm.authModeAdminsReason : ''"
                  @click="chooseMode(m.id)"
                >
                  {{ t(m.label) }}
                </button>
              </div>
              <p v-if="adm.authModeError" class="adm-field__warn mt-1" role="alert">
                {{ adm.authModeError }}
              </p>
            </div>
          </div>
        </div>
      </section>

      <AuthProviderDrawer />
    </div>
  </div>
</template>
