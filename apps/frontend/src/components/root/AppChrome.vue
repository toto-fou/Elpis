<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/root/AppChrome.vue — layer shared by every view (sign-in, console, chat): restart banner, announcer, toasts, confirm/prompt/choice dialog, scroll mark of the discreet scrollbars. -->
<script setup lang="ts">
import { CHROME_KEY } from "../../app/root/domain";
import { trackScrolling } from "../../features/chat/page/scrollbars";
import A11yAnnouncer from "../A11yAnnouncer.vue";
import { t } from "../../platform/i18n";
import { useDomain } from "../../utils/domain";

const c = useDomain(CHROME_KEY);
trackScrolling();

// End of hover or focus on a toast, seen on the next frame: moving between its buttons keeps it paused.
function release(e: Event, id: number): void {
  const el = e.currentTarget as HTMLElement;
  globalThis.requestAnimationFrame(() => {
    if (!el.matches(":hover") && !el.contains(globalThis.document.activeElement)) c.resumeToast(id);
  });
}
</script>

<template>
  <Transition name="modal">
    <div
      v-if="c.systemAlert"
      role="alert"
      aria-live="assertive"
      class="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/80 p-4"
    >
      <div class="bg-white rounded-2xl shadow-2xl p-8 max-w-sm text-center">
        <i class="ph ph-arrows-clockwise text-5xl text-blue-500 mb-4 animate-spin"></i>
        <h2 class="text-xl font-bold text-slate-800 mb-2">{{ t("shell:chrome.restarting") }}</h2>
        <p class="text-sm text-slate-500 mb-6">{{ c.systemAlert }}</p>
        <div class="flex items-center justify-center gap-2 text-xs text-slate-400">
          <i class="ph ph-spinner-gap animate-spin text-blue-500"></i>
          <span>{{ t("shell:chrome.reconnecting") }}</span>
        </div>
      </div>
    </div>
  </Transition>

  <!-- sr-only announcer: events with no dedicated interface (end of a generation, model choice…). -->
  <A11yAnnouncer :text="c.announcerText" :assertive="c.announcerAssertive" />

  <!-- Toasts: above the sign-in card (z-9990), below the restart banner (z-9999). The box does not capture
       clicks (it covers the "Send" button): only its buttons do. -->
  <div
    role="status"
    aria-live="polite"
    aria-atomic="false"
    class="elpis-toasts fixed bottom-6 right-6 z-[9995] flex flex-col gap-3 pointer-events-none"
  >
    <TransitionGroup name="toast">
      <div
        v-for="toast in c.toasts"
        :key="toast.id"
        :role="['error', 'warning'].includes(toast.type) ? 'alert' : 'status'"
        class="pointer-events-none flex items-center gap-3 px-4 py-3 rounded-xl shadow-xl min-w-[300px] max-w-md"
        :class="toast.type === 'error' ? 'elpis-toast--error' : 'elpis-toast'"
        @pointerenter="c.pauseToast(toast.id)"
        @focusin="c.pauseToast(toast.id)"
        @pointerleave="release($event, toast.id)"
        @focusout="release($event, toast.id)"
      >
        <i
          class="ph text-xl"
          :class="{
            'ph-warning-circle': toast.type === 'error',
            'ph-warning text-amber-400': toast.type === 'warning',
            'ph-info text-blue-400': toast.type === 'info',
            'ph-check-circle text-green-400': !['error', 'warning', 'info'].includes(toast.type),
          }"
        ></i>
        <div class="flex-1 text-sm font-medium">{{ toast.message }}</div>
        <button
          v-if="toast.actionLabel"
          class="pointer-events-auto text-xs font-semibold text-blue-300 hover:text-white transition-colors px-2 py-0.5 rounded border border-blue-300/40 hover:border-white/60"
          @click="
            toast.onAction && toast.onAction();
            c.removeToast(toast.id);
          "
        >
          {{ toast.actionLabel }}
        </button>
        <button
          :title="t('common:actions.close')"
          :aria-label="t('common:actions.close')"
          class="pointer-events-auto opacity-60 hover:opacity-100 transition-opacity"
          @click="c.removeToast(toast.id, true)"
        >
          <i class="ph ph-x"></i>
        </button>
      </div>
    </TransitionGroup>
  </div>

  <!-- Generic dialog: Tab trapped inside it, focus returned to the trigger on close. -->
  <Transition name="modal">
    <div
      v-if="c.modalState.isOpen"
      class="fixed inset-0 z-[7000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="c.handleModalCancel"
    >
      <div
        :ref="(el) => (c.modalDialogRef = el as HTMLElement | null)"
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-modal-title"
        class="bg-white rounded-2xl shadow-2xl ring-1 ring-slate-900/5 w-full max-w-md overflow-hidden"
        @keydown.tab="c.onModalTabKey"
      >
        <div class="p-6">
          <h3 id="app-modal-title" class="text-lg font-bold text-slate-800 mb-3 flex items-center gap-3">
            <div
              class="w-10 h-10 rounded-xl flex items-center justify-center bg-slate-50"
              :class="c.modalState.isDanger ? 'text-red-500' : 'text-blue-600'"
            >
              <i
                v-if="c.modalState.type === 'confirm' && c.modalState.isDanger"
                class="ph ph-warning-circle text-xl"
              ></i>
              <i v-else-if="c.modalState.type === 'prompt'" class="ph ph-pencil-simple text-xl"></i>
              <i v-else class="ph ph-info text-xl"></i>
            </div>
            {{ c.modalState.title }}
          </h3>
          <p v-if="c.modalState.message" class="text-slate-600 text-sm mb-5">{{ c.modalState.message }}</p>
          <!-- Note that arrives after opening: its line is reserved from the start, the button does not move. -->
          <p
            v-if="c.modalState.note !== undefined"
            class="text-slate-600 text-sm -mt-2 mb-5 min-h-6"
            aria-live="polite"
          >
            {{ c.modalState.note }}
          </p>
          <div v-if="c.modalState.type === 'prompt'" class="mb-5">
            <input
              :ref="(el) => (c.modalInputRef = el as HTMLInputElement | null)"
              v-model="c.modalState.inputValue"
              :placeholder="c.modalState.placeholder"
              class="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-colors placeholder:text-slate-500 text-slate-700"
              @keydown.enter.prevent="c.handleModalSubmit"
            />
          </div>
          <!-- Typed confirmation: the irreversible needs the word copied. -->
          <div v-else-if="c.modalState.type === 'confirm' && c.modalState.requireText" class="mb-5">
            <label for="app-modal-typed" class="block text-xs font-medium text-slate-600 mb-1.5">
              <i18next :translation="t('shell:chrome.type_to_confirm')">
                <template #word>
                  <strong class="font-semibold text-slate-800">{{ c.modalState.requireText }}</strong>
                </template>
              </i18next>
            </label>
            <input
              id="app-modal-typed"
              :ref="(el) => (c.modalInputRef = el as HTMLInputElement | null)"
              v-model="c.modalState.inputValue"
              autocomplete="off"
              spellcheck="false"
              :placeholder="c.modalState.placeholder"
              class="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-colors placeholder:text-slate-500 text-slate-700"
              @keydown.enter.prevent="c.handleModalSubmit"
            />
          </div>
          <div v-if="c.modalState.type === 'choice'" class="flex flex-wrap justify-end gap-2 mt-2">
            <button
              :ref="(el) => (c.modalCancelRef = el as HTMLButtonElement | null)"
              class="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg text-sm font-medium transition-colors"
              @click="c.handleModalCancel"
            >
              {{ c.modalState.cancelLabel }}
            </button>
            <button
              v-for="ch in c.modalState.choices || []"
              :key="ch.id"
              :data-choice="ch.id"
              :class="
                ch.tone === 'primary'
                  ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-sm'
                  : ch.tone === 'danger'
                    ? 'bg-red-500 hover:bg-red-600 text-white shadow-sm'
                    : 'text-slate-700 bg-slate-100 hover:bg-slate-200'
              "
              class="px-4 py-2 rounded-lg text-sm font-medium transition-colors"
              @click="c.handleModalChoice(ch.id)"
            >
              {{ ch.label }}
            </button>
          </div>
          <div v-else class="flex justify-end gap-2 mt-2">
            <button
              :ref="(el) => (c.modalCancelRef = el as HTMLButtonElement | null)"
              class="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg text-sm font-medium transition-colors"
              @click="c.handleModalCancel"
            >
              {{ c.modalState.cancelLabel }}
            </button>
            <button
              :disabled="c.modalTypedBlocked()"
              :class="c.modalState.isDanger ? 'bg-red-500 hover:bg-red-600' : 'bg-blue-600 hover:bg-blue-700'"
              class="px-4 py-2 text-white rounded-lg text-sm font-medium shadow-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              @click="c.handleModalSubmit"
            >
              {{ c.modalState.confirmLabel }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Transition>
</template>
