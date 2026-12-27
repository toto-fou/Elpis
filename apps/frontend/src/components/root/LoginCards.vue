<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/root/LoginCards.vue — cards shown without a session: sign-in (skin from /api/public-config) or a forced password change. -->
<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";

import { LOGIN_KEY, rootDomain } from "../../app/root/domain";
import { chosenLoginColors } from "../../features/common/login-colors";
import { t } from "../../platform/i18n";

const a = rootDomain(LOGIN_KEY);
const lc = computed(() => a.loginConfig as Record<string, string | undefined>);
const colors = computed(() => chosenLoginColors(a.loginConfig));
/** The administrator's colors take the place of the skin's tokens on the whole card: labels, fields and logo included. */
const cardStyle = computed(() => {
  if (!colors.value) return null;
  const { card_color: card, text_color: text } = colors.value;
  return {
    "--surface": card,
    "--surface-2": card,
    "--border": `color-mix(in srgb, ${text} 25%, transparent)`,
    ...Object.fromEntries([500, 600, 700, 800, 900].map((n) => [`--text-${n}`, text])),
  };
});
const buttonStyle = computed(() => colors.value && { background: colors.value.btn_color, color: "#ffffff" });
// Logo served by the backend: path left as is (no Vite asset import).
const LOGO = "static/elpis-256.png";

const FIELD_CLASS =
  "w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-700 focus:bg-white focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none transition-colors";
const passwordInput = ref<HTMLInputElement | null>(null);
const newPasswordInput = ref<HTMLInputElement | null>(null);
const confirmInput = ref<HTMLInputElement | null>(null);
const confirmValue = ref("");
const forceError = ref("");
const reveal = ref({ password: false, newPassword: false, confirm: false });
const methods = computed(() => a.loginMethods ?? []);
const localOpen = ref(false);
const proofInput = ref<HTMLInputElement | null>(null);
const SSO_BUTTON_CLASS =
  "w-full bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium py-2.5 rounded-lg text-sm transition-colors shadow-sm flex items-center justify-center gap-2 disabled:opacity-60";

watch(
  () => a.loginError,
  async (error) => {
    if (!error) return;
    await nextTick();
    passwordInput.value?.focus();
  },
);

watch(
  () => a.proofUsername != null,
  async (open) => {
    if (!open) return;
    await nextTick();
    proofInput.value?.focus();
  },
);

async function applyForcedChange(): Promise<void> {
  forceError.value = "";
  if (!a.newPasswordForce) {
    forceError.value = t("auth:force_change.empty");
    newPasswordInput.value?.focus();
  } else if (a.newPasswordForce !== confirmValue.value) {
    forceError.value = t("auth:force_change.mismatch");
    await nextTick();
    confirmInput.value?.focus();
  } else {
    await a.submitForcePasswordChange();
  }
}
</script>

