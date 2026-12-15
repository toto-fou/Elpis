<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/CloneModal.vue — "Add a repo" window: clone from an account's repo list or from its URL (repo read, account that will serve or credentials typed on the spot, folder), or a new repo initialized in a folder (its commits are attributed automatically). -->
<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";

import {
  cloneAccess,
  proposedAccount,
  listableAccounts,
  cloneFolder,
  exampleAddress,
  readAddress,
  accountName,
  credentialScopes,
} from "../../features/editor/cloning";
import { useEditorDomain } from "../../features/editor/domain";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

type Source = "depots" | "url" | "nouveau";
const LABELS = {
  depots: "editor:clone.source_repos",
  url: "editor:clone.source_url",
  nouveau: "editor:clone.source_new",
} as const satisfies Record<Source, TextKey>;

const ed = useEditorDomain();
const tabs = ref<HTMLElement | null>(null);
const filterField = ref<HTMLInputElement | null>(null);
const addressField = ref<HTMLInputElement | null>(null);
const newField = ref<HTMLInputElement | null>(null);
const credField = ref<HTMLInputElement | null>(null);
const tokenField = ref<HTMLInputElement | null>(null);
/** Accounts whose repos can be listed. */
const accounts = computed(() => listableAccounts(ed.gitConnectors));
const picked = ref<Source | null>(null);
/** Window entered: the repo list is not drawn during the opening animation. */
const entering = ref(ed.showGitCloneModal);
/** Ways to add a repo: an account's list if there is one, a URL, a new repo. */
const sources = computed<Source[]>(() =>
  accounts.value.length ? ["depots", "url", "nouveau"] : ["url", "nouveau"],
);
/** Way shown: the one picked, else the first offered. */
const source = computed<Source>(() => {
  const s = picked.value ?? sources.value[0] ?? "url";
  return sources.value.includes(s) ? s : "url";
});
const reading = computed(() => readAddress(ed.gitCloneForm.url));
/** URL the server would not accept: said, with the reason under the field. */
const refused = computed(() => ["ssh", "credentials", "invalid"].includes(reading.value.state));
const example = computed(() => exampleAddress(ed.gitConnectors));
const repoAccess = computed(() => cloneAccess(ed.gitCloneForm.url, ed.gitConnectors));
const scopes = computed(() => credentialScopes(repoAccess.value, ed.gitConnectors));
const folder = computed(() => cloneFolder(ed.gitCloneForm.url));
/** Scheme and host of the address: where typed credentials would be sent. */
const origin = computed(() => ("origin" in repoAccess.value ? repoAccess.value.origin : ""));
/** Several accounts on the repo's server: the window says why this one is taken. */
const several = computed(() => {
  const a = repoAccess.value;
  return (
    "host" in a && (ed.gitConnectors ?? []).filter((c) => c.path !== null && c.host === a.host).length > 1
  );
});
/** Typed credentials will be used in place of an account. */
const entered = computed(() => ed.gitCloneCreds.open && ed.gitCloneCreds.token.trim() !== "");
/** Scope where the credentials will be saved; `null`: nowhere, they serve only this clone. */
const scope = computed({
  get: () =>
    scopes.value.defaultScope === null ? null : (ed.gitCloneCreds.scope ?? scopes.value.defaultScope),
  set: (v: string | null) => {
    ed.gitCloneCreds.scope = v;
  },
});

function forgetCredentials(): void {
  Object.assign(ed.gitCloneCreds, { open: false, user: "", token: "", scope: null, refused: false });
}

/** Focus goes to the field of the way shown. */
function focusField(): void {
  const fields = { depots: filterField, url: addressField, nouveau: newField };
  void nextTick(() => fields[source.value].value?.focus());
}

/** Change of way: a clone's error does not follow under the new repo, nor the reverse. */
function pick(s: Source): void {
  if ((s === "nouveau") !== (source.value === "nouveau")) {
    ed.gitError = "";
    ed.gitCloneCreds.refused = false;
  }
  picked.value = s;
}

function chooseSource(s: Source): void {
  pick(s);
  focusField();
}

