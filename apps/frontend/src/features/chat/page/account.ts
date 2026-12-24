// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/account.ts — readable role of an account. */
import { t } from "../../../platform/i18n";

export function roleLabel(u: { is_admin?: unknown; role?: string }): string {
  if (Number(u.is_admin) === 1) return t("chat:page.account_menu.role_admin");
  if (u.role === "moderator" || Number(u.is_admin) === 2) return t("chat:page.account_menu.role_moderator");
  return t("chat:page.account_menu.role_user");
}
