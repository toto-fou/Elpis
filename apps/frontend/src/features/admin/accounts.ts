// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/accounts.ts — console › Users & access: account table (sort, filter, pages), inline account editor, groups, access to the inference servers, password reset. */
import { trackLoading } from "./load-tracking";
import {
  CLE_TOUS_MOTEURS,
  resolveAccess,
  schemaReponseAccesCompte,
  schemaReponseComptesConsole,
  schemaReponseGroupesConsole,
} from "@elpis/contracts";
import type { CompteConsole, PolitiqueAcces, schemaMoteurChoisissable } from "@elpis/contracts";
import type { Ref } from "vue";

import { compareText, formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { asObjectArray, asObject } from "../../utils/json-read";
import { profileName } from "../../utils/network-profile";
import { confirmByWord } from "./confirmation";
import { adminFailureMessage, objectSchema, reportFailure, reportReadFailure } from "./failure";
import { localDateTime } from "./timestamps";
import type { BaseAdmin, DisplayedGroup } from "./state";
import { readPath } from "./state";
import { z } from "zod";

type ChoosableEngine = z.infer<typeof schemaMoteurChoisissable> & { base_url?: string };
type AccessAccount = z.infer<typeof schemaReponseAccesCompte>;

/** Mutation whose outcome is unknown (network, server outage, unreadable response): the administrator checks the list. */
const unconfirmed = (): { ambigu: string } => ({ ambigu: t("admin:accounts.unconfirmed") });
/** Suspension: only the propagation hint counts, its absence does not undo the action. */
const schemaSuspension = z.looseObject({ propagated: z.boolean().optional() });
const PAGE_SIZE = 25;

type EnginesMode = "inherit" | "all" | "list";
type ManagementMode = "inherit" | "allow" | "deny";

interface AccessForm {
  engineMode: EnginesMode;
  engineKeys: string[];
  manage: ManagementMode;
  _origKeys: string | null;
  _origManage: boolean | null;
}

interface EditAccount extends AccessForm {
  id: number;
  user: CompteConsole;
  saving: boolean;
  role: string;
  groups: number[];
  quota: number | string;
  network: string;
  desktop: string[];
  _orig: string;
  access?: AccessAccount;
}

/** Group editor expanded under its row; `id` at `null` = new group. */
interface EditGroup extends AccessForm {
  id: number | null;
  name: string;
  description: string;
  membres: number[];
  saving: boolean;
  _orig: string;
}

/** What the input would give: each server, open or not, and what opens it (groups, Account, Default, Admin). */
export interface AccessResult {
  servers: { key: string; label: string; ok: boolean; via: string; own: boolean }[];
  models: { ok: boolean; via: string; own: boolean };
}

interface UsersSort {
  field: string;
  dir: 1 | -1;
}

const ACCESS_SOURCES: Readonly<Record<string, TextKey>> = {
  admin: "admin:accounts.access.source.admin",
  user: "admin:accounts.access.source.user",
  groups: "admin:accounts.access.source.groups",
  default: "admin:accounts.access.source.default",
};
const accessSource = (source: string): string => (ACCESS_SOURCES[source] ? t(ACCESS_SOURCES[source]) : "");
/** Short origin of an access, under the value; `groups`: the groups that open it. */
const ORIGINS: Readonly<Record<string, TextKey>> = {
  admin: "admin:accounts.access.origin.admin",
  user: "admin:accounts.access.origin.user",
  default: "admin:accounts.access.origin.default",
  unreadable: "admin:accounts.access.origin.unreadable",
};
const origin = (source: string, groups: readonly string[]): string =>
  source === "groups"
    ? groups.length
      ? t("admin:accounts.access.origin.via", { groups: groups.join(", ") })
      : t("admin:accounts.access.origin.groups")
    : ORIGINS[source]
      ? t(ORIGINS[source])
      : "";

function accessForm(
  keys: readonly string[] | null | undefined,
  management: boolean | null | undefined,
): AccessForm {
  const k = Array.isArray(keys) ? keys : null;
  return {
    engineMode: k === null ? "inherit" : k.includes("*") ? "all" : "list",
    engineKeys: k ? k.filter((x) => x !== "*") : [],
    manage: management === true ? "allow" : management === false ? "deny" : "inherit",
    _origKeys: k ? JSON.stringify(k) : null,
    _origManage: management === true || management === false ? management : null,
  };
}

function loadedAccess(m: AccessForm): {
  body: { engine_keys: string[] | null; can_manage_models: boolean | null };
  changed: boolean;
} {
  const keys =
    m.engineMode === "inherit"
      ? null
      : m.engineMode === "all"
        ? ["*"]
        : m.engineKeys.filter((x) => x !== "*");
  const manage = m.manage === "allow" ? true : m.manage === "deny" ? false : null;
  const changed = (keys === null ? null : JSON.stringify(keys)) !== m._origKeys || manage !== m._origManage;
  return { body: { engine_keys: keys, can_manage_models: manage }, changed };
}

const deletionNote = (): string => t("admin:accounts.deletion_note");

const roleOf = (u: CompteConsole): string =>
  u.is_admin === 1 ? "admin" : u.is_admin === 2 ? "moderator" : "user";

export function createAccounts(b: BaseAdmin) {
  const { vue, ctx, e, links, refs, http } = b;
  const { computed, ref, watch } = vue;
  const { showToast, openConfirm } = ctx;
  const { usersList, usersNetProfiles, usersDesktopTargets, groupsList } = e;

  // ── Account table ────────────────────────────────────────────────────
  const usersSearch = ref("");
  const usersSort: Ref<UsersSort> = ref({ field: "id", dir: 1 });
  const usersPage = ref(1);
  const usersFilters: Ref<string[]> = ref([]);
  const ACCOUNT_FILTERS: Readonly<Record<string, (u: CompteConsole) => boolean>> = {
    admin: (u) => u.is_admin === 1,
    "sans-groupe": (u) => !u.group_names,
  };
  /** Sort value of a column: text or number, compared field by field. */
  function sortValue(u: CompteConsole, field: string): string | number {
    switch (field) {
      case "role":
        return u.is_admin === 1 ? 0 : u.is_admin === 2 ? 1 : 2;
      case "servers":
        return u.is_admin === 1 || u.llm_effective_engine_keys == null
          ? Number.MAX_SAFE_INTEGER
          : u.llm_effective_engine_keys.length;
      case "models":
        return !u || u.llm_effective_can_manage_models !== false ? 1 : 0;
      case "sandbox":
        return u.sandbox_quota_mb > 0 ? (u.sandbox_used_mb || 0) / u.sandbox_quota_mb : 0;
      case "machines":
        return allowedMachines(u).length;
      default: {
        const v = (u as Record<string, unknown>)[field];
        return typeof v === "string" ? v : Number(v) || 0;
      }
    }
  }
  const filteredSortedUsers = computed(() => {
    const q = usersSearch.value.trim().toLowerCase();
    let items = usersList.value;
    if (q)
      items = items.filter(
        (u) =>
          (u.username || "").toLowerCase().includes(q) || (u.group_names || "").toLowerCase().includes(q),
      );
    for (const f of usersFilters.value) {
      const test = ACCOUNT_FILTERS[f];
      if (test) items = items.filter(test);
    }
    const { field, dir } = usersSort.value;
    return [...items].sort((a, c) => {
      const va = sortValue(a, field);
      const vb = sortValue(c, field);
      if (typeof va === "string" || typeof vb === "string") {
        return compareText(String(va), String(vb), { numeric: true }) * dir;
      }
      return (va - vb) * dir;
    });
  });
  const usersPageCount = computed(() => Math.max(1, Math.ceil(filteredSortedUsers.value.length / PAGE_SIZE)));
  const pagedUsers = computed(() => {
    const page = Math.min(usersPage.value, usersPageCount.value);
    return filteredSortedUsers.value.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  });
  function toggleUsersSort(field: string): void {
    const s = usersSort.value;
    usersSort.value = s.field === field ? { field, dir: s.dir === 1 ? -1 : 1 } : { field, dir: 1 };
  }
  function toggleUsersFilter(f: string): void {
    usersFilters.value = usersFilters.value.includes(f)
      ? usersFilters.value.filter((x) => x !== f)
      : [...usersFilters.value, f];
  }
  watch([usersSearch, usersFilters], () => {
    usersPage.value = 1;
  });

  // ── Selection and bulk actions ────────────────────────────────────────
  const selectedAccounts: Ref<number[]> = ref([]);
  const chosenAccounts = computed(() => usersList.value.filter((u) => selectedAccounts.value.includes(u.id)));
  const wholePageChosen = computed(
    () => pagedUsers.value.length > 0 && pagedUsers.value.every((u) => selectedAccounts.value.includes(u.id)),
  );
  function toggleChosenAccount(id: number): void {
    selectedAccounts.value = selectedAccounts.value.includes(id)
      ? selectedAccounts.value.filter((x) => x !== id)
      : [...selectedAccounts.value, id];
  }
  function toggleAllChosen(): void {
    const ids = pagedUsers.value.map((u) => u.id);
    selectedAccounts.value = wholePageChosen.value
      ? selectedAccounts.value.filter((x) => !ids.includes(x))
      : [...new Set([...selectedAccounts.value, ...ids])];
  }
  const clearAccountSelection = (): void => {
    selectedAccounts.value = [];
  };
  watch(usersList, (list) => {
    selectedAccounts.value = selectedAccounts.value.filter((id) => list.some((u) => u.id === id));
  });
  const othersThanMe = (): CompteConsole[] =>
    chosenAccounts.value.filter((u) => u.id !== refs.user.value?.id);

  /** Adds the chosen accounts to the group, without removing their other groups. */
  async function addSelectionToGroup(groupId: number): Promise<void> {
    const targets = chosenAccounts.value.filter((u) => !u.group_ids.includes(groupId));
    let failures = 0;
    for (const u of targets) {
      const r = await http.request(
        `/api/admin/users/${u.id}/groups`,
        { method: "PUT" },
        { json: { group_ids: [...u.group_ids, groupId] } },
      );
      if (r.type !== "ok") failures += 1;
    }
    await loadUsers();
    await loadGroups();
    const ok = targets.length - failures;
    showToast(
      failures
        ? t("admin:accounts.toast.added_failed", { ok, failed: failures })
        : t("admin:accounts.toast.added", { count: ok, n: formatNumber(ok) }),
      failures ? "warning" : "success",
    );
  }
  /** Deletes the chosen accounts (yours excepted) after the word is typed; the sandbox follows the choice of the second question. */
  async function deleteSelection(): Promise<void> {
    const targets = othersThanMe();
    if (!targets.length) return;
    const names = targets.map((u) => u.username).join(", ");
    const confirmed = await confirmByWord(
      ctx,
      t("admin:accounts.delete_many.title", { count: targets.length, n: formatNumber(targets.length) }),
      t("admin:accounts.delete_many.text", { names }) +
        (targets.some((u) => u.identity) ? " " + deletionNote() : ""),
      t("admin:accounts.delete_word"),
      t("common:actions.delete"),
    );
    if (!confirmed) return;
    const withSandbox = await openConfirm(
      t("admin:accounts.delete_many.sandboxes_title"),
      t("admin:accounts.delete_many.sandboxes_text"),
      true,
      t("admin:accounts.delete_many.sandboxes_confirm"),
      t("admin:accounts.keep"),
    );
    let failures = 0;
    for (const u of targets) {
      const r = await http.request(`/api/admin/users/${u.id}` + (withSandbox ? "?delete_sandbox=true" : ""), {
        method: "DELETE",
      });
      if (r.type !== "ok") failures += 1;
    }
    clearAccountSelection();
    await loadUsers();
    void links.loadAdminStats();
    const ok = targets.length - failures;
    showToast(
      failures
        ? t("admin:accounts.toast.deleted_failed", { ok, failed: failures })
        : t("admin:accounts.toast.deleted", { count: ok, n: formatNumber(ok) }),
      failures ? "warning" : "success",
    );
  }

  // ── Access to the inference servers ───────────────────────────────────────
  const admLlmAccessOptions: Ref<ChoosableEngine[]> = ref([]);
  let optionsLoaded = false;

  async function loadAdmLlmAccessOptions(force?: boolean): Promise<void> {
    if (optionsLoaded && !force) return;
    const r = await http.request("/api/admin/llm/engine-options", {}, { schema: objectSchema });
    if (r.type === "ok") {
      admLlmAccessOptions.value = asObjectArray(r.value["engines"]) as ChoosableEngine[];
      optionsLoaded = true;
    } else reportReadFailure(ctx, r, t("admin:accounts.servers_list_unavailable"));
  }
  const engineLabel = (key: string): string =>
    admLlmAccessOptions.value.find((o) => o.key === key)?.label ?? key;

  function admLlmAccessServersLabel(u: CompteConsole | null | undefined): string {
    const eff = u?.llm_effective_engine_keys;
    if (!u || u.is_admin === 1 || eff == null) return t("admin:accounts.access.all");
    if (!eff.length) return t("admin:accounts.access.none");
    const total = admLlmAccessOptions.value.length;
    return total ? `${eff.length} / ${total}` : String(eff.length);
  }
  function admLlmAccessServersTitle(u: CompteConsole | null | undefined): string {
    if (!u) return "";
    const src = accessSource(u.llm_engine_source);
    const eff = u.llm_effective_engine_keys;
    if (u.is_admin === 1 || eff == null) return src;
    return (
      src +
      (eff.length ? " — " + eff.map(engineLabel).join(", ") : " — " + t("admin:accounts.access.no_server"))
    );
  }
  const admLlmAccessManageLabel = (u: CompteConsole | null | undefined): string =>
    !u || u.llm_effective_can_manage_models !== false
      ? t("admin:accounts.access.yes")
      : t("admin:accounts.access.no");
  const admLlmAccessManageTitle = (u: CompteConsole | null | undefined): string =>
    u ? t("admin:accounts.access.manage_title", { source: accessSource(u.llm_manage_source) }) : "";

  const groupsOf = (ids: readonly number[]): DisplayedGroup[] =>
    ids.map((id) => groupsList.value.find((g) => g.id === id)).filter((g): g is DisplayedGroup => !!g);
  const policyOf = (g: DisplayedGroup): PolitiqueAcces => ({
    engine_keys: g.llm_engine_keys,
    can_manage_models: g.llm_can_manage_models,
  });
  const opens = (g: DisplayedGroup, key: string): boolean =>
    !!g.llm_engine_keys && (g.llm_engine_keys.includes(CLE_TOUS_MOTEURS) || g.llm_engine_keys.includes(key));

  /** Rule of a group in a few words: "2 servers · models no", "No rule". */
  function groupRule(g: DisplayedGroup): string {
    const k = g.llm_engine_keys;
    const n = k ? k.filter((x) => x !== CLE_TOUS_MOTEURS).length : 0;
    const srv = !k
      ? ""
      : k.includes(CLE_TOUS_MOTEURS)
        ? t("admin:accounts.group_rule.all_servers")
        : n
          ? t("admin:accounts.group_rule.servers", { count: n, n: formatNumber(n) })
          : t("admin:accounts.group_rule.no_server");
    const mod =
      g.llm_can_manage_models === null
        ? ""
        : g.llm_can_manage_models
          ? t("admin:accounts.group_rule.models_yes")
          : t("admin:accounts.group_rule.models_no");
    return [srv, mod].filter(Boolean).join(" · ") || t("admin:accounts.group_rule.none");
  }

  /** Result of the common `resolveAccess` rule for an input (own rule, groups, role). */
  function accessResult(own: PolitiqueAcces, groupIds: readonly number[], admin: boolean): AccessResult {
    const gs = groupsOf(groupIds);
    const r = resolveAccess(own, gs.map(policyOf), { isAdmin: admin });
    const servers = admLlmAccessOptions.value.map((o) => {
      const ok = r.engine_keys === null || r.engine_keys.has(o.key);
      const via = gs.filter((g) => opens(g, o.key)).map((g) => g.name);
      return {
        key: o.key,
        label: o.label,
        ok,
        via: ok ? origin(r.engine_source, via) : "",
        own: r.engine_source === "user",
      };
    });
    const viaModels = gs.filter((g) => g.llm_can_manage_models === r.can_manage_models).map((g) => g.name);
    return {
      servers,
      models: {
        ok: r.can_manage_models,
        via: origin(r.manage_source, viaModels),
        own: r.manage_source === "user",
      },
    };
  }

  /** Origin of the servers of a saved account: the groups with a server rule, or Account, Default, Admin. */
  function admLlmAccessServersVia(u: CompteConsole): string {
    const gs = groupsOf(u.group_ids).filter((g) => g.llm_engine_keys !== null);
    return origin(
      u.llm_engine_source,
      gs.map((g) => g.name),
    );
  }
  /** Origin of the right to manage models: the groups that give the retained value, or Account, Default, Admin. */
  function admLlmAccessManageVia(u: CompteConsole): string {
    const gs = groupsOf(u.group_ids).filter(
      (g) => g.llm_can_manage_models === u.llm_effective_can_manage_models,
    );
    return origin(
      u.llm_manage_source,
      gs.map((g) => g.name),
    );
  }

  async function saveAccess(url: string, m: AccessForm): Promise<boolean> {
    const { body, changed } = loadedAccess(m);
    if (!changed) return true;
    const r = await http.request(url, { method: "PUT" }, { json: body });
    if (r.type === "ok") return true;
    reportFailure(ctx, r, t("admin:accounts.access_not_saved"), { detail: true, ...unconfirmed() });
    return false;
  }

  // ── Loading the accounts ───────────────────────────────────────────────
  async function loadUsers(notify?: unknown): Promise<void> {
    if (!refs.user.value?.is_admin) return;
    const ok = await trackLoading(
      "loadUsers",
      async () => {
        const r = await http.request(
          "/api/admin/users-with-groups",
          {},
          { schema: schemaReponseComptesConsole },
        );
        if (r.type !== "ok") return false;
        const d = r.value;
        usersList.value = d.users;
        usersNetProfiles.value = d.network_profiles as typeof usersNetProfiles.value;
        usersDesktopTargets.value = d.desktop_targets;
        void loadAdmLlmAccessOptions(notify === true);
        return true;
      },
      () => loadUsers(),
    );
    if (notify === true) {
      if (ok) showToast(t("admin:accounts.toast.list_reloaded"), "success");
      else showToast(t("admin:accounts.toast.reload_failed"), "error");
    }
  }

  async function deleteUser(u: CompteConsole): Promise<void> {
    const confirmed = await confirmByWord(
      ctx,
      t("admin:accounts.delete_one.title", { name: u.username }),
      t("admin:accounts.delete_one.text") + (u.identity ? " " + deletionNote() : ""),
      t("admin:accounts.delete_word"),
      t("common:actions.delete"),
    );
    if (!confirmed) return;
    const withSandbox = await openConfirm(
      t("admin:accounts.delete_one.sandbox_title"),
      t("admin:accounts.delete_one.sandbox_text", { name: u.username }),
      true,
      t("admin:accounts.delete_one.sandbox_confirm"),
      t("admin:accounts.keep"),
    );
    const r = await http.request(
      `/api/admin/users/${u.id}` + (withSandbox ? "?delete_sandbox=true" : ""),
      { method: "DELETE" },
      { schema: objectSchema },
    );
    if (r.type !== "ok") {
      reportFailure(ctx, r, t("admin:accounts.delete_failed"), {
        detail: true,
        ambigu: t("admin:accounts.delete_user_unconfirmed"),
      });
      return;
    }
    const data = r.value;
    if (data["sandbox_deleted"]) {
      showToast(t("admin:accounts.toast.user_and_sandbox_deleted"));
    } else if (data["sandbox_error"]) {
      const sandboxError = String(data["sandbox_error"]);
      showToast(t("admin:accounts.toast.user_deleted_sandbox_kept", { error: sandboxError }), "warning");
    } else {
      showToast(
        withSandbox
          ? t("admin:accounts.toast.user_deleted_no_sandbox")
          : t("admin:accounts.toast.user_deleted"),
      );
    }
    void loadUsers();
    void links.loadAdminStats();
  }

  async function setUserSandboxQuota(u: CompteConsole, newMb: unknown): Promise<void> {
    const mo = parseInt(String(newMb), 10);
    if (isNaN(mo) || mo < 0) {
      showToast(t("admin:accounts.toast.quota_invalid"), "error");
      return;
    }
    const r = await http.request(
      `/api/admin/users/${u.id}/sandbox-quota`,
      { method: "POST" },
      { json: { quota_mb: mo } },
    );
    if (r.type === "ok") {
      showToast(t("admin:accounts.toast.quota", { name: u.username, mb: mo }));
      u.sandbox_quota_mb = mo;
    } else
      reportFailure(ctx, r, t("admin:accounts.quota_not_saved"), {
        detail: true,
        ...unconfirmed(),
      });
  }

  /** Imposes a network profile (empty value: choice given back to the account). The event is received to rewrite the `<select>` on refusal. */
  async function setUserNetworkProfile(u: CompteConsole, ev?: Event): Promise<void> {
    const el = ev?.target instanceof HTMLSelectElement ? ev.target : null;
    const pid = String(el?.value || "");
    const before = u.forced_network_profile_id || "";
    if (pid === before) return;
    const restore = (): void => {
      u.forced_network_profile_id = before;
      if (el) el.value = before;
    };
    if (pid) {
      const prof = usersNetProfiles.value.find((p) => p.id === pid);
      const ok = await openConfirm(
        t("admin:accounts.network.force_title", {
          profile: prof ? profileName(prof) : pid,
          name: u.username,
        }),
        t("admin:accounts.network.force_text"),
        false,
        t("admin:accounts.network.force"),
      );
      if (!ok) {
        restore();
        return;
      }
    }
    const r = await http.request(
      `/api/admin/users/${u.id}/network-profile`,
      { method: "POST" },
      { json: { profile_id: pid || null }, schema: objectSchema },
    );
    if (r.type !== "ok") {
      restore();
      reportFailure(ctx, r, t("admin:accounts.network_profile_failed"), {
        detail: true,
        ...unconfirmed(),
      });
      return;
    }
    const d = r.value;
    u.forced_network_profile_id =
      typeof d["forced_network_profile_id"] === "string" ? d["forced_network_profile_id"] : "";
    u.network_profile_id =
      typeof d["network_profile_id"] === "string" && d["network_profile_id"]
        ? d["network_profile_id"]
        : u.network_profile_id;
    showToast(
      pid
        ? t("admin:accounts.toast.profile_forced", { name: u.username })
        : t("admin:accounts.toast.profile_released", { name: u.username }),
      "success",
    );
  }

  // ── Password reset ─────────────────────────────────────────
  const resetTarget: Ref<CompteConsole | null> = ref(null);
  const newPasswordInput = ref("");
  const resetTargets: Ref<CompteConsole[]> = ref([]);
  function openResetModal(u: CompteConsole): void {
    if (u.has_local_password === false) return;
    resetTargets.value = [];
    resetTarget.value = u;
    newPasswordInput.value = "";
  }
  /** One account at a time: a common temporary password would open each account to the other holders. */
  function resetSelection(): void {
    const targets = othersThanMe();
    if (targets.length !== 1 || targets[0]?.has_local_password === false) return;
    resetTargets.value = [];
    resetTarget.value = targets[0] ?? null;
    newPasswordInput.value = "";
  }
  function closeReset(): void {
    resetTarget.value = null;
    resetTargets.value = [];
  }
  const resetLabel = computed(() =>
    resetTargets.value.length
      ? t("admin:accounts.reset_accounts", { count: resetTargets.value.length })
      : (resetTarget.value?.username ?? ""),
  );
  async function confirmReset(): Promise<void> {
    const targets = resetTargets.value.length
      ? resetTargets.value
      : resetTarget.value
        ? [resetTarget.value]
        : [];
    if (!targets.length || !newPasswordInput.value) return;
    let failures = 0;
    let detail: string | null = null;
    for (const target of targets) {
      const r = await http.request(
        "/api/admin/reset-password",
        { method: "POST" },
        { json: { target_id: target.id, new_password: newPasswordInput.value } },
      );
      if (r.type !== "ok") {
        failures += 1;
        detail =
          adminFailureMessage(r, t("admin:accounts.reset_failed"), {
            detail: true,
          }) ?? detail;
      }
    }
    if (!failures) {
      showToast(
        targets.length > 1
          ? t("admin:accounts.toast.passwords_changed", { count: targets.length })
          : t("admin:accounts.toast.ok"),
      );
      closeReset();
      newPasswordInput.value = "";
    } else if (detail !== null) {
      showToast(
        targets.length > 1 ? t("admin:accounts.toast.reset_failed", { failed: failures, detail }) : detail,
        "error",
      );
    }
  }

  // ── Groupes ──────────────────────────────────────────────────────────────
  const groupEdit: Ref<EditGroup | null> = ref(null);
  const groupEditFilter = ref("");

  async function loadGroups(): Promise<void> {
    await trackLoading(
      "loadGroups",
      async () => {
        const r = await http.request("/api/admin/groups", {}, { schema: schemaReponseGroupesConsole });
        if (r.type !== "ok") return false;
        groupsList.value = r.value.groups;
        return true;
      },
      () => loadGroups(),
    );
  }
  const groupSnapshot = (ed: EditGroup): string =>
    JSON.stringify({
      name: ed.name.trim(),
      description: ed.description.trim(),
      llm: loadedAccess(ed).body,
      membres: [...ed.membres].sort((a, b) => a - b),
    });
  const groupEditOpen = (g: DisplayedGroup | null): boolean =>
    !!groupEdit.value && groupEdit.value.id === (g ? g.id : null);
  const closeGroupEdit = (): void => {
    groupEdit.value = null;
  };
  /** Expands the editor of a group, or of a new group (`null`); a second click collapses it. */
  function toggleGroupEdit(g: DisplayedGroup | null): void {
    if (groupEditOpen(g)) {
      closeGroupEdit();
      return;
    }
    const ed: EditGroup = {
      id: g ? g.id : null,
      name: g ? g.name : "",
      description: g ? g.description || "" : "",
      ...accessForm(g ? g.llm_engine_keys : null, g ? g.llm_can_manage_models : null),
      membres: g ? usersList.value.filter((u) => u.group_ids.includes(g.id)).map((u) => u.id) : [],
      saving: false,
      _orig: "",
    };
    ed._orig = groupSnapshot(ed);
    groupEdit.value = ed;
    groupEditFilter.value = "";
    void loadAdmLlmAccessOptions(true);
    void ctx.nextTick().then(() => {
      document.querySelector<HTMLInputElement>(`#group-edit-${g ? g.id : "nouveau"} input`)?.focus();
    });
  }
  const groupEditDirty = computed(
    () => !!groupEdit.value && groupSnapshot(groupEdit.value) !== groupEdit.value._orig,
  );
  /** Accounts of the group editor, filtered by name. */
  const groupEditAccounts = computed(() => {
    const q = groupEditFilter.value.trim().toLowerCase();
    return q ? usersList.value.filter((u) => u.username.toLowerCase().includes(q)) : usersList.value;
  });
  /** Ticked members that have their own rule: it takes precedence over the group's. */
  const groupEditOwnRules = computed(() => {
    const ed = groupEdit.value;
    if (!ed) return [];
    return usersList.value
      .filter(
        (u) => ed.membres.includes(u.id) && (u.llm_engine_keys !== null || u.llm_can_manage_models !== null),
      )
      .map((u) => {
        const what = [
          u.llm_engine_keys !== null ? t("admin:accounts.own_rules.servers") : "",
          u.llm_can_manage_models !== null ? t("admin:accounts.own_rules.models") : "",
        ];
        return `${u.username} (${what.filter(Boolean).join(", ")})`;
      });
  });
  /** A single Save: name and description, access, then one PUT per account whose membership changes. */
  async function saveGroupEdit(): Promise<void> {
    const ed = groupEdit.value;
    if (!ed || ed.saving || !ed.name.trim() || !groupEditDirty.value) return;
    const o = asObject(JSON.parse(ed._orig));
    ed.saving = true;
    let gid = ed.id;
    if (gid === null || ed.name.trim() !== o["name"] || ed.description.trim() !== o["description"]) {
      const r = await http.request(
        gid === null ? "/api/admin/groups" : `/api/admin/groups/${gid}`,
        { method: gid === null ? "POST" : "PUT" },
        { json: { name: ed.name.trim(), description: ed.description.trim() }, schema: objectSchema },
      );
      if (r.type !== "ok") {
        reportFailure(ctx, r, t("admin:accounts.group_not_saved"), { detail: true, ...unconfirmed() });
        ed.saving = false;
        return;
      }
      if (gid === null) gid = typeof r.value["id"] === "number" ? r.value["id"] : null;
    }
    if (gid === null) {
      ed.saving = false;
      showToast(t("admin:accounts.group_unconfirmed"), "warning");
      await loadGroups();
      return;
    }
    const isNew = ed.id === null;
    ed.id = gid;
    let ok = await saveAccess(`/api/admin/groups/${gid}/llm-access`, ed);
    const before = new Set(Array.isArray(o["membres"]) ? (o["membres"] as number[]) : []);
    for (const u of usersList.value) {
      if (!ok) break;
      const inside = ed.membres.includes(u.id);
      if (inside === before.has(u.id)) continue;
      const ids = inside ? [...u.group_ids, gid] : u.group_ids.filter((x) => x !== gid);
      ok = !!(await editCall(`/api/admin/users/${u.id}/groups`, "PUT", { group_ids: ids }, u.username));
    }
    ed.saving = false;
    await loadGroups();
    await loadUsers();
    if (ok) {
      closeGroupEdit();
      showToast(isNew ? t("admin:accounts.toast.group_created") : t("admin:accounts.toast.group_modified"));
    }
  }
  async function confirmDeleteGroup(g: DisplayedGroup): Promise<void> {
    const ok = await openConfirm(
      t("admin:accounts.group_delete.title", { name: g.name }),
      t("admin:accounts.group_delete.text", { count: g.member_count, n: formatNumber(g.member_count) }),
      true,
    );
    if (!ok) return;
    const r = await http.request(`/api/admin/groups/${g.id}`, { method: "DELETE" });
    if (r.type === "ok") {
      if (groupEditOpen(g)) closeGroupEdit();
      await loadGroups();
      await loadUsers();
      showToast(t("admin:accounts.toast.group_deleted"));
    } else
      reportFailure(ctx, r, t("admin:accounts.delete_failed"), {
        ambigu: t("admin:accounts.delete_group_unconfirmed"),
      });
  }

  // ── Inline account editor ───────────────────────────────────────
  const userEdit: Ref<EditAccount | null> = ref(null);
  const rolesByLevel = (): { value: string; label: string }[] => [
    { value: "admin", label: t("admin:common.role.admin") },
    { value: "moderator", label: t("admin:common.role.moderator") },
    { value: "user", label: t("admin:common.role.user") },
  ];
  const admRoleLabel = (u: CompteConsole): string =>
    rolesByLevel().find((r) => r.value === roleOf(u))?.label ?? t("admin:common.role.user");
  const demotableRoles = (u: CompteConsole): { value: string; label: string }[] =>
    rolesByLevel().slice(rolesByLevel().findIndex((r) => r.value === roleOf(u)));
  function admNetProfileName(id: string): string {
    const p = usersNetProfiles.value.find((x) => x.id === id);
    return p ? profileName(p) : id || "—";
  }
  function allowedMachines(u: CompteConsole): string[] {
    const ts = usersDesktopTargets.value;
    if (u.is_admin === 1) return ts.map((t) => t.name);
    return ts
      .filter((t) => t.access !== "list" || (t.allowed_users || []).includes(u.username))
      .map((t) => t.name);
  }
  function admDesktopLabel(u: CompteConsole): string {
    const total = usersDesktopTargets.value.length;
    if (!total) return "—";
    const n = allowedMachines(u).length;
    return n === total
      ? t("admin:accounts.machines.all")
      : n
        ? `${n} / ${total}`
        : t("admin:accounts.machines.none");
  }
  function admDesktopTitle(u: CompteConsole): string {
    if (u.is_admin === 1) return t("admin:accounts.machines.admin_all");
    const names = allowedMachines(u);
    return names.length ? names.join(", ") : t("admin:accounts.machines.no_machine");
  }
  function editSnapshot(ed: EditAccount): string {
    return JSON.stringify({
      role: ed.role,
      groups: [...ed.groups].sort(),
      llm: loadedAccess(ed).body,
      quota: ed.quota,
      network: ed.network,
      desktop: [...ed.desktop].sort(),
    });
  }
  /** Token access of the account (personal tokens, OAuth applications): everything is cut in one gesture. */
  async function loadUserAccess(id: number): Promise<void> {
    const r = await http.request(`/api/admin/users/${id}/access`, {}, { schema: schemaReponseAccesCompte });
    if (r.type === "ok") {
      if (userEdit.value && userEdit.value.id === id) userEdit.value = { ...userEdit.value, access: r.value };
    } else reportReadFailure(ctx, r, t("admin:accounts.token_access_unavailable"));
  }
  async function revokeUserAccess(u: CompteConsole): Promise<void> {
    const ok = await openConfirm(
      t("admin:accounts.revoke_access.title"),
      t("admin:accounts.revoke_access.text", { name: u.username }),
      true,
      t("admin:accounts.revoke_access.confirm"),
    );
    if (!ok) return;
    const r = await http.request(`/api/admin/users/${u.id}/access/revoke`, { method: "POST" });
    if (r.type === "ok") {
      showToast(t("admin:accounts.toast.token_access_revoked"));
      void loadUserAccess(u.id);
    } else reportFailure(ctx, r, t("admin:accounts.revoke_access.failed"));
  }
  /** Deactivation date as a tooltip, with the author when it is an administrator. */
  function deactivationTitle(u: CompteConsole): string {
    const when = localDateTime(u.suspended_at);
    return u.suspended_by === "admin" ? t("admin:accounts.suspended_by_admin", { when }) : when;
  }
  /** Deactivates or reactivates an account after confirmation; a server refusal (400, 409) is shown with its message. */
  async function changeDeactivation(u: CompteConsole, deactivate: boolean): Promise<void> {
    const ok = deactivate
      ? await openConfirm(
          t("admin:accounts.suspend.title", { name: u.username }),
          t("admin:accounts.suspend.text"),
          true,
          t("admin:accounts.suspend.confirm"),
        )
      : await openConfirm(
          t("admin:accounts.unsuspend.title", { name: u.username }),
          t("admin:accounts.unsuspend.text"),
          false,
          t("admin:accounts.unsuspend.confirm"),
        );
    if (!ok) return;
    const action = deactivate ? "suspend" : "unsuspend";
    const r = await http.request(
      `/api/admin/users/${u.id}/${action}`,
      { method: "POST" },
      { schema: schemaSuspension },
    );
    if (r.type !== "ok") {
      reportFailure(ctx, r, t("admin:accounts.update_failed"), {
        detail: true,
        ...unconfirmed(),
      });
      return;
    }
    const propagated = deactivate ? (r.value.propagated ?? true) : true;
    if (propagated)
      showToast(
        deactivate
          ? t("admin:accounts.toast.disabled", { name: u.username })
          : t("admin:accounts.toast.enabled", { name: u.username }),
      );
    else showToast(t("admin:accounts.toast.disabled_pending", { name: u.username }), "warning");
    await loadUsers();
  }
  const userEditOpen = (u: CompteConsole): boolean => !!(userEdit.value && userEdit.value.id === u.id);
  const closeUserEdit = (): void => {
    userEdit.value = null;
  };
  function toggleUserEdit(u: CompteConsole): void {
    if (userEditOpen(u)) {
      closeUserEdit();
      return;
    }
    const ed: EditAccount = {
      id: u.id,
      user: u,
      saving: false,
      role: roleOf(u),
      groups: u.group_ids ? [...u.group_ids] : [],
      ...accessForm(u.llm_engine_keys, u.llm_can_manage_models),
      quota: Number(u.sandbox_quota_mb) || 0,
      network: u.forced_network_profile_id || "",
      desktop: usersDesktopTargets.value
        .filter((t) => t.access === "list" && (t.allowed_users || []).includes(u.username))
        .map((t) => t.name),
      _orig: "",
    };
    ed._orig = editSnapshot(ed);
    userEdit.value = ed;
    userEditGroupFilter.value = "";
    void loadAdmLlmAccessOptions(true);
    void loadUserAccess(u.id);
    void ctx.nextTick().then(() => {
      const el =
        document.querySelector<HTMLElement>(`#user-edit-${u.id} [data-user-edit-first]`) ??
        document.querySelector<HTMLInputElement | HTMLSelectElement>(
          `#user-edit-${u.id} input, #user-edit-${u.id} select`,
        );
      if (el && !(el as HTMLInputElement).disabled) el.focus();
    });
  }
  const userEditDirty = computed(
    () => !!userEdit.value && editSnapshot(userEdit.value) !== userEdit.value._orig,
  );
  const userEditGroupFilter = ref("");
  /** Groups of the account editor, filtered by name. */
  const userEditGroups = computed(() => {
    const q = userEditGroupFilter.value.trim().toLowerCase();
    return q ? groupsList.value.filter((g) => g.name.toLowerCase().includes(q)) : groupsList.value;
  });
  const userEditResult = computed((): AccessResult | null => {
    const ed = userEdit.value;
    return ed ? accessResult(loadedAccess(ed).body, ed.groups, ed.role === "admin") : null;
  });

  async function editCall(
    url: string,
    method: string,
    body: unknown,
    what: string,
  ): Promise<Record<string, unknown> | null> {
    const r = await http.request(url, { method }, { json: body, schema: objectSchema });
    if (r.type === "ok") return r.value;
    reportFailure(ctx, r, t("admin:accounts.edit_failed", { what }), {
      detail: true,
      ...unconfirmed(),
    });
    return null;
  }

  /** The `allowed_users` lists live in config.json: the loaded Connections form must take them over, without believing itself modified. */
  function syncMachinesForm(targets: unknown): void {
    if (!Array.isArray(targets)) return;
    const machines = targets as { name: string; os: string; access: string; allowed_users: string[] }[];
    usersDesktopTargets.value = machines;
    const form = e.configForm.value?.desktop?.targets;
    if (!Array.isArray(form)) return;
    const wasClean =
      e.adminPristine.value.config === null || e.adminPristine.value.config === links.storeSnapshot("config");
    for (const t of form) {
      const n = machines.find((x) => x.name === t.name);
      if (n) t.allowed_users = [...(n.allowed_users || [])];
    }
    const raw = readPath(e.configRaw, "desktop.targets");
    if (raw.found && Array.isArray(raw.value)) {
      for (const t of raw.value as { name?: string; allowed_users?: string[] }[]) {
        const n = machines.find((x) => x.name === t.name);
        if (n) t.allowed_users = [...(n.allowed_users || [])];
      }
    }
    if (wasClean) links.markAdminStoreClean("config");
  }

  /** A single Save sends only what changed, in the order role, groups, inference, quota, network, machines. */
  async function saveUserEdit(): Promise<void> {
    const ed = userEdit.value;
    if (!ed || ed.saving || !userEditDirty.value) return;
    const u = ed.user;
    const o = asObject(JSON.parse(ed._orig));
    const quota = parseInt(String(ed.quota), 10);
    if (isNaN(quota) || quota < 0) {
      showToast(t("admin:accounts.toast.quota_invalid"), "error");
      return;
    }
    if (ed.network && ed.network !== o["network"]) {
      const prof = usersNetProfiles.value.find((p) => p.id === ed.network);
      const ok = await openConfirm(
        t("admin:accounts.network.force_title", {
          profile: prof ? profileName(prof) : ed.network,
          name: u.username,
        }),
        t("admin:accounts.network.force_locked_text"),
        false,
        t("admin:accounts.network.force"),
      );
      if (!ok) return;
    }
    ed.saving = true;
    const base = `/api/admin/users/${u.id}`;
    let ok = true;
    if (ok && ed.role !== o["role"])
      ok = !!(await editCall(`${base}/role`, "POST", { role: ed.role }, t("admin:accounts.edit.role")));
    if (ok && JSON.stringify([...ed.groups].sort()) !== JSON.stringify(o["groups"]))
      ok = !!(await editCall(
        `${base}/groups`,
        "PUT",
        { group_ids: ed.groups },
        t("admin:accounts.edit.groups"),
      ));
    if (ok) ok = await saveAccess(`${base}/llm-access`, ed);
    if (ok && quota !== o["quota"])
      ok = !!(await editCall(
        `${base}/sandbox-quota`,
        "POST",
        { quota_mb: quota },
        t("admin:accounts.edit.quota"),
      ));
    if (ok && ed.network !== o["network"])
      ok = !!(await editCall(
        `${base}/network-profile`,
        "POST",
        { profile_id: ed.network || null },
        t("admin:accounts.edit.network"),
      ));
    if (ok && JSON.stringify([...ed.desktop].sort()) !== JSON.stringify(o["desktop"])) {
      const r = await editCall(
        `${base}/desktop-targets`,
        "PUT",
        { targets: ed.desktop },
        t("admin:accounts.edit.machines"),
      );
      ok = !!r;
      if (r) syncMachinesForm(r["desktop_targets"]);
    }
    ed.saving = false;
    await loadUsers();
    if (ok) {
      closeUserEdit();
      showToast(t("admin:accounts.toast.settings_saved", { name: u.username }));
    }
  }

  return {
    usersList,
    usersNetProfiles,
    usersDesktopTargets,
    usersSearch,
    usersSort,
    usersFilters,
    toggleUsersFilter,
    selectedAccounts,
    chosenAccounts,
    wholePageChosen,
    toggleChosenAccount,
    toggleAllChosen,
    clearAccountSelection,
    addSelectionToGroup,
    deleteSelection,
    resetSelection,
    resetTargets,
    resetLabel,
    closeReset,
    usersPage,
    usersPageCount,
    pagedUsers,
    filteredSortedUsers,
    toggleUsersSort,
    loadUsers,
    deleteUser,
    setUserSandboxQuota,
    setUserNetworkProfile,
    resetTarget,
    newPasswordInput,
    openResetModal,
    confirmReset,
    groupsList,
    loadGroups,
    groupRule,
    groupEdit,
    groupEditFilter,
    groupEditOpen,
    toggleGroupEdit,
    closeGroupEdit,
    groupEditDirty,
    groupEditAccounts,
    groupEditOwnRules,
    saveGroupEdit,
    confirmDeleteGroup,
    admLlmAccessOptions,
    loadAdmLlmAccessOptions,
    admLlmAccessServersLabel,
    admLlmAccessServersTitle,
    admLlmAccessManageLabel,
    admLlmAccessManageTitle,
    admLlmAccessServersVia,
    admLlmAccessManageVia,
    userEdit,
    userEditDirty,
    userEditGroupFilter,
    userEditGroups,
    userEditResult,
    userEditOpen,
    toggleUserEdit,
    closeUserEdit,
    saveUserEdit,
    revokeUserAccess,
    deactivationTitle,
    changeDeactivation,
    admRoleLabel,
    demotableRoles,
    admNetProfileName,
    admDesktopLabel,
    admDesktopTitle,
    deletionNote,
  };
}
