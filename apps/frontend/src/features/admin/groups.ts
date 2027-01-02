// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/groups.ts — console › Users: the groups, their name and what fills them, those that go. */
import { schemaReponseGroupeCree, schemaReponseGroupesConsole } from "@elpis/contracts";

import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { createAccounts } from "./accounts";
import { objectSchema, send } from "./failure";
import type { createIdentity } from "./identity";
import { pageReader } from "./load-tracking";
import { holderOfGroup } from "./rights";
import type { BaseAdmin, DisplayedGroup, GroupWindow } from "./state";

const URL = "/api/admin/groups";

export function createGroups(
  b: BaseAdmin,
  {
    accountWindow,
    setMembership,
  }: Pick<ReturnType<typeof createAccounts>, "accountWindow" | "setMembership">,
  { authState }: Pick<ReturnType<typeof createIdentity>, "authState">,
) {
  const { ctx, e, http, links } = b;
  const { groupsList } = e;
  const { showToast } = ctx;

  const loadGroups = pageReader(
    http,
    "loadGroups",
    URL,
    schemaReponseGroupesConsole,
    (reply) => (groupsList.value = reply.groups),
  );

  /** Opens the window of a group, or of a new one that accounts join. */
  function startGroup(group?: DisplayedGroup, members: readonly number[] = []): void {
    const { id = null, name = "", description } = group ?? {};
    accountWindow.value = { kind: "group", id, name, description: description ?? "", members };
  }
  async function saveGroup({ id, name, description, members }: GroupWindow): Promise<boolean> {
    const asked = {
      json: { name: name.trim(), description: description.trim() },
      detail: true,
      unconfirmed: "admin:accounts.unconfirmed",
    } as const;
    const refusal = "admin:accounts.group_not_saved";
    if (id !== null) {
      if (!(await send(b, "PUT", `${URL}/${id}`, refusal, { ...asked, schema: objectSchema }))) return false;
      showToast(t("admin:accounts.toast.group_modified"));
      await Promise.all([loadGroups(), links.loadUsers()]);
      return true;
    }
    const r = await send(b, "POST", URL, refusal, { ...asked, schema: schemaReponseGroupeCree });
    if (!r) return false;
    showToast(t("admin:accounts.toast.group_created"));
    await loadGroups();
    setMembership(members, r.value.id, true);
    return true;
  }
  async function deleteGroup({ id, name, member_count: count }: DisplayedGroup): Promise<void> {
    const ok = await ctx.openConfirm(
      t("admin:accounts.group_delete.title", { name }),
      t("admin:accounts.group_delete.text", { count, n: formatNumber(count) }),
      true,
    );
    if (!ok) return;
    const r = await send(b, "DELETE", `${URL}/${id}`, "admin:accounts.delete_failed", {
      unconfirmed: "admin:accounts.delete_group_unconfirmed",
    });
    if (!r) return;
    showToast(t("admin:accounts.toast.group_deleted"));
    // What was being written about it goes with it.
    delete e.rights.value[holderOfGroup(id)];
    setMembership(Object.keys(e.accountForms.value).map(Number), id, false);
    await Promise.all([loadGroups(), links.loadUsers(), links.loadRights()]);
  }

  /** The groups of the identity providers that fill a group. */
  const providerGroups = (id: number): string[] =>
    (authState.value?.providers ?? []).flatMap(({ group_map: { enabled, map } }) =>
      enabled ? map.filter((match) => match.group_id === id).map((match) => match.external) : [],
    );

  return { groupsList, loadGroups, startGroup, saveGroup, deleteGroup, providerGroups };
}
