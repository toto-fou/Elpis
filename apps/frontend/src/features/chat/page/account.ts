// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/account.ts — panel account menu: readable role and fixed position above (or beside) the button, outside the panel that clips overflow. */
import { t } from "../../../platform/i18n";

export function roleLabel(u: { is_admin?: unknown; role?: string }): string {
  if (Number(u.is_admin) === 1) return t("chat:page.account_menu.role_admin");
  if (u.role === "moderator" || Number(u.is_admin) === 2) return t("chat:page.account_menu.role_moderator");
  return t("chat:page.account_menu.role_user");
}

/** Footer menu of the panel (account, notifications): opens upward, aligned on the button (panel expanded) or beside it (collapsed rail). */
export function accountMenuPosition(
  button: DOMRect,
  compact: boolean,
  windowHeight = window.innerHeight,
): Record<string, string> {
  const left = compact ? button.right + 8 : button.left;
  const bottom = compact ? windowHeight - button.bottom : windowHeight - button.top + 6;
  return { left: `${Math.max(8, Math.round(left))}px`, bottom: `${Math.max(8, Math.round(bottom))}px` };
}
