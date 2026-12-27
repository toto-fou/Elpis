// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/common/login-colors.ts — colors of the sign-in page: those of the skin, unless the administrator chose at least one. */

/** Colors that complete the administrator's, and start the choice in the console. */
export const LOGIN_COLORS = {
  bg_color: "#f8fafc",
  card_color: "#ffffff",
  text_color: "#1e293b",
  btn_color: "#0f172a",
} as const;
type LoginColor = keyof typeof LOGIN_COLORS;
export const LOGIN_COLOR_KEYS = Object.keys(LOGIN_COLORS) as LoginColor[];

/** The administrator's colors, completed; `null`: none chosen, the page follows the skin. */
export function chosenLoginColors(
  page: Readonly<Record<string, unknown>>,
): Record<LoginColor, string> | null {
  const chosen = LOGIN_COLOR_KEYS.filter((k) => page[k]).map((k) => [k, page[k]]);
  return chosen.length ? { ...LOGIN_COLORS, ...Object.fromEntries(chosen) } : null;
}
