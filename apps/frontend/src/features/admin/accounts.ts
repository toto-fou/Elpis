// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/accounts.ts — console › Users › Accounts: the list (search, one group at a time, order, pages, ticked rows), the role and the groups of each, and what is done to one account or to several. */
import {
  schemaReponseAccesCompte,
  schemaReponseComptesConsole,
  schemaReponseSuppressionCompte,
} from "@elpis/contracts";
import type { CompteConsole } from "@elpis/contracts";
import { computed, ref, shallowRef, watch } from "vue";
import { z } from "zod";

import { compareText, formatList, formatNumber } from "../../platform/format";
import type { ApiResult } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { actionRefusal, reportReadFailure, saveRefusal, send, whileBusy } from "./failure";
import { trackLoading } from "./load-tracking";
import { holderOfAccount } from "./rights";
import { diffLeaves, takeBlock } from "./state";
import type { AccountForm, BaseAdmin, GroupWindow, Saved } from "./state";
import { localDateTime } from "./timestamps";

const URL = "/api/admin/users";
const PAGE_SIZE = 25;
/** From the least to the most allowed. */
const ROLES = ["user", "moderator", "admin"] as const;
type Role = AccountForm["role"];
export const ROLE_NAMES: Readonly<Record<Role, TextKey>> = {
  user: "admin:common.role.user",
  moderator: "admin:common.role.moderator",
  admin: "admin:common.role.admin",
};
export const roleOf = (u: CompteConsole): Role =>
  u.is_admin === 1 ? "admin" : u.is_admin === 2 ? "moderator" : "user";

/** Accounts listed: all, the administrators, those of a group (its id), those without any. */
export type AccountFilter = "all" | "admin" | "none" | number;
function isListed(u: CompteConsole, filter: AccountFilter): boolean {
  if (filter === "admin") return u.is_admin === 1;
  if (filter === "none") return !u.group_ids.length;
  return filter === "all" || u.group_ids.includes(filter);
}

/** What each column is ordered by, as saved: no row moves while it is edited. */
const ORDERS = {
  username: (u) => u.username,
  role: (u) => -ROLES.indexOf(roleOf(u)),
  groups: (u) => u.group_names,
  disk: (u) => u.sandbox_used_mb,
  last: (u) => u.last_login_at,
} as const satisfies Record<string, (u: CompteConsole) => string | number>;
export type AccountOrder = keyof typeof ORDERS;

/** What a window over the page asks for. */
export type AccountWindow =
  | { kind: "account"; username: string; password: string; role: Role; groups: number[] }
  | { kind: "password"; id: number; username: string; password: string }
  | GroupWindow
  /** Room of a sandbox, in gigabytes. */
  | { kind: "size"; holder: string; size: number | "" };
type WindowOf<K extends AccountWindow["kind"]> = Extract<AccountWindow, { kind: K }>;

