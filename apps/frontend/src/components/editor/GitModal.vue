<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/GitModal.vue — Git modals (remote repo, credentials, merge with conflict resolution); adding a repo (clone, init) has its own window, CloneModal. -->
<script setup lang="ts">
import { computed } from "vue";

import { useEditorDomain } from "../../features/editor/domain";
import { t } from "../../platform/i18n";
import CloneModal from "./CloneModal.vue";

const ed = useEditorDomain();

/** Branches that can be merged into the current one, local then remote. */
const mergeable = computed(() =>
  [
    {
      label: t("editor:git_panel.local"),
      branches: ed.gitBranches.local.filter((b) => b !== ed.gitStatus?.branch),
    },
    { label: t("editor:git_panel.remote"), branches: ed.gitBranches.remote },
  ].filter((group) => group.branches.length),
);

/** Enter in the username: focus moves to the token field. */
function nextField(e: KeyboardEvent): void {
  const target = e.target instanceof HTMLElement ? e.target : null;
  target?.parentElement?.nextElementSibling?.querySelector("input")?.focus();
}
</script>

<template>
  <CloneModal />
  <Transition name="modal">
    <div
      v-if="ed.showGitRemoteModal"
      class="fixed inset-0 z-[5000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="ed.showGitRemoteModal = false"
      @keydown.esc="ed.showGitRemoteModal = false"
    >
      <div
        class="bg-white rounded-2xl shadow-2xl ring-1 ring-slate-200 w-96 max-w-full overflow-hidden"
        role="dialog"
        aria-modal="true"
        :aria-label="t('editor:git_modal.remote_label')"
        tabindex="-1"
        data-a11y-modal
      >
        <div class="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 class="text-sm font-semibold text-slate-800 flex items-center gap-2.5">
            <span
              class="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center text-blue-500 shrink-0"
              ><i class="ph ph-globe text-base" aria-hidden="true"></i
            ></span>
            {{ t("editor:git_modal.remote_title") }}
          </h2>
          <button
            :aria-label="t('common:actions.close')"
            class="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors flex items-center justify-center shrink-0"
            @click="ed.showGitRemoteModal = false"
          >
            <i class="ph ph-x text-lg" aria-hidden="true"></i>
          </button>
        </div>
        <div class="p-4 space-y-3">
          <div>
            <label class="text-xs font-medium text-slate-500 block mb-1">{{
              t("editor:git_modal.origin_url")
            }}</label><input
              v-model="ed.gitRemoteForm.url"
              :placeholder="
                ed.gitStatus && ed.gitStatus.remote_url
                  ? ed.gitStatus.remote_url
                  : t('editor:git_modal.remote_placeholder')
              "
              autofocus
              class="set-input font-mono"
            />
          </div>
          <button
            :disabled="!ed.gitRemoteForm.url || ed.gitLoading"
            class="w-full py-2.5 text-sm font-semibold rounded-lg transition flex items-center justify-center gap-2"
            :class="
              ed.gitLoading
                ? 'bg-blue-600/70 text-white cursor-wait'
                : !ed.gitRemoteForm.url
                  ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                  : 'bg-blue-600 hover:bg-blue-500 text-white'
            "
            @click="ed.gitSetRemote"
          >
            <i v-if="ed.gitLoading" class="ph ph-spinner-gap animate-spin" aria-hidden="true"></i
            ><i v-else class="ph ph-check" aria-hidden="true"></i> {{ t("common:actions.save") }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
  <Transition name="modal">
    <div
      v-if="ed.showGitAuth"
      class="fixed inset-0 z-[5000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="ed.showGitAuth = false"
      @keydown.esc="ed.showGitAuth = false"
    >
      <div
        class="bg-white rounded-2xl shadow-2xl ring-1 ring-slate-200 w-96 max-w-full overflow-hidden"
        role="dialog"
        aria-modal="true"
        :aria-label="t('editor:git_modal.auth_title')"
        tabindex="-1"
        data-a11y-modal
      >
        <div class="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 class="text-sm font-semibold text-slate-800 flex items-center gap-2.5">
            <span
              class="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center text-amber-500 shrink-0"
              ><i class="ph ph-key text-base" aria-hidden="true"></i
            ></span>
            {{ t("editor:git_modal.auth_title") }}
          </h2>
          <button
            :aria-label="t('common:actions.close')"
            class="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors flex items-center justify-center shrink-0"
            @click="ed.showGitAuth = false"
          >
            <i class="ph ph-x text-lg" aria-hidden="true"></i>
          </button>
        </div>
        <div class="p-4 space-y-3">
          <p class="text-[11px] text-slate-500">
            {{ t("editor:git_modal.auth_help", { server: ed.gitCredOrigin }) }}
          </p>
          <div>
            <label class="text-xs font-medium text-slate-500 block mb-1">{{
              t("editor:git_modal.user")
            }}</label>

            <input
              v-model="ed.gitCredUser"
              :placeholder="t('editor:git_modal.user_placeholder')"
              autofocus
              class="set-input font-mono"
              @keydown.enter="nextField"
            />
          </div>
          <div>
            <label class="text-xs font-medium text-slate-500 block mb-1">{{
              t("editor:git_modal.token")
            }}</label>
            <div class="relative">
              <input
                v-model="ed.gitCredToken"
                :type="ed.gitCredShowPwd ? 'text' : 'password'"
                :placeholder="t('editor:git_modal.token_placeholder')"
                class="set-input font-mono"
                style="padding-right: 2.25rem"
                @keydown.enter="ed.gitAfterAuth()"
              />
              <button
                type="button"
                :aria-label="
                  ed.gitCredShowPwd ? t('editor:git_modal.hide_token') : t('editor:git_modal.show_token')
                "
                class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition"
                @click="ed.gitCredShowPwd = !ed.gitCredShowPwd"
              >
                <i
                  class="ph text-sm"
                  :class="ed.gitCredShowPwd ? 'ph-eye-slash' : 'ph-eye'"
                  aria-hidden="true"
                ></i>
              </button>
            </div>
          </div>
          <button
            :disabled="!ed.gitCredUser || !ed.gitCredToken || ed.gitLoading"
            class="w-full py-2.5 text-sm font-semibold rounded-lg transition flex items-center justify-center gap-2"
            :class="
              ed.gitCredUser && ed.gitCredToken && !ed.gitLoading
                ? 'bg-blue-600 hover:bg-blue-500 text-white'
                : ed.gitLoading
                  ? 'bg-blue-600/70 text-white cursor-wait'
                  : 'bg-slate-100 text-slate-400 cursor-not-allowed'
            "
            @click="ed.gitAfterAuth()"
          >
            <i v-if="ed.gitLoading" class="ph ph-spinner-gap animate-spin" aria-hidden="true"></i
            ><i v-else class="ph ph-check" aria-hidden="true"></i> {{ t("common:actions.validate") }}
          </button>
          <p class="text-[10px] text-slate-400 text-center">
            {{ t("editor:git_modal.auth_session_only") }}
          </p>
        </div>
      </div>
    </div>
  </Transition>
  <Transition name="modal">
    <div
      v-if="ed.showGitMergeModal"
      class="fixed inset-0 z-[5000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="ed.showGitMergeModal = false"
      @keydown.esc="ed.showGitMergeModal = false"
    >
      <div
        class="bg-white rounded-2xl shadow-2xl ring-1 ring-slate-200 w-[480px] max-w-full max-h-[80vh] flex flex-col overflow-hidden"
        role="dialog"
        aria-modal="true"
        :aria-label="t('editor:git_modal.merge_label')"
        tabindex="-1"
        data-a11y-modal
      >
        <div class="px-5 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
          <h2 class="text-sm font-semibold text-slate-800 flex items-center gap-2.5">
            <span
              class="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center text-blue-500 shrink-0"
              ><i class="ph ph-git-merge text-base" aria-hidden="true"></i
            ></span>
            {{ t("editor:git_modal.merge_title") }}
          </h2>
          <button
            :aria-label="t('common:actions.close')"
            class="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors flex items-center justify-center shrink-0"
            @click="ed.showGitMergeModal = false"
          >
            <i class="ph ph-x text-lg" aria-hidden="true"></i>
          </button>
        </div>
        <div class="p-4 space-y-3 overflow-y-auto custom-scrollbar">
          <div>
            <label class="text-xs font-medium text-slate-500 block mb-1.5">{{
              t("editor:git_modal.merge_into", { branch: ed.gitStatus ? ed.gitStatus.branch : "" })
            }}</label>

            <select
              v-model="ed.gitMergeBranch"
              autofocus
              class="set-select w-full font-mono"
              @change="ed.gitLoadMergePreview(ed.gitMergeBranch)"
            >
              <option value="" disabled>{{ t("editor:git_modal.select_branch") }}</option>
              <optgroup v-for="group in mergeable" :key="group.label" :label="group.label">
                <option v-for="b in group.branches" :key="b" :value="b">{{ b }}</option>
              </optgroup>
            </select>
          </div>

          <template v-if="ed.gitMergePreview">
            <div class="flex items-center gap-3 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
              <div class="text-center">
                <div class="text-lg font-bold text-slate-800">{{ ed.gitMergePreview.commits.length }}</div>
                <div class="text-xs font-semibold text-slate-500">{{ t("editor:git_modal.commits") }}</div>
              </div>
              <div class="text-center">
                <div class="text-lg font-bold text-slate-800">{{ ed.gitMergePreview.files.length }}</div>
                <div class="text-xs font-semibold text-slate-500">{{ t("editor:explorer.files") }}</div>
              </div>
              <div class="text-center">
                <div class="text-lg font-bold text-emerald-600">+{{ ed.gitMergePreview.total_add }}</div>
                <div class="text-xs font-semibold text-slate-500">{{ t("editor:git_modal.additions") }}</div>
              </div>
              <div class="text-center">
                <div class="text-lg font-bold text-rose-500">-{{ ed.gitMergePreview.total_del }}</div>
                <div class="text-xs font-semibold text-slate-500">{{ t("editor:git_modal.deletions") }}</div>
              </div>
            </div>

            <div v-if="ed.gitMergePreview.commits.length">
              <div class="text-xs font-medium text-slate-500 mb-1">
                {{ t("editor:git_modal.commits_to_merge") }}
              </div>
              <div
                class="bg-slate-50 border border-slate-200 rounded-lg max-h-32 overflow-y-auto custom-scrollbar"
              >
                <div
                  v-for="c in ed.gitMergePreview.commits"
                  :key="c.short"
                  class="flex items-center gap-2 px-2.5 py-1 text-[11px] border-b border-slate-100 last:border-0"
                >
                  <span class="text-blue-600 font-mono shrink-0">{{ c.short }}</span>
                  <span class="text-slate-700 truncate flex-1">{{ c.message }}</span>
                  <span class="text-[9px] text-slate-400 shrink-0">{{ c.author }}</span>
                </div>
              </div>
            </div>

            <div v-if="ed.gitMergePreview.files.length">
              <div class="text-xs font-medium text-slate-500 mb-1">
                {{ t("editor:git_modal.changed_files") }}
              </div>
              <div
                class="bg-slate-50 border border-slate-200 rounded-lg max-h-40 overflow-y-auto custom-scrollbar"
              >
                <div
                  v-for="f in ed.gitMergePreview.files"
                  :key="f.path"
                  class="flex items-center gap-2 px-2.5 py-1 text-[11px] border-b border-slate-100 last:border-0"
                >
                  <span class="text-slate-700 font-mono truncate flex-1">{{ f.path }}</span>
                  <span class="text-emerald-600 text-[10px] font-mono font-bold shrink-0">+{{ f.add }}</span>
                  <span class="text-rose-500 text-[10px] font-mono font-bold shrink-0">-{{ f.del }}</span>
                </div>
              </div>
            </div>
            <div
              v-if="
                !ed.gitMergePreview.commits.length &&
                !ed.gitMergePreview.files.length &&
                !ed.gitMergePreview.conflicts
              "
              class="text-center py-3 text-xs text-slate-500"
            >
              <i class="ph ph-check-circle text-emerald-600" aria-hidden="true"></i>
              {{ t("editor:git_modal.up_to_date") }}
            </div>

            <div v-if="ed.gitMergePreview.conflicts && ed.gitMergePreview.conflicts.length" class="space-y-3">
              <div class="bg-rose-500/10 border border-rose-500/20 rounded-lg p-3">
                <div class="text-sm font-semibold text-rose-600 flex items-center gap-2 mb-2">
                  <i class="ph ph-warning-circle" aria-hidden="true"></i>
                  {{
                    t("editor:git_modal.conflicts_detected", { count: ed.gitMergePreview.conflicts.length })
                  }}
                </div>
                <div class="text-[11px] text-rose-500 mb-3">
                  {{ t("editor:git_modal.conflicts_help") }}
                </div>
                <div class="bg-white/60 rounded max-h-32 overflow-y-auto custom-scrollbar">
                  <div
                    v-for="f in ed.gitMergePreview.conflicts"
                    :key="f"
                    class="flex items-center gap-2 px-2.5 py-1 text-[11px] border-b border-rose-500/10 last:border-0"
                  >
                    <i class="ph ph-warning text-rose-500 text-xs" aria-hidden="true"></i>
                    <span class="text-rose-600 font-mono truncate flex-1">{{ f }}</span>

                    <button
                      :disabled="ed.gitLoading"
                      class="shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-600"
                      :title="t('editor:git_modal.take_version_of', { branch: ed.gitMergeBranch })"
                      @click="ed.gitMergeResolve('incoming', [f])"
                    >
                      {{ ed.gitMergeBranch || t("editor:git_modal.theirs") }}
                    </button>
                    <button
                      :disabled="ed.gitLoading"
                      class="shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-600"
                      :title="
                        t('editor:git_modal.keep_version_of', {
                          branch: ed.gitStatus ? ed.gitStatus.branch : '',
                        })
                      "
                      @click="ed.gitMergeResolve('current', [f])"
                    >
                      {{ ed.gitStatus ? ed.gitStatus.branch : t("editor:git_modal.ours") }}
                    </button>
                  </div>
                </div>
              </div>
              <div class="grid grid-cols-2 gap-2">
                <button
                  :disabled="ed.gitLoading"
                  class="py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition flex items-center justify-center gap-1.5"
                  @click="ed.gitMergeResolve('incoming')"
                >
                  <i class="ph ph-arrow-left text-sm" aria-hidden="true"></i>
                  {{ t("editor:git_modal.keep", { branch: ed.gitMergeBranch }) }}
                </button>
                <button
                  :disabled="ed.gitLoading"
                  class="py-2 text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white rounded-lg transition flex items-center justify-center gap-1.5"
                  @click="ed.gitMergeResolve('current')"
                >
                  <i class="ph ph-shield text-sm" aria-hidden="true"></i>
                  {{ t("editor:git_modal.keep", { branch: ed.gitStatus ? ed.gitStatus.branch : "" }) }}
                </button>
              </div>
              <button
                :disabled="ed.gitLoading"
                class="w-full py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg transition flex items-center justify-center gap-1.5"
                @click="ed.gitAbort()"
              >
                <i class="ph ph-x text-sm" aria-hidden="true"></i> {{ t("editor:git_modal.abort_merge") }}
              </button>
            </div>
          </template>
          <div v-else-if="ed.gitLoading && ed.gitMergeBranch" class="text-center py-4">
            <i class="ph ph-spinner-gap animate-spin text-slate-400 text-xl" aria-hidden="true"></i>
          </div>

          <div
            v-if="
              !ed.gitMergePreview || !ed.gitMergePreview.conflicts || !ed.gitMergePreview.conflicts.length
            "
            class="space-y-2"
          >
            <button
              :disabled="
                !ed.gitMergeBranch ||
                ed.gitLoading ||
                !!(
                  ed.gitMergePreview &&
                  !(ed.gitMergePreview.commits && ed.gitMergePreview.commits.length) &&
                  !(ed.gitMergePreview.conflicts && ed.gitMergePreview.conflicts.length)
                )
              "
              class="w-full py-2.5 text-sm font-semibold rounded-lg transition flex items-center justify-center gap-2"
              :class="
                ed.gitMergeBranch
                  ? 'bg-blue-600 hover:bg-blue-700 text-white'
                  : 'bg-slate-100 text-slate-400 cursor-not-allowed'
              "
              @click="ed.gitExecuteMerge('')"
            >
              <i class="ph ph-git-merge" aria-hidden="true"></i>
              {{
                t("editor:git_modal.merge_button", {
                  from: ed.gitMergeBranch,
                  to: ed.gitStatus ? ed.gitStatus.branch : "",
                })
              }}
            </button>
            <div v-if="ed.gitMergeBranch" class="flex gap-2">
              <button
                :disabled="ed.gitLoading"
                class="flex-1 py-1.5 text-[10px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-600 rounded transition"
                :title="t('editor:git_modal.priority_theirs_title')"
                @click="ed.gitExecuteMerge('theirs')"
              >
                {{ t("editor:git_modal.priority", { branch: ed.gitMergeBranch }) }}
              </button>
              <button
                :disabled="ed.gitLoading"
                class="flex-1 py-1.5 text-[10px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-600 rounded transition"
                :title="t('editor:git_modal.priority_ours_title')"
                @click="ed.gitExecuteMerge('ours')"
              >
                {{ t("editor:git_modal.priority", { branch: ed.gitStatus ? ed.gitStatus.branch : "" }) }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Transition>
</template>
