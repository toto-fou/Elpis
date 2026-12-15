<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConsoleModals.vue — local console modals (password, new account). -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
</script>

<template>
  <Transition name="modal">
    <div
      v-if="adm.resetTarget || adm.resetTargets.length"
      class="fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="adm.closeReset"
    >
      <div
        class="bg-white p-6 rounded-2xl w-full max-w-sm shadow-2xl border border-slate-200"
        role="dialog"
        aria-modal="true"
        :aria-label="t('admin:accounts.modals.reset.label')"
        tabindex="-1"
        data-a11y-modal
      >
        <h3 class="font-bold mb-4 text-lg text-slate-800">
          <i18next :translation="t('admin:accounts.modals.reset.title')">
            <template #name>
              <span class="text-blue-600">{{ adm.resetLabel }}</span>
            </template>
          </i18next>
        </h3>
        <input
          v-model="adm.newPasswordInput"
          :placeholder="t('admin:accounts.modals.reset.placeholder')"
          autofocus
          class="w-full bg-slate-50 border border-slate-200 p-3 rounded-lg mb-5 outline-none focus:ring-1 focus:ring-blue-500 font-medium text-sm text-slate-700 transition-colors"
          @keydown.enter="adm.newPasswordInput && adm.confirmReset()"
        />
        <div class="flex justify-end gap-2">
          <button class="adm-btn adm-btn--quiet" @click="adm.closeReset">
            {{ t("common:actions.cancel") }}
          </button>
          <button class="adm-btn adm-btn--primary" @click="adm.confirmReset">
            {{ t("admin:accounts.modals.reset.apply") }}
          </button>
        </div>
      </div>
    </div>
  </Transition>

  <Transition name="modal">
    <div
      v-if="adm.detachTarget"
      class="fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="adm.detachClose"
    >
      <div
        class="bg-white p-6 rounded-2xl w-full max-w-sm shadow-2xl border border-slate-200"
        role="dialog"
        aria-modal="true"
        :aria-label="t('admin:accounts.modals.detach.label')"
        tabindex="-1"
        data-a11y-modal
        @keydown.esc.stop="adm.detachClose"
      >
        <h3 class="font-bold mb-2 text-lg text-slate-800">
          <i18next :translation="t('admin:accounts.modals.detach.title')">
            <template #name>
              <span class="text-blue-600">{{ adm.detachTarget.username }}</span>
            </template>
          </i18next>
        </h3>
        <p class="adm-card__hint mb-3">
          {{ t("admin:accounts.modals.detach.hint") }}
        </p>
        <input
          v-model="adm.detachPassword"
          type="text"
          autocomplete="off"
          data-detach-mdp
          :placeholder="t('admin:accounts.modals.temp_password')"
          autofocus
          class="w-full bg-slate-50 border border-slate-200 p-3 rounded-lg mb-3 outline-none focus:ring-1 focus:ring-blue-500 font-medium text-sm text-slate-700 transition-colors"
          @keydown.enter="adm.detachConfirm()"
        />
        <p v-if="adm.detachError" class="adm-field__warn mb-3" role="alert">{{ adm.detachError }}</p>
        <div class="flex justify-end gap-2">
          <button class="adm-btn adm-btn--quiet" @click="adm.detachClose">
            {{ t("common:actions.cancel") }}
          </button>
          <button
            class="adm-btn adm-btn--primary"
            data-detach-valider
            :disabled="adm.detachBusy || !adm.detachPassword"
            @click="adm.detachConfirm()"
          >
            {{ t("admin:accounts.modals.detach.confirm") }}
          </button>
        </div>
      </div>
    </div>
  </Transition>

  <Transition name="modal">
    <div
      v-if="adm.showNewUserModal"
      class="fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="adm.showNewUserModal = false"
    >
      <div
        class="bg-white p-6 rounded-2xl w-full max-w-sm shadow-2xl border border-slate-200"
        role="dialog"
        aria-modal="true"
        :aria-label="t('admin:accounts.modals.new_user.title')"
        tabindex="-1"
        data-a11y-modal
      >
        <h3 class="font-bold mb-4 text-lg text-slate-800 flex items-center gap-2">
          <i class="ph ph-user-plus text-blue-600"></i> {{ t("admin:accounts.modals.new_user.title") }}
        </h3>
        <input
          v-model="adm.newUserForm.username"
          :placeholder="t('admin:accounts.modals.new_user.username')"
          autofocus
          class="w-full bg-slate-50 border border-slate-200 p-3 rounded-lg mb-3 outline-none focus:ring-1 focus:ring-blue-500 font-medium text-sm text-slate-700"
          @keydown.enter="
            (($event.target as HTMLInputElement).nextElementSibling as HTMLElement | null)?.focus()
          "
        />
        <input
          v-model="adm.newUserForm.password"
          :placeholder="t('admin:accounts.modals.temp_password')"
          type="text"
          class="w-full bg-slate-50 border border-slate-200 p-3 rounded-lg mb-3 outline-none focus:ring-1 focus:ring-blue-500 font-medium text-sm text-slate-700"
          @keydown.enter="adm.newUserForm.username && adm.newUserForm.password && adm.createUserAdmin()"
        />
        <div class="mb-5">
          <label class="block text-sm font-medium text-slate-700 mb-1">{{
            t("admin:accounts.modals.new_user.role")
          }}</label>
          <select
            v-model="adm.newUserForm.role"
            class="w-full bg-slate-50 border border-slate-200 p-3 rounded-lg outline-none focus:ring-1 focus:ring-blue-500 font-medium text-sm text-slate-700"
          >
            <option value="user">{{ t("admin:common.role.user") }}</option>
            <option value="moderator">{{ t("admin:common.role.moderator") }}</option>
            <option value="admin">{{ t("admin:common.role.admin") }}</option>
          </select>
        </div>
        <div class="flex justify-end gap-2">
          <button class="adm-btn adm-btn--quiet" @click="adm.showNewUserModal = false">
            {{ t("common:actions.cancel") }}
          </button>
          <button
            :disabled="!adm.newUserForm.username || !adm.newUserForm.password"
            class="adm-btn adm-btn--primary"
            @click="adm.createUserAdmin"
          >
            {{ t("common:actions.create") }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>