export function createAccounts(b: BaseAdmin) {
  const { ctx, e, links, refs, http } = b;
  const { showToast, openConfirm } = ctx;
  const { usersList, groupsList, accountForms } = e;
  const isMe = (u: { readonly id: number }): boolean => u.id === refs.user.value?.["id"];

  // ── List ────────────────────────────────────────────────────────────────────
  const usersSearch = ref("");
  const chosenFilter = ref<AccountFilter>("all");
  const usersSort = ref<{ by: AccountOrder; dir: 1 | -1 }>({ by: "username", dir: 1 });
  const chosenPage = ref(1);

  /** A group that is gone lists everyone again. */
  const usersFilter = computed<AccountFilter>({
    get: () => {
      const filter = chosenFilter.value;
      return typeof filter !== "number" || groupsList.value.some(({ id }) => id === filter) ? filter : "all";
    },
    set: (filter) => (chosenFilter.value = filter),
  });
  const countOf = (filter: AccountFilter): number =>
    usersList.value.filter((u) => isListed(u, filter)).length;
  const listedUsers = computed(() => {
    const words = usersSearch.value.trim().toLowerCase();
    const { by, dir } = usersSort.value;
    const order = ORDERS[by];
    return usersList.value
      .filter((u) => isListed(u, usersFilter.value))
      .filter((u) => `${u.username}\n${u.group_names}`.toLowerCase().includes(words))
      .sort((a, c) => {
        const [x, y] = [order(a), order(c)];
        const gap = typeof x === "number" ? x - Number(y) : compareText(x, String(y), { numeric: true });
        return gap * dir || compareText(a.username, c.username, { numeric: true });
      });
  });
  const usersPageCount = computed(() => Math.max(1, Math.ceil(listedUsers.value.length / PAGE_SIZE)));
  /** The last one once the list has shortened. */
  const usersPage = computed({
    get: () => Math.min(chosenPage.value, usersPageCount.value),
    set: (page) => (chosenPage.value = page),
  });
  const pagedUsers = computed(() =>
    listedUsers.value.slice((usersPage.value - 1) * PAGE_SIZE, usersPage.value * PAGE_SIZE),
  );
  function sortUsers(by: AccountOrder): void {
    const { by: before, dir } = usersSort.value;
    usersSort.value = { by, dir: before === by && dir === 1 ? -1 : 1 };
  }
  watch([usersSearch, usersFilter], () => (usersPage.value = 1));

  async function loadUsers(notify?: unknown): Promise<void> {
    if (!b.isAdmin()) return;
    const ok = await trackLoading(
      "loadUsers",
      async () => {
        const r = await http.get(`${URL}-with-groups`, schemaReponseComptesConsole);
        if (r.type !== "ok") return false;
        usersList.value = r.value.users;
        const forms = r.value.users.map((u): [string, AccountForm] => [
          String(u.id),
          { role: roleOf(u), groups: u.group_ids.toSorted((a, c) => a - c) },
        ]);
        takeBlock(e, "accounts", accountForms, Object.fromEntries(forms));
        return true;
      },
      () => loadUsers(),
    );
    if (notify !== true) return;
    if (ok) showToast(t("admin:accounts.toast.list_reloaded"), "success");
    else showToast(t("admin:accounts.toast.reload_failed"), "error");
  }

  // ── Role and groups ─────────────────────────────────────────────────────────
  /** The roles an account can be given: one that comes from its provider is only lowered, yours stays. */
  function roleChoices(u: CompteConsole): { value: Role; text: string; locked?: string }[] {
    const highest = u.role_managed ? ROLES.indexOf(roleOf(u)) : ROLES.length;
    const reason = isMe(u) ? "admin:accounts.own_role" : "admin:accounts.role_managed_title";
    return ROLES.map((value, i) => ({
      value,
      text: t(ROLE_NAMES[value]),
      ...(isMe(u) || i > highest ? { locked: t(reason) } : {}),
    }));
  }
  /** Puts accounts in a group or takes them out; the bar saves it. */
  function setMembership(ids: readonly number[], group: number, member: boolean): void {
    for (const id of ids) {
      const form = accountForms.value[id];
      const others = form?.groups.filter((g) => g !== group);
      if (form && others) form.groups = member ? [...others, group].sort((a, c) => a - c) : others;
    }
  }
  /** Sends the roles and the groups that differ, one account after the other; what is refused stays to save. */
  async function saveAccounts(): Promise<Saved> {
    const kept: unknown = JSON.parse(e.adminPristine.value.accounts ?? "{}");
    const refusals: (string | null)[] = [];
    for (const { path, after } of diffLeaves(kept, accountForms.value)) {
      const [id = "", key] = path.split(".");
      const r = await (key === "role"
        ? http.post(`${URL}/${id}/role`, { role: after })
        : http.put(`${URL}/${id}/groups`, { group_ids: after }));
      if (r.type !== "ok") refusals.push(saveRefusal(r));
    }
    await Promise.all([loadUsers(), links.loadGroups()]);
    const [refusal] = refusals;
    return refusal === undefined ? { held: e.adminPristine.value.accounts } : { refusal };
  }

  // ── Ticked accounts ─────────────────────────────────────────────────────────
  const selectedAccounts = ref<number[]>([]);
  const chosenAccounts = computed(() => usersList.value.filter((u) => selectedAccounts.value.includes(u.id)));
  function selectAllAccounts(): void {
    selectedAccounts.value = listedUsers.value.map((u) => u.id);
  }
  function clearAccountSelection(): void {
    selectedAccounts.value = [];
  }
  watch(usersList, (list) => {
    selectedAccounts.value = selectedAccounts.value.filter((id) => list.some((u) => u.id === id));
  });

  // ── Unfolded account ────────────────────────────────────────────────────────
  const openedAccount = ref<number | null>(null);
  const accountAccess = shallowRef<z.infer<typeof schemaReponseAccesCompte> | null>(null);
  /** Reads the tokens and the applications of the unfolded account. */
  async function loadAccess(): Promise<void> {
    const id = openedAccount.value;
    accountAccess.value = null;
    if (id === null) return;
    const r = await http.get(`${URL}/${id}/access`, schemaReponseAccesCompte);
    if (id !== openedAccount.value) return;
    if (r.type === "ok") accountAccess.value = r.value;
    else reportReadFailure(ctx, r, t("admin:accounts.token_access_unavailable"));
  }
  watch(openedAccount, loadAccess);
  /** Unfolds an account, wherever the list has it. */
  function showAccount(id: number): void {
    const account = usersList.value.find((u) => u.id === id);
    if (!account) return;
    if (!listedUsers.value.includes(account)) {
      usersSearch.value = "";
      usersFilter.value = "all";
    }
    // After the search and the filter, which go back to the first page.
    void ctx.nextTick().then(() => {
      usersPage.value = Math.floor(listedUsers.value.indexOf(account) / PAGE_SIZE) + 1;
      openedAccount.value = id;
    });
  }
  async function showGroupAccounts(id: number): Promise<void> {
    usersFilter.value = id;
    await links.goAdminPage("accounts");
  }

  // ── What is done at once ────────────────────────────────────────────────────
  const sending = ref(false);
  /** Sends a request for each account, one after the other: the replies; the first refusal says why. */
  async function sendEach<T>(
    targets: readonly CompteConsole[],
    request: (u: CompteConsole) => Promise<ApiResult<T>>,
    refusal: TextKey,
  ): Promise<T[]> {
    const replies: T[] = [];
    let failure = "";
    // One series at a time: a second click adds nothing.
    if (sending.value) return replies;
    await whileBusy(sending, async () => {
      for (const u of targets) {
        const r = await request(u);
        if (r.type === "ok") replies.push(r.value);
        else failure ||= actionRefusal(r, refusal, "admin:accounts.unconfirmed") ?? "";
      }
    });
    if (failure) showToast(failure, "error");
    return replies;
  }
  const namesOf = (targets: readonly CompteConsole[]): string => formatList(targets.map((u) => u.username));
  const deletionNote = (targets: readonly CompteConsole[]): string =>
    targets.some((u) => u.identity) ? ` ${t("admin:accounts.deletion_note")}` : "";

  /** Deletes accounts, yours excepted, once the word is typed; what their sandboxes hold follows the second question. */
  async function deleteAccounts(chosen: readonly CompteConsole[]): Promise<void> {
    const targets = chosen.filter((u) => !isMe(u));
    if (!targets.length) return showToast(t("admin:accounts.delete.own"), "warning");
    const said = { count: targets.length, n: formatNumber(targets.length), names: namesOf(targets) };
    const confirmed = await ctx.openTypedConfirm(
      t("admin:accounts.delete.title", said),
      t("admin:accounts.delete.text", said) + deletionNote(targets),
      t("admin:accounts.delete_word"),
      t("common:actions.delete"),
    );
    if (!confirmed) return;
    const sandbox = await ctx.openChoice(
      t("admin:accounts.delete.sandbox_title", said),
      t("admin:accounts.delete.sandbox_text", said),
      [
        { id: "keep", label: t("admin:accounts.keep"), tone: "neutral" },
        { id: "delete", label: t("admin:accounts.delete.sandbox_confirm", said), tone: "danger" },
      ],
      t("common:actions.cancel"),
    );
    if (!sandbox) return;
    const more = sandbox === "delete" ? "?delete_sandbox=true" : "";
    const gone: number[] = [];
    const replies = await sendEach(
      targets,
      async ({ id }) => {
        const r = await http.delete(`${URL}/${id}${more}`, schemaReponseSuppressionCompte);
        if (r.type === "ok") gone.push(id);
        return r;
      },
      "admin:accounts.delete_failed",
    );
    const count = replies.length;
    if (count) showToast(t("admin:accounts.toast.deleted", { count, n: formatNumber(count) }), "success");
    const error = replies.find((reply) => reply.sandbox_error)?.sandbox_error;
    if (error) showToast(t("admin:accounts.toast.sandbox_kept", { error }), "warning");
    // The rules being written for them go with them.
    for (const id of gone) delete e.rights.value[holderOfAccount(id)];
    await Promise.all([loadUsers(), links.loadGroups(), links.loadRights()]);
  }

  /** Cuts the personal tokens and the applications of accounts. */
  async function revokeAccess(targets: readonly CompteConsole[]): Promise<void> {
    const ok = await openConfirm(
      t("admin:accounts.revoke_access.title"),
      t("admin:accounts.revoke_access.text", { name: namesOf(targets) }),
      true,
      t("admin:accounts.revoke_access.confirm"),
    );
    if (!ok) return;
    const request = ({ id }: CompteConsole) => http.post(`${URL}/${id}/access/revoke`);
    if ((await sendEach(targets, request, "admin:accounts.revoke_access.failed")).length)
      showToast(t("admin:accounts.toast.token_access_revoked"));
    void loadAccess();
  }

  /** Since when an account is disabled, and by whom when it is an administrator. */
  function deactivationTitle(u: CompteConsole): string {
    const when = localDateTime(u.suspended_at);
    return u.suspended_by === "admin" ? t("admin:accounts.suspended_by_admin", { when }) : when;
  }
  /** Disables an account, or enables it again; `propagated` false: its running tasks stop at their next step. */
  async function setSuspended(u: CompteConsole, suspended: boolean): Promise<void> {
    const name = u.username;
    const [title, text, action] = suspended
      ? [
          t("admin:accounts.suspend.title", { name }),
          t("admin:accounts.suspend.text"),
          t("admin:accounts.suspend.confirm"),
        ]
      : [
          t("admin:accounts.unsuspend.title", { name }),
          t("admin:accounts.unsuspend.text"),
          t("admin:accounts.unsuspend.confirm"),
        ];
    const ok = await openConfirm(title, text, suspended, action);
    if (!ok) return;
    const url = `${URL}/${u.id}/${suspended ? "suspend" : "unsuspend"}`;
    const r = await send(b, "POST", url, "admin:accounts.update_failed", {
      schema: z.looseObject({ propagated: z.boolean().optional() }),
      detail: true,
      unconfirmed: "admin:accounts.unconfirmed",
    });
    if (!r) return;
    if (!suspended) showToast(t("admin:accounts.toast.enabled", { name }));
    else if (r.value.propagated === false)
      showToast(t("admin:accounts.toast.disabled_pending", { name }), "warning");
    else showToast(t("admin:accounts.toast.disabled", { name }));
    await loadUsers();
  }

  // ── Windows ─────────────────────────────────────────────────────────────────
  const accountWindow = ref<AccountWindow | null>(null);
  const windowBusy = ref(false);
  function startAccount(): void {
    accountWindow.value = { kind: "account", username: "", password: "", role: "user", groups: [] };
  }
  function startPassword({ id, username }: CompteConsole): void {
    accountWindow.value = { kind: "password", id, username, password: "" };
  }
  /** Asks for a room of its own, from the one that applies. */
  function startSize(holder: string, megabytes: number): void {
    accountWindow.value = { kind: "size", holder, size: megabytes ? megabytes / 1024 : "" };
  }
  async function createAccount(asked: WindowOf<"account">): Promise<boolean> {
    const { username, password, role, groups } = asked;
    const json = { username, password, role, group_ids: groups };
    const r = await send(b, "POST", `${URL}/new`, "admin:accounts.create_failed", { json, detail: true });
    if (!r) return false;
    showToast(t("admin:accounts.toast.created"));
    void Promise.all([loadUsers(), links.loadGroups()]);
    return true;
  }
  async function changePassword({ id, password }: WindowOf<"password">): Promise<boolean> {
    const r = await send(b, "POST", "/api/admin/reset-password", "admin:accounts.reset_failed", {
      json: { target_id: id, new_password: password },
      detail: true,
    });
    if (r) showToast(t("admin:accounts.toast.password_changed"));
    return !!r;
  }
  function setSize({ holder, size }: WindowOf<"size">): boolean {
    links.setRule(holder, "disk", Math.round(Number(size) * 1024));
    return true;
  }
  /** Does what the open window asks for; it closes once this is done. */
  async function submitWindow(): Promise<void> {
    const asked = accountWindow.value;
    if (!asked || windowBusy.value) return;
    await whileBusy(windowBusy, async () => {
      const done =
        asked.kind === "account"
          ? await createAccount(asked)
          : asked.kind === "password"
            ? await changePassword(asked)
            : asked.kind === "group"
              ? await links.saveGroup(asked)
              : setSize(asked);
      if (done) accountWindow.value = null;
    });
  }

  return {
    usersList,
    accountForms,
    isMe,
    usersSearch,
    usersFilter,
    countOf,
    listedUsers,
    usersSort,
    sortUsers,
    usersPage,
    usersPageCount,
    pagedUsers,
    loadUsers,
    roleChoices,
    setMembership,
    saveAccounts,
    selectedAccounts,
    chosenAccounts,
    selectAllAccounts,
    clearAccountSelection,
    openedAccount,
    accountAccess,
    showAccount,
    showGroupAccounts,
    deleteAccounts,
    revokeAccess,
    deactivationTitle,
    setSuspended,
    accountWindow,
    windowBusy,
    startAccount,
    startPassword,
    startSize,
    submitWindow,
  };
}
