// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/settings/users.ts — settings of the Users pages: rights, role and groups of an account, passwords, sessions. */
import { EVERYONE, RIGHTS } from "@elpis/contracts";
import type { Right } from "@elpis/contracts";

import { RIGHT_SHOWN } from "./rights";
import { GIGABYTES, MINUTES } from "./setting";
import type { Setting } from "./setting";

/** What a holder may do: everyone, or `*` for a group or an account, whichever it is. */
const rightsOf = (holder: string): readonly Setting[] =>
  RIGHTS.map((right) => {
    const { label, hint } = RIGHT_SHOWN[right];
    const shown = { field: `rights:${holder}.${right}`, label, hint } as const;
    return right === "disk"
      ? {
          ...shown,
          kind: "number",
          min: 1,
          max: 10_485_760,
          unit: GIGABYTES,
          zero: "admin:settings.unlimited",
        }
      : { ...shown, kind: "right", right };
  });
export const rights = rightsOf(EVERYONE);
export const grantedRights = rightsOf("*");
/** The right of everyone, for the page it is about. */
export const rightOfAll = (right: Right): Setting => rights[RIGHTS.indexOf(right)]!;

export const accounts: readonly Setting[] = [
  {
    field: "accounts:*.role",
    label: "admin:accounts.col.role",
    kind: "choice",
    options: [
      { value: "user", label: "admin:common.role.user" },
      { value: "moderator", label: "admin:common.role.moderator" },
      { value: "admin", label: "admin:common.role.admin" },
    ],
  },
  {
    field: "accounts:*.groups",
    label: "admin:accounts.col.groups",
    kind: "chips",
    options: (_read, { groupsList }) => groupsList.map(({ id, name }) => ({ value: id, name })),
  },
];
export const passwords: readonly Setting[] = [
  {
    field: "config:security.password_policy",
    label: "admin:passwords.rule",
    hint: "admin:passwords.help",
    kind: "own",
  },
];

export const sessions: readonly Setting[] = [
  {
    field: "config:security.session.max_age_sec",
    label: "admin:settings.sessions.life",
    hint: "admin:settings.sessions.life_help",
    kind: "number",
    min: 60,
    max: 2_592_000,
    unit: MINUTES,
    usual: [28_800, 86_400, 604_800, 2_592_000],
  },
  {
    field: "config:security.session.idle_timeout_sec",
    label: "admin:settings.sessions.idle",
    hint: "admin:settings.sessions.idle_help",
    kind: "number",
    min: 1,
    max: 86_400,
    unit: MINUTES,
    zero: "admin:settings.never",
    usual: [900, 3600, 28_800, 0],
  },
  {
    field: "config:security.session.cookie_name",
    label: "admin:settings.sessions.cookie_name",
    hint: "admin:settings.on_restart",
    advanced: true,
    kind: "text",
    example: "mcpwebui_session",
  },
  {
    field: "config:security.session.same_site",
    label: "admin:settings.sessions.cookie_scope",
    hint: "admin:settings.sessions.cookie_scope_help",
    advanced: true,
    kind: "choice",
    options: [
      { value: "strict", name: "Strict" },
      { value: "lax", name: "Lax" },
      { value: "none", name: "None" },
    ],
  },
];
