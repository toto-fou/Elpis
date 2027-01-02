// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/rights.ts — console › Users: the rules of the rights, those of everyone, of each group and of each account; what they give together, and who has a right. */
import { covers, EVERY, EVERYONE, resolveRight, RIGHTS, rightsViewSchema, rulesOf } from "@elpis/contracts";
import type { Right, RightSource, RightsChange, Rules } from "@elpis/contracts";

import { formatList, formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import { saveBlock } from "./failure";
import { pageReader } from "./load-tracking";
import { RIGHT_SHOWN } from "./settings";
import { diffLeaves, takeBlock, writePath } from "./state";
import type { BaseAdmin, Saved } from "./state";

const URL = "/api/admin/rights";
export const holderOfGroup = (id: number): string => `group:${id}`;
export const holderOfAccount = (id: number): string => `user:${id}`;

export function createRights(b: BaseAdmin) {
  const { e, http, links } = b;
  const { rights, rightsOptions, groupsList, usersList, accountForms } = e;

  const loadRights = pageReader(http, "loadRights", URL, rightsViewSchema, ({ rules, options }) => {
    takeBlock(e, "rights", rights, rules);
    rightsOptions.value = options;
  });

  /** Sends the rules that differ; one taken away is sent as such. */
  async function saveRights(): Promise<Saved> {
    const kept: unknown = JSON.parse(e.adminPristine.value.rights ?? "{}");
    const rules: Record<string, Record<string, unknown>> = {};
    for (const { path, after, removed } of diffLeaves(kept, rights.value)) {
      const [holder = "", right = ""] = path.split(".");
      (rules[holder] ??= {})[right] = removed ? null : after;
    }
    const json = { rules: rules as RightsChange };
    const outcome = await saveBlock(
      b,
      "rights",
      { method: "PATCH", url: URL, json, schema: rightsViewSchema },
      (reply, untouched) => {
        if (untouched) rights.value = reply.rules;
        rightsOptions.value = reply.options;
      },
    );
    // Part of what everyone gets is kept in config.json: its form starts again from there.
    links.rereadConfig();
    if (e.adminPristine.value.config !== null) await links.loadAdminConfig();
    return outcome;
  }

  // ── What a holder gets ──────────────────────────────────────────────────────
  const ruleOf = <R extends Right>(holder: string, right: R): Rules[R] => rights.value[holder]?.[right];
  /** Gives a holder a rule, or takes it away: what it inherits applies again. */
  function setRule(holder: string, right: Right, value: unknown): void {
    writePath(rights.value, `${holder}.${right}`, value);
  }
  /** The rules a holder has for itself, in words. */
  const exceptionsOf = (holder: string): { right: Right; name: string; text: string }[] =>
    RIGHTS.filter((right) => ruleOf(holder, right) !== undefined).map((right) => {
      const { label, short = label } = RIGHT_SHOWN[right];
      const value = links.rightSaid(right, ruleOf(holder, right));
      return { right, name: t(label), text: t("admin:rights.said", { right: t(short), value }) };
    });

  /** An account as its row edits it. */
  function editedAccount(id: number) {
    const { role = "user", groups = [] } = accountForms.value[id] ?? {};
    return { id, is_admin: role === "admin" ? 1 : 0, group_ids: groups };
  }
  /** What applies to a holder without a rule of its own, and what gives it. */
  function inheritedRight(holder: string, right: Right): { value: unknown; source: RightSource } {
    const [kind, id] = holder.split(":");
    if (kind !== "user") return { value: rights.value[EVERYONE][right], source: "everyone" };
    const networks = rightsOptions.value.networks.map((profile) => profile.id);
    return resolveRight(right, { ...rulesOf(rights.value, editedAccount(Number(id))), own: {} }, networks);
  }
  const rightOf = (holder: string, right: Right): unknown =>
    ruleOf(holder, right) ?? inheritedRight(holder, right).value;

  // ── In words ────────────────────────────────────────────────────────────────
  const nameOf = (list: readonly { id: number; name: string }[], id: number): string =>
    list.find((item) => item.id === id)?.name ?? `#${id}`;
  const accountName = (id: string): string =>
    usersList.value.find((u) => u.id === Number(id))?.username ?? `#${id}`;
  function holderName(holder: string): string {
    const [kind, id = ""] = holder.split(":");
    if (kind === "group") return nameOf(groupsList.value, Number(id));
    return kind === "user" ? accountName(id) : t("admin:settings.everyone");
  }
  /** What gives an account a right it has no rule for: its groups by name, or everyone's. */
  function originOf(holder: string, right: Right): string {
    const { value, source } = inheritedRight(holder, right);
    if (source === "admin") return t("admin:common.role.admin");
    if (source !== "group") return t("admin:settings.everyone");
    const giving = editedAccount(Number(holder.split(":")[1])).group_ids.filter((id) => {
      const rule = ruleOf(holderOfGroup(id), right);
      return rule !== undefined && (Array.isArray(rule) || rule === value);
    });
    return formatList(giving.map((id) => nameOf(groupsList.value, id)));
  }
  /** Who has a right, or one of the names it gives. */
  function whoHas(right: Right, name = EVERY): string {
    const allows = (rules: Rules | undefined): unknown => {
      const rule = rules?.[right];
      return Array.isArray(rule) ? covers(rule, name) : rule;
    };
    const { [EVERYONE]: everyone, ...others } = rights.value;
    const ruled = Object.keys(others).filter((holder) => allows(others[holder]) === !allows(everyone));
    if (allows(everyone)) return t(ruled.length ? "admin:rights.exceptions" : "admin:settings.everyone");
    const groups = ruled.filter((holder) => holder.startsWith("group:"));
    const count = ruled.length - groups.length;
    const names = groups.map(holderName);
    if (count) names.push(t("admin:rights.accounts", { count, n: formatNumber(count) }));
    return names.length ? formatList(names) : t("admin:settings.admins");
  }

  return {
    rights,
    rightsOptions,
    loadRights,
    saveRights,
    ruleOf,
    setRule,
    exceptionsOf,
    inheritedRight,
    rightOf,
    originOf,
    accountName,
    holderName,
    whoHas,
  };
}
