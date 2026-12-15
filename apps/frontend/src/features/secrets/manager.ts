// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/secrets/manager.ts — secrets table of one owner (Settings › Secrets for the account, console for the instance): list, ⋯ menu, rotation, verification, edit, creation, delete confirmed in place; domain injected into the table components. */
import type { CorpsCreationSecret, CorpsMajSecret, Secret } from "@elpis/contracts";
import { computed, inject, provide, ref } from "vue";
import type { InjectionKey, UnwrapNestedRefs } from "vue";

import { compareText } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { SecretsApi, VaultScope } from "./api";
import { rightsOf, formFrom, formChanged, emptyForm, formVerdict, visibleInScope } from "./format";
import type { SecretRights, SecretFormState, CreatableKind } from "./format";

type PanelMode = "rotation" | "verifier" | "modifier";
type SecretAction = PanelMode | "gerer";

/** Within this delay, a second click on "Delete" is a double-click, not a confirmation. */
export const CONFIRM_GUARD_MS = 400;

interface ManagerDeps {
  readonly api: SecretsApi;
  readonly scope: VaultScope;
  readonly toast?: (message: string, type?: string) => void;
  /** Opens where a connector secret is managed (tab, panel or page). */
  readonly open?: (target: string) => unknown;
  /** Notice to the other views (`/secret` menu, chips): the list changed. */
  readonly notify?: () => void;
  /** Consent before abandoning an input with Escape; without it, the input is abandoned. */
  readonly confirmAbandon?: () => Promise<boolean>;
  readonly now?: () => number;
}

const byName = (a: Secret, b: Secret): number => compareText(a.name, b.name);

