// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/password-rules.ts — what a new password must hold: the ready-made rules of the console, and the name of the one in force. */
import type { TextKey } from "../../platform/i18n";
import type { FORM_DEFAULTS } from "./config";

type PasswordPolicy = (typeof FORM_DEFAULTS)["security"]["password_policy"];

const FREE: PasswordPolicy = {
  min_length: 0,
  require_uppercase: false,
  require_lowercase: false,
  require_numbers: false,
  require_special: false,
};
export const PASSWORD_RULES = {
  none: FREE,
  twelve: { ...FREE, min_length: 12 },
  strict: { ...FREE, min_length: 14, require_uppercase: true, require_numbers: true, require_special: true },
} as const satisfies Record<string, PasswordPolicy>;
export const RULE_NAMES = {
  none: "admin:passwords.none",
  twelve: "admin:passwords.twelve",
  strict: "admin:passwords.strict",
  own: "admin:passwords.own",
} as const satisfies Record<keyof typeof PASSWORD_RULES | "own", TextKey>;

const PARTS = Object.keys(FREE) as (keyof PasswordPolicy)[];
/** The ready-made rule a policy is, `own` when it is none of them. */
export function passwordRule(policy: PasswordPolicy | undefined): keyof typeof RULE_NAMES {
  const names = Object.keys(PASSWORD_RULES) as (keyof typeof PASSWORD_RULES)[];
  return names.find((name) => PARTS.every((part) => PASSWORD_RULES[name][part] === policy?.[part])) ?? "own";
}