<template>
  <!-- z-[9990]: above the windows outside the "signed in" blocks (transfer 6000, confirmation 7000, menu 8000),
       otherwise painted over the form when the session expires with a window open. -->
  <div
    v-if="!a.sessionPending && !a.user && !a.mustChangePassword"
    class="fixed inset-0 z-[9990] flex items-center justify-center p-4"
    :style="{ background: colors?.bg_color ?? 'var(--app-bg)' }"
  >
    <div class="bg-white rounded-2xl shadow-xl ring-1 ring-slate-200 p-8 w-full max-w-sm" :style="cardStyle">
      <div class="text-center mb-6">
        <div class="elpis-login-logo w-16 h-16 rounded-2xl mx-auto mb-4 overflow-hidden shadow-md">
          <img
            :src="(lc.icon_type === 'image' && lc.logo_b64) || LOGO"
            alt=""
            class="w-full h-full object-cover"
          />
        </div>
        <h1 class="text-2xl font-bold text-slate-800">
          {{ lc.title || t("auth:login.title") }}
        </h1>
        <p v-if="lc.subtitle" class="text-sm mt-1 text-slate-500" :style="colors && { opacity: 0.75 }">
          {{ lc.subtitle }}
        </p>
      </div>
      <div v-if="a.authReturn" role="alert" class="mb-4 text-center text-sm" data-auth-retour>
        <p class="text-red-600 font-medium">{{ a.authReturn.message }}</p>
        <p v-if="a.authReturn.reference" class="text-xs text-slate-500 mt-1">
          {{ t("auth:login.reference", { value: a.authReturn.reference }) }}
        </p>
      </div>
      <form
        v-if="a.proofUsername != null"
        class="space-y-4"
        data-preuve-titulaire
        @submit.prevent="a.submitProof?.()"
      >
        <p class="text-sm text-slate-600">
          {{ t("auth:proof.intro", { username: a.proofUsername }) }}
        </p>
        <div>
          <label for="preuve-mdp" class="block text-sm font-medium text-slate-600 mb-1">{{
            t("auth:fields.password")
          }}</label>
          <input
            id="preuve-mdp"
            ref="proofInput"
            v-model="a.proofPassword"
            type="password"
            autocomplete="current-password"
            :aria-invalid="a.proofError ? 'true' : undefined"
            :aria-describedby="a.proofError ? 'preuve-erreur' : undefined"
            :class="FIELD_CLASS"
          />
        </div>
        <div
          v-if="a.proofError"
          id="preuve-erreur"
          role="alert"
          class="text-red-600 text-center text-sm font-medium"
        >
          {{ a.proofError }}
        </div>
        <button
          type="submit"
          :disabled="a.proofBusy || !a.proofPassword"
          class="w-full bg-blue-600 hover:bg-blue-700 text-white font-medium py-2.5 rounded-lg transition-colors shadow-sm flex items-center justify-center gap-2 disabled:opacity-60"
          :style="buttonStyle"
        >
          <i v-if="a.proofBusy" class="ph ph-spinner animate-spin"></i
          ><span>{{ t("auth:proof.submit") }}</span>
        </button>
        <button
          type="button"
          class="w-full text-sm text-slate-500 hover:text-slate-700"
          @click="a.cancelProof?.()"
        >
          {{ t("common:actions.cancel") }}
        </button>
      </form>
      <template v-else>
        <div v-if="methods.length > 0" class="space-y-2 mb-4" data-methodes-sso>
          <button
            v-for="m in methods"
            :key="m.id"
            type="button"
            :disabled="a.ssoBusy"
            :class="SSO_BUTTON_CLASS"
            data-sso
            @click="a.startSso?.(m.id)"
          >
            <i v-if="a.ssoBusy" class="ph ph-spinner animate-spin" aria-hidden="true"></i>
            <span>{{ t("auth:sso.sign_in_with", { name: m.label }) }}</span>
          </button>
          <div v-if="a.ssoError" role="alert" class="text-red-600 text-center text-sm font-medium">
            {{ a.ssoError }}
          </div>
          <button
            type="button"
            class="w-full text-sm text-slate-500 hover:text-slate-700 flex items-center justify-center gap-1"
            :aria-expanded="localOpen"
            aria-controls="login-local"
            data-compte-local
            @click="localOpen = !localOpen"
          >
            {{ t("auth:sso.local_account") }}
            <i class="ph text-xs" :class="localOpen ? 'ph-caret-up' : 'ph-caret-down'" aria-hidden="true"></i>
          </button>
        </div>
        <form
          v-show="methods.length === 0 || localOpen"
          :id="methods.length > 0 ? 'login-local' : undefined"
          class="space-y-4"
          @submit.prevent="a.login"
        >
          <div>
            <label for="login-identifiant" class="block text-sm font-medium text-slate-600 mb-1">{{
              t("auth:fields.username")
            }}</label>
            <input
              id="login-identifiant"
              v-model="a.loginForm.username"
              type="text"
              autocomplete="username"
              :aria-invalid="a.loginError ? 'true' : undefined"
              :aria-describedby="a.loginError ? 'login-erreur' : undefined"
              :class="FIELD_CLASS"
            />
          </div>
          <div>
            <label for="login-mdp" class="block text-sm font-medium text-slate-600 mb-1">{{
              t("auth:fields.password")
            }}</label>
            <div class="relative">
              <input
                id="login-mdp"
                ref="passwordInput"
                v-model="a.loginForm.password"
                :type="reveal.password ? 'text' : 'password'"
                autocomplete="current-password"
                :aria-invalid="a.loginError ? 'true' : undefined"
                :aria-describedby="a.loginError ? 'login-erreur' : undefined"
                :class="FIELD_CLASS + ' pr-11'"
              />
              <button
                type="button"
                :aria-label="reveal.password ? t('auth:password.hide') : t('auth:password.show')"
                :aria-pressed="reveal.password"
                class="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 rounded-md text-slate-500 hover:bg-slate-100 flex items-center justify-center"
                @click="reveal.password = !reveal.password"
              >
                <i class="ph" :class="reveal.password ? 'ph-eye-slash' : 'ph-eye'" aria-hidden="true"></i>
              </button>
            </div>
          </div>
          <div
            v-if="a.loginError"
            id="login-erreur"
            role="alert"
            class="text-red-600 text-center text-sm font-medium"
          >
            {{ a.loginError }}
          </div>
          <button
            type="submit"
            :disabled="a.isLoading"
            class="w-full bg-blue-600 hover:bg-blue-700 text-white font-medium py-2.5 rounded-lg transition-colors shadow-sm flex items-center justify-center gap-2"
            :style="buttonStyle"
          >
            <i v-if="a.isLoading" class="ph ph-spinner animate-spin"></i
            ><span>{{ a.isLoading ? t("auth:login.busy") : t("auth:login.submit") }}</span>
          </button>
        </form>
      </template>
    </div>
  </div>

  <div
    v-else-if="!a.user && a.mustChangePassword"
    class="fixed inset-0 z-[9990] flex items-center justify-center p-4"
    style="background: var(--app-bg)"
  >
    <div
      class="bg-white rounded-2xl shadow-xl ring-1 ring-slate-200 p-8 w-full max-w-sm animate-[slideUp_0.2s]"
    >
      <div class="text-center mb-6">
        <div
          class="w-16 h-16 bg-orange-500 rounded-2xl mx-auto flex items-center justify-center mb-4 shadow-md shadow-orange-500/30"
        >
          <i class="ph ph-lock-key text-3xl text-white"></i>
        </div>
        <h1 class="text-xl font-bold text-slate-800">{{ t("auth:force_change.title") }}</h1>
        <p class="text-sm text-slate-500 mt-2">{{ t("auth:force_change.subtitle") }}</p>
      </div>
      <form class="space-y-4" novalidate @submit.prevent="applyForcedChange">
        <div>
          <label for="force-nouveau" class="block text-sm font-medium text-slate-600 mb-1">{{
            t("auth:force_change.new_password")
          }}</label>
          <div class="relative">
            <input
              id="force-nouveau"
              ref="newPasswordInput"
              v-model="a.newPasswordForce"
              :type="reveal.newPassword ? 'text' : 'password'"
              autocomplete="new-password"
              :class="FIELD_CLASS + ' pr-11'"
            />
            <button
              type="button"
              :aria-label="reveal.newPassword ? t('auth:password.hide') : t('auth:password.show')"
              :aria-pressed="reveal.newPassword"
              class="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 rounded-md text-slate-500 hover:bg-slate-100 flex items-center justify-center"
              @click="reveal.newPassword = !reveal.newPassword"
            >
              <i class="ph" :class="reveal.newPassword ? 'ph-eye-slash' : 'ph-eye'" aria-hidden="true"></i>
            </button>
          </div>
        </div>
        <div>
          <label for="force-confirmer" class="block text-sm font-medium text-slate-600 mb-1">{{
            t("common:actions.confirm")
          }}</label>
          <div class="relative">
            <input
              id="force-confirmer"
              ref="confirmInput"
              v-model="confirmValue"
              :type="reveal.confirm ? 'text' : 'password'"
              autocomplete="new-password"
              :aria-invalid="forceError ? 'true' : undefined"
              :aria-describedby="forceError ? 'force-erreur' : undefined"
              :class="FIELD_CLASS + ' pr-11'"
            />
            <button
              type="button"
              :aria-label="reveal.confirm ? t('auth:password.hide') : t('auth:password.show')"
              :aria-pressed="reveal.confirm"
              class="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 rounded-md text-slate-500 hover:bg-slate-100 flex items-center justify-center"
              @click="reveal.confirm = !reveal.confirm"
            >
              <i class="ph" :class="reveal.confirm ? 'ph-eye-slash' : 'ph-eye'" aria-hidden="true"></i>
            </button>
          </div>
        </div>
        <div
          v-if="forceError"
          id="force-erreur"
          role="alert"
          class="text-red-600 text-center text-sm font-medium"
        >
          {{ forceError }}
        </div>
        <button
          type="submit"
          :disabled="a.isLoading"
          class="w-full bg-blue-600 hover:bg-blue-700 text-white font-medium py-2.5 rounded-lg transition-colors shadow-sm flex items-center justify-center gap-2"
        >
          <i v-if="a.isLoading" class="ph ph-spinner animate-spin"></i
          ><span>{{ t("auth:force_change.submit") }}</span>
        </button>
      </form>
    </div>
  </div>
</template>
