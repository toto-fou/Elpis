// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/common/login-colors.ts — sign-in page: its defaults, and its colors (those of the skin, unless the administrator chose at least one). */

/** Sign-in card as long as the administrator changes nothing. */
export const LOGIN_DEFAULTS = {
  title: "",
  subtitle: "",
  icon_type: "phosphor",
  icon: "ph-robot",
  icon_color: "#ffffff",
  icon_bg: "#2563eb",
  logo_b64: "",
  bg_color: "",
  card_color: "",
  text_color: "",
  btn_color: "",
};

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