export function createSecretsManager(dep: ManagerDeps) {
  const now = dep.now ?? ((): number => Date.now());
  const secrets = ref<Secret[]>([]);
  const loaded = ref(false);
  const loading = ref(false);
  const listError = ref("");
  const menu = ref<number | null>(null);
  const panel = ref<{ id: number; mode: PanelMode } | null>(null);
  const confirming = ref<number | null>(null);
  const busy = ref(false);
  /** Server refusal, under the concerned row or under the creation form. */
  const error = ref<{ target: number | "nouveau"; message: string } | null>(null);
  const creating = ref<SecretFormState | null>(null);
  const editing = ref<SecretFormState | null>(null);
  const rotationValue = ref("");
  let armedAt = 0;
  let listToken = 0;

  const hasChanges = computed(
    () => rotationValue.value !== "" || formChanged(creating.value) || formChanged(editing.value),
  );

  const rights = (s: Secret): SecretRights => rightsOf(s, dep.scope);

  function keep(s: Secret): void {
    secrets.value = [...secrets.value.filter((x) => x.id !== s.id), s].sort(byName);
  }

  function refuse(target: number | "nouveau", message: string, fallback: string): void {
    error.value = { target, message: message || fallback };
  }

  /** List re-read; only the last read counts, and a refusal empties the list rather than keeping a stale one. */
  async function load(): Promise<void> {
    const j = ++listToken;
    loading.value = true;
    try {
      const r = await dep.api.list(dep.scope);
      if (j !== listToken) return;
      if (r.ok) {
        secrets.value = r.value.filter((s) => visibleInScope(s, dep.scope)).sort(byName);
        listError.value = "";
        loaded.value = true;
      } else {
        secrets.value = [];
        loaded.value = false;
        listError.value = r.message || t("secrets:store.list_unreadable");
      }
    } finally {
      if (j === listToken) loading.value = false;
    }
  }

  /** Sign-out or another account: nothing of the old one left, reads in flight ignored. */
  function clear(): void {
    listToken++;
    resetView();
    secrets.value = [];
    loaded.value = false;
    loading.value = false;
    listError.value = "";
  }

  function toggleMenu(id: number): void {
    menu.value = menu.value === id ? null : id;
    confirming.value = null;
  }

  function closeMenu(): void {
    menu.value = null;
    confirming.value = null;
  }

  function closePanel(): void {
    if (panel.value && error.value?.target === panel.value.id) error.value = null;
    panel.value = null;
    editing.value = null;
    rotationValue.value = "";
  }

  function choose(id: number, action: SecretAction): void {
    const s = secrets.value.find((x) => x.id === id);
    closeMenu();
    if (!s) return;
    const d = rights(s);
    if (action === "gerer") {
      if (d.managedBy) void dep.open?.(d.managedBy.target);
      return;
    }
    const allowed = action === "rotation" ? d.rotate : action === "modifier" ? d.edit : d.verify;
    if (!allowed) return;
    if (error.value?.target !== "nouveau") error.value = null;
    rotationValue.value = "";
    editing.value = action === "modifier" ? formFrom(s) : null;
    panel.value = { id, mode: action };
  }

  async function rotate(id: number): Promise<void> {
    const newValue = rotationValue.value;
    if (!newValue || busy.value) return;
    busy.value = true;
    try {
      const r = await dep.api.rotate(dep.scope, id, newValue);
      if (!r.ok) return refuse(id, r.message, t("secrets:store.rotation_refused"));
      keep(r.value);
      closePanel();
      dep.toast?.(t("secrets:store.rotated", { name: r.value.name, version: r.value.version }), "success");
      dep.notify?.();
    } finally {
      busy.value = false;
    }
  }

  async function verify(id: number): Promise<void> {
    if (busy.value) return;
    busy.value = true;
    try {
      const r = await dep.api.verify(id);
      if (!r.ok) return refuse(id, r.message, t("secrets:store.verification_refused"));
      keep(r.value);
      closePanel();
      dep.toast?.(t("secrets:store.verified", { name: r.value.name, state: r.value.state }), "success");
      dep.notify?.();
    } finally {
      busy.value = false;
    }
  }

  /** Create or update (only the changed fields go); field errors stay shown without a call. */
  async function save(f: SecretFormState | null): Promise<boolean> {
    if (!f || busy.value) return false;
    const v = formVerdict(f);
    if (!v.body) return false;
    const target = f.id ?? "nouveau";
    if (f.id !== null && Object.keys(v.body).length === 0) {
      closePanel();
      return true;
    }
    busy.value = true;
    try {
      const r =
        f.id === null
          ? await dep.api.create(v.body as CorpsCreationSecret)
          : await dep.api.update(f.id, v.body as CorpsMajSecret);
      if (!r.ok) {
        refuse(target, r.message, t("secrets:store.save_refused"));
        return false;
      }
      keep(r.value);
      if (f.id === null) {
        creating.value = null;
        if (error.value?.target === "nouveau") error.value = null;
      } else closePanel();
      dep.toast?.(t("secrets:store.saved", { name: r.value.name }), "success");
      dep.notify?.();
      return true;
    } finally {
      busy.value = false;
    }
  }

  /** The same button arms then confirms; a second click too fast (double-click) does not count. */
  async function clickDelete(id: number): Promise<void> {
    if (confirming.value !== id) {
      confirming.value = id;
      armedAt = now();
      return;
    }
    if (busy.value || now() - armedAt < CONFIRM_GUARD_MS) return;
    busy.value = true;
    try {
      const r = await dep.api.remove(dep.scope, id);
      const secretName = secrets.value.find((x) => x.id === id)?.name ?? "";
      closeMenu();
      if (!r.ok) return refuse(id, r.message, t("secrets:store.delete_refused"));
      secrets.value = secrets.value.filter((x) => x.id !== id);
      if (panel.value?.id === id) closePanel();
      if (error.value?.target === id) error.value = null;
      dep.toast?.(t("secrets:store.deleted", { name: secretName }), "success");
      dep.notify?.();
    } finally {
      busy.value = false;
    }
  }

  function cancelDelete(): void {
    confirming.value = null;
  }

  function startCreation(kind: CreatableKind = "web-login"): void {
    creating.value = emptyForm(kind);
    if (error.value?.target === "nouveau") error.value = null;
  }

  function cancelCreation(): void {
    creating.value = null;
    if (error.value?.target === "nouveau") error.value = null;
  }

  /** Input done: nothing is discarded without consent, and only if the same input is still open. */
  function discard(dirty: boolean, stillOpen: () => boolean, closeIt: () => void): void {
    if (!dirty || !dep.confirmAbandon) return closeIt();
    void dep.confirmAbandon().then((ok) => {
      if (ok && stillOpen()) closeIt();
    });
  }

  /** Escape: menu, confirmation, panel, then creation form; false if nothing was open. */
  function closeLayer(): boolean {
    const p = panel.value;
    const c = creating.value;
    if (menu.value !== null) closeMenu();
    else if (confirming.value !== null) confirming.value = null;
    else if (p)
      discard(rotationValue.value !== "" || formChanged(editing.value), () => panel.value === p, closePanel);
    else if (c) discard(formChanged(c), () => creating.value === c, cancelCreation);
    else return false;
    return true;
  }

  /** View left (tab, page, window): nothing stays open or typed. */
  function resetView(): void {
    closeMenu();
    closePanel();
    creating.value = null;
    error.value = null;
  }

  return {
    scope: dep.scope,
    secrets,
    loaded,
    loading,
    listError,
    menu,
    panel,
    confirming,
    busy,
    error,
    creating,
    editing,
    rotationValue,
    hasChanges,
    rights,
    load,
    toggleMenu,
    closeMenu,
    choose,
    closePanel,
    rotate,
    verify,
    save,
    clickDelete,
    cancelDelete,
    startCreation,
    cancelCreation,
    closeLayer,
    resetView,
    clear,
  };
}

type SecretsManager = ReturnType<typeof createSecretsManager>;
/** Domain as seen by the templates: refs unwrapped (`reactive`). */
type SecretsDomain = UnwrapNestedRefs<SecretsManager>;

const SECRETS_KEY: InjectionKey<SecretsDomain> = Symbol("elpis:secrets");

export function provideSecrets(g: SecretsDomain): void {
  provide(SECRETS_KEY, g);
}

/** Reads the domain provided by the tab or page; its absence is a mount error. */
export function useSecrets(): SecretsDomain {
  const g = inject(SECRETS_KEY, null);
  if (g === null) throw new Error("secrets domain not provided");
  return g;
}