/** Arrows on the tabs: the neighbouring way, focus stays on the tab. */
function neighborSource(step: number): void {
  const l = sources.value;
  pick(l[(l.indexOf(source.value) + step + l.length) % l.length] ?? "url");
  void nextTick(() => tabs.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
}

// Credentials typed for one host never go to another, nor in clear if they were typed for https: changing host or scheme clears them, closing too.
watch(origin, forgetCredentials);
watch(
  () => ed.showGitCloneModal,
  (open, prev) => {
    if (open) {
      picked.value = null;
      return focusField();
    }
    entering.value = false;
    if (prev) forgetCredentials();
  },
  { immediate: true },
);

// Accounts that arrived after opening: their list takes the place, unless a URL is already being typed.
watch(
  () => accounts.value.length > 0,
  (arrived) => {
    if (!arrived || !ed.showGitCloneModal || picked.value !== null) return;
    if (ed.gitCloneForm.url.trim()) picked.value = "url";
    else focusField();
  },
);

// A chosen scope is valid only for the repo where it was chosen.
watch(
  () => scopes.value.choices.map((c) => c.value).join("\n"),
  () => {
    ed.gitCloneCreds.scope = null;
  },
);

// Access refused: the entry opens, focus goes there.
watch(
  () => ed.gitCloneCreds.refused,
  (refusal) => {
    if (refusal) void nextTick(() => credField.value?.focus());
  },
);

// On opening, or when accounts arrive: the repos of the proposed account are listed.
watch(
  [() => ed.showGitCloneModal, accounts],
  ([open]) => {
    if (!open || ed.gitCloneConnectorId) return;
    const c = proposedAccount(accounts.value);
    if (c === null) return;
    ed.gitCloneConnectorId = String(c.id);
    void ed.gitLoadConnectorRepos(String(c.id));
  },
  { immediate: true },
);

async function cloneRepo(): Promise<void> {
  if (reading.value.state !== "read") return;
  if (await ed.gitClone(scope.value ?? undefined)) void ed.loadGitConnectors();
}

/** Operation launched by the bottom button: its label follows it, not the displayed tab. */
const init = ref(false);
const fresh = computed(() => (ed.gitLoading ? init.value : source.value === "nouveau"));

/** Bottom button: initializes the new repo, or clones the repo read. */
function submit(): void {
  if (ed.gitLoading) return;
  init.value = source.value === "nouveau";
  if (init.value) void ed.gitInit();
  else void cloneRepo();
}

function openAccounts(): void {
  ed.showGitCloneModal = false;
  void ed.openSettingsTab("secrets:git");
}

/** Enter in the username: focus moves to the token. */
function toToken(): void {
  tokenField.value?.focus();
}
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <Transition name="modal" @after-enter="entering = true">
    <div
      v-if="ed.showGitCloneModal"
      class="elpis-clone-fond fixed inset-0 z-[5000] flex justify-center bg-slate-900/80"
      @click.self="ed.showGitCloneModal = false"
      @keydown.esc="ed.showGitCloneModal = false"
    >
      <div
        class="bg-white rounded-2xl shadow-2xl ring-1 ring-slate-200 w-full max-w-lg overflow-hidden"
        role="dialog"
        aria-modal="true"
        :aria-label="t('editor:clone.dialog_label')"
        tabindex="-1"
        data-a11y-modal
        data-modale-clonage
      >
        <div class="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 class="text-sm font-semibold text-slate-800 flex items-center gap-2.5">
            <span
              class="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center text-blue-500 shrink-0"
              ><i class="ph ph-git-branch text-base" aria-hidden="true"></i
            ></span>
            {{ t("editor:clone.title") }}
          </h2>
          <button
            :aria-label="t('common:actions.close')"
            class="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors flex items-center justify-center shrink-0"
            @click="ed.showGitCloneModal = false"
          >
            <i class="ph ph-x text-lg" aria-hidden="true"></i>
          </button>
        </div>
        <div class="p-4 space-y-3">
          <div
            ref="tabs"
            class="adm-seg adm-seg--sm"
            role="tablist"
            :aria-label="t('editor:clone.ways')"
            @keydown.left.prevent="neighborSource(-1)"
            @keydown.right.prevent="neighborSource(1)"
          >
            <button
              v-for="s in sources"
              :id="'clone-onglet-' + s"
              :key="s"
              type="button"
              role="tab"
              :aria-selected="source === s ? 'true' : 'false'"
              :aria-controls="'clone-volet-' + s"
              :tabindex="source === s ? 0 : -1"
              class="adm-seg__btn"
              :class="source === s ? 'is-active' : ''"
              :data-source="s"
              @click="chooseSource(s)"
            >
              {{ t(LABELS[s]) }}
            </button>
          </div>

          <div
            v-if="source === 'depots'"
            id="clone-volet-depots"
            role="tabpanel"
            aria-labelledby="clone-onglet-depots"
            data-mes-depots
          >
            <div class="elpis-clone-compte flex items-center gap-2 mb-1.5 text-xs">
              <component
                :is="accounts.length > 1 ? 'label' : 'span'"
                :for="accounts.length > 1 ? 'clone-compte' : undefined"
                class="font-medium text-slate-500 shrink-0"
                >{{ t("editor:clone.account") }}</component
              >
              <select
                v-if="accounts.length > 1"
                id="clone-compte"
                v-model="ed.gitCloneConnectorId"
                class="set-select flex-1 min-w-0 font-mono"
                :title="t('editor:clone.account_title')"
                @change="ed.gitLoadConnectorRepos(ed.gitCloneConnectorId)"
              >
                <option v-for="c in accounts" :key="c.id" :value="String(c.id)">{{ accountName(c) }}</option>
              </select>
              <span v-else class="font-mono text-slate-700 truncate" data-compte-seul>{{
                accounts[0] ? accountName(accounts[0]) : ""
              }}</span>
            </div>
            <div class="relative mb-1.5">
              <i
                class="ph ph-magnifying-glass absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs"
                aria-hidden="true"
              ></i>
              <input
                ref="filterField"
                v-model="ed.gitCloneRepoFilter"
                :placeholder="t('editor:clone.filter_repos')"
                :aria-label="t('editor:clone.filter_repos')"
                autocomplete="off"
                class="w-full bg-slate-50 text-slate-700 text-sm pl-7 pr-3 py-1.5 rounded-lg outline-none border border-slate-200 focus:border-blue-500 focus:bg-white transition-colors placeholder:text-slate-400"
              />
            </div>
            <div
              class="elpis-clone-liste bg-slate-50 rounded-lg overflow-y-auto custom-scrollbar border border-slate-200"
              data-liste-depots
            >
              <div
                v-if="ed.gitCloneReposLoading || !entering"
                class="h-full flex items-center justify-center text-slate-400"
                role="status"
              >
                <i class="ph ph-spinner-gap animate-spin" aria-hidden="true"></i>
                <span class="sr-only">{{ t("editor:clone.loading_repos") }}</span>
              </div>
              <div
                v-else-if="ed.gitCloneReposError || !ed.gitFilteredCloneRepos.length"
                class="h-full flex flex-col items-center justify-center gap-1 px-4 text-center text-xs"
                role="status"
                data-liste-vide
              >
                <span :class="ed.gitCloneReposError ? 'text-amber-600' : 'text-slate-500'">{{
                  ed.gitCloneReposError || (ed.gitCloneRepos.length ? t("editor:clone.no_repo_match") : "")
                }}</span>
                <button
                  v-if="ed.gitCloneReposError || ed.gitCloneRepos.length"
                  type="button"
                  class="text-blue-600 hover:underline font-medium"
                  data-vers-url
                  @click="chooseSource('url')"
                >
                  {{ t("editor:clone.paste_url") }}
                </button>
              </div>
              <template v-else>
                <button
                  v-for="r in ed.gitFilteredCloneRepos"
                  :key="r.full_name"
                  type="button"
                  class="w-full text-left px-2.5 py-1.5 border-b border-slate-100 last:border-0 hover:bg-slate-100 transition-colors flex items-start gap-2"
                  :class="ed.gitCloneForm.url === r.clone_url ? 'bg-blue-500/10' : ''"
                  :aria-pressed="ed.gitCloneForm.url === r.clone_url ? 'true' : 'false'"
                  data-depot
                  @click="ed.gitPickRepo(r)"
                >
                  <i
                    class="ph text-sm mt-0.5 shrink-0"
                    :class="r.private ? 'ph-lock-simple text-amber-500' : 'ph-git-branch text-slate-400'"
                    :title="r.private ? t('editor:clone.private') : undefined"
                    aria-hidden="true"
                  ></i>
                  <span class="min-w-0 flex-1">
                    <span class="block text-xs text-slate-700 font-mono truncate">{{ r.full_name }}</span>
                    <span v-if="r.description" class="block text-xs text-slate-500 truncate">{{
                      r.description
                    }}</span>
                  </span>
                  <i
                    v-if="ed.gitCloneForm.url === r.clone_url"
                    class="ph ph-check text-blue-600 text-sm shrink-0 mt-0.5"
                    aria-hidden="true"
                  ></i>
                </button>
              </template>
            </div>
          </div>

          <div
            v-else-if="source === 'url'"
            id="clone-volet-url"
            role="tabpanel"
            aria-labelledby="clone-onglet-url"
            data-par-url
          >
            <label for="clone-url" class="text-xs font-medium text-slate-500 block mb-1">{{
              t("editor:clone.repo_url")
            }}</label>
            <input
              id="clone-url"
              ref="addressField"
              v-model="ed.gitCloneForm.url"
              :placeholder="example"
              autocomplete="off"
              spellcheck="false"
              aria-describedby="clone-aide clone-acces"
              class="set-input font-mono"
              @keydown.enter="cloneRepo"
            />
            <p
              id="clone-aide"
              class="text-xs mt-1 leading-snug"
              :class="refused ? 'text-amber-600' : 'text-slate-500'"
              aria-live="polite"
              data-aide
            >
              <template v-if="reading.state === 'ssh'">{{ t("editor:clone.help_ssh") }}</template>
              <template v-else-if="reading.state === 'credentials'">{{
                t("editor:clone.help_credentials")
              }}</template>
              <template v-else-if="reading.state === 'invalid'">
                <i18next :translation="t('editor:clone.help_invalid')">
                  <template #example
                    ><span class="font-mono">{{ example }}</span></template
                  >
                </i18next>
              </template>
              <template v-else>{{ t("editor:clone.help_default") }}</template>
            </p>
          </div>

          <div
            v-else
            id="clone-volet-nouveau"
            class="elpis-clone-recap text-xs"
            role="tabpanel"
            aria-labelledby="clone-onglet-nouveau"
            data-nouveau
          >
            <label for="init-dossier" class="font-medium text-slate-500">{{
              t("editor:explorer.folder")
            }}</label>
            <div class="min-w-0">
              <input
                id="init-dossier"
                ref="newField"
                v-model="ed.gitInitForm.dir"
                :placeholder="t('editor:clone.new_folder_placeholder')"
                autocomplete="off"
                aria-describedby="init-aide"
                class="set-input font-mono"
                @keydown.enter="submit"
              />
              <p id="init-aide" class="text-slate-500 mt-1 leading-snug">
                {{ t("editor:clone.new_folder_help") }}
              </p>
            </div>
            <span class="font-medium text-slate-500">{{ t("editor:clone.author") }}</span>
            <p class="min-w-0 text-slate-500 leading-snug" data-attribution>
              {{ t("editor:clone.author_help") }}
            </p>
          </div>

          <div
            v-if="source !== 'nouveau'"
            class="elpis-clone-recap border-t border-slate-100 pt-3 text-xs"
            data-recap
          >
            <span class="font-medium text-slate-500">{{ t("editor:clone.repo") }}</span>
            <p class="min-w-0 text-slate-500" data-depot-lu :data-etat="reading.state">
              <i18next v-if="reading.state === 'read'" :translation="t('editor:clone.repo_on_host')">
                <template #repo
                  ><span class="font-mono font-medium text-slate-800">{{ reading.repoPath }}</span></template
                >
                <template #host
                  ><span class="font-mono text-slate-700">{{ reading.host }}</span></template
                >
              </i18next>
              <span v-else-if="refused" class="text-amber-600">{{ t("editor:clone.url_refused") }}</span>
              <template v-else-if="reading.state === 'incomplete'">{{
                t("editor:clone.url_incomplete")
              }}</template>
              <template v-else>{{
                source === "depots" ? t("editor:clone.pick_repo") : t("editor:clone.paste_url_short")
              }}</template>
            </p>

            <span class="font-medium text-slate-500">{{ t("editor:clone.access") }}</span>
            <p
              id="clone-acces"
              class="min-w-0 text-slate-500 leading-snug"
              aria-live="polite"
              data-acces
              :data-etat="repoAccess.state"
            >
              <template v-if="reading.state !== 'read' || !('host' in repoAccess)">—</template>
              <template v-else-if="entered && 'host' in repoAccess">
                <i class="ph ph-key" aria-hidden="true"></i>
                <i18next :translation="t('editor:clone.credentials_entered_for')">
                  <template #host
                    ><span class="font-mono text-slate-700">{{ repoAccess.host }}</span></template
                  >
                </i18next>
              </template>
              <template v-else-if="repoAccess.state === 'account'">
                <i class="ph ph-key" aria-hidden="true"></i>
                <i18next
                  :translation="
                    t(several ? 'editor:clone.account_named_precise' : 'editor:clone.account_named')
                  "
                >
                  <template #name
                    ><span class="font-mono text-slate-700">{{
                      accountName(repoAccess.account)
                    }}</span></template
                  >
                </i18next>
                <template v-if="!ed.gitCloneCreds.open">
                  ·
                  <button
                    type="button"
                    class="text-blue-600 hover:underline font-medium"
                    data-saisir
                    @click="ed.gitCloneCreds.open = true"
                  >
                    {{ t("editor:clone.other_credentials") }}
                  </button>
                </template>
              </template>
              <template v-else-if="repoAccess.state === 'no-token' || repoAccess.state === 'to-verify'">
                <i18next
                  tag="span"
                  class="text-amber-600"
                  :translation="
                    repoAccess.state === 'to-verify'
                      ? t('editor:clone.account_to_check')
                      : t('editor:clone.account_no_token')
                  "
                >
                  <template #name
                    ><span class="font-mono">{{ accountName(repoAccess.account) }}</span></template
                  >
                </i18next>
                <template v-if="repoAccess.state === 'to-verify'">
                  ·
                  <button
                    type="button"
                    class="text-blue-600 hover:underline font-medium"
                    data-verifier
                    @click="openAccounts"
                  >
                    {{ t("editor:clone.git_accounts") }}
                  </button>
                </template>
                <template v-if="!ed.gitCloneCreds.open">
                  ·
                  <button
                    type="button"
                    class="text-blue-600 hover:underline font-medium"
                    data-saisir
                    @click="ed.gitCloneCreds.open = true"
                  >
                    {{ t("editor:clone.enter_credentials") }}
                  </button>
                </template>
              </template>
              <template v-else>
                <i18next
                  v-if="!ed.gitCloneCreds.open && scopes.choices.length"
                  :translation="t('editor:clone.no_account_public_or')"
                >
                  <template #action
                    ><button
                      type="button"
                      class="text-blue-600 hover:underline font-medium"
                      data-saisir
                      @click="ed.gitCloneCreds.open = true"
                    >
                      {{ t("editor:clone.enter_credentials") }}
                    </button></template
                  >
                </i18next>
                <template v-else>{{ t("editor:clone.no_account") }}</template>
              </template>
              <span
                v-if="
                  reading.state === 'read' &&
                  'cleartext' in repoAccess &&
                  repoAccess.cleartext &&
                  (entered || repoAccess.state === 'account')
                "
                class="text-amber-600"
                data-clair
              >
                {{ t("editor:clone.plain_http") }}</span
              >
            </p>

            <div v-if="ed.gitCloneCreds.open && scopes.choices.length" class="space-y-1.5" data-identifiants>
              <div class="grid grid-cols-2 gap-2.5">
                <div>
                  <label for="clone-identifiant" class="text-xs font-medium text-slate-500">{{
                    t("editor:clone.user")
                  }}</label>
                  <input
                    id="clone-identifiant"
                    ref="credField"
                    v-model="ed.gitCloneCreds.user"
                    autocomplete="off"
                    class="set-input mt-0.5"
                    @keydown.enter="toToken"
                  />
                </div>
                <div>
                  <label for="clone-jeton" class="text-xs font-medium text-slate-500">{{
                    t("editor:clone.token")
                  }}</label>
                  <input
                    id="clone-jeton"
                    ref="tokenField"
                    v-model="ed.gitCloneCreds.token"
                    type="password"
                    autocomplete="off"
                    :placeholder="t('editor:clone.token_placeholder')"
                    class="set-input mt-0.5"
                    @keydown.enter="cloneRepo"
                  />
                </div>
              </div>
              <div v-if="scope !== null" class="flex items-center gap-2">
                <label
                  for="clone-portee"
                  class="text-xs font-medium text-slate-500 shrink-0"
                  :title="t('editor:clone.save_for_title')"
                  >{{ t("editor:clone.save_for") }}</label
                >
                <select id="clone-portee" v-model="scope" class="set-select flex-1 min-w-0 font-mono">
                  <option v-for="p in scopes.choices" :key="p.value" :value="p.value" :disabled="p.closed">
                    {{
                      p.closed
                        ? t("editor:clone.scope_to_verify", { label: p.label })
                        : p.replaces
                          ? t("editor:clone.scope_updates", { label: p.label })
                          : p.label
                    }}
                  </option>
                </select>
              </div>
              <p v-else class="text-xs text-slate-500" data-non-enregistres>
                {{ t("editor:clone.not_saved") }}
              </p>
            </div>

            <label
              for="clone-dossier"
              class="font-medium text-slate-500"
              :title="t('editor:clone.folder_title')"
              >{{ t("editor:explorer.folder") }}</label
            >
            <input
              id="clone-dossier"
              v-model="ed.gitCloneForm.dir"
              :placeholder="folder || t('editor:clone.repo_name')"
              :title="t('editor:clone.folder_title')"
              autocomplete="off"
              class="set-input font-mono"
              @keydown.enter="cloneRepo"
            />
          </div>

          <div
            v-if="ed.gitError"
            class="text-xs text-rose-600 bg-rose-500/10 rounded-lg px-3 py-2"
            role="alert"
            data-erreur
          >
            <p v-if="ed.gitCloneCreds.refused && scopes.choices.length" class="font-medium">
              {{ t("editor:clone.access_denied") }}
            </p>
            <p class="font-mono break-all">{{ ed.gitError }}</p>
          </div>

          <button
            :disabled="ed.gitLoading || (source !== 'nouveau' && reading.state !== 'read')"
            class="w-full py-2.5 text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
            :class="
              ed.gitLoading
                ? 'bg-blue-600/70 text-white cursor-wait'
                : source !== 'nouveau' && reading.state !== 'read'
                  ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                  : 'bg-blue-600 hover:bg-blue-500 text-white'
            "
            data-cloner
            @click="submit"
          >
            <i v-if="ed.gitLoading" class="ph ph-spinner-gap animate-spin" aria-hidden="true"></i
            ><i v-else class="ph" :class="fresh ? 'ph-plus' : 'ph-download-simple'" aria-hidden="true"></i>
            {{
              fresh
                ? ed.gitLoading
                  ? t("editor:clone.initializing")
                  : t("editor:clone.initialize")
                : ed.gitLoading
                  ? t("editor:clone.cloning")
                  : t("editor:clone.clone")
            }}
          </button>

          <button
            type="button"
            class="w-full text-xs text-slate-500 hover:text-blue-600 transition-colors flex items-center justify-center gap-1.5"
            data-comptes
            @click="openAccounts"
          >
            <i class="ph ph-key" aria-hidden="true"></i> {{ t("editor:clone.git_accounts") }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>
