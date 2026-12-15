<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/tabs/SecretsTab.vue — Settings › Secrets › Web secrets: account vault, one block per secret like the other parts, creation (web-login, http-auth, token) at the bottom. -->
<script setup lang="ts">
import { nextTick, ref, watch } from "vue";

import { useSettingsDomain } from "../../../features/settings/domain";
import { provideSecrets } from "../../../features/secrets/manager";
import SecretForm from "../../secrets/SecretForm.vue";
import SecretList from "../../secrets/SecretList.vue";
import { t } from "../../../platform/i18n";

const settings = useSettingsDomain();
const store = settings.accountSecrets;
provideSecrets(store);
const page = ref<HTMLElement | null>(null);

// Form open: focus goes to its first field; closed with focus inside (saved, cancelled, Esc), focus returns to "New secret".
watch(
  () => store.creating !== null,
  async (open) => {
    const active = globalThis.document.activeElement;
    const inside =
      !active || active === globalThis.document.body || !!active.closest("[data-formulaire-secret]");
    await nextTick();
    if (open) page.value?.querySelector<HTMLElement>("[data-formulaire-secret] input")?.focus();
    else if (inside) page.value?.querySelector<HTMLElement>("[data-nouveau-secret]")?.focus();
  },
);
</script>

<template>
  <div ref="page" class="space-y-5 max-w-2xl" data-onglet-secrets>
    <p class="text-xs text-slate-500 leading-snug" data-regle>
      {{ t("settings:secrets.intro") }}
    </p>
    <SecretList />
    <SecretForm v-if="store.creating" mode="creation" />
    <button
      v-else
      type="button"
      class="w-full px-3 py-2 border border-dashed border-slate-300 rounded-lg text-sm text-slate-500 hover:border-blue-300 hover:text-blue-600 transition-colors flex items-center justify-center gap-1.5"
      data-nouveau-secret
      @click="store.startCreation()"
    >
      <i class="ph ph-plus" aria-hidden="true"></i> {{ t("settings:secrets.new") }}
    </button>
    <p class="text-xs text-slate-500" data-secrets-ailleurs>
      {{ t("settings:secrets.elsewhere") }}
    </p>
  </div>
</template>
