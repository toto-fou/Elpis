// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/tool-categories.ts — how a tool category is shown: the name of the built-in ones (also the tool family of a token) and what they are for, from the catalogue; a third-party server's name as it ships it; colors. */
import { t } from "../platform/i18n";
import type { TextKey } from "../platform/i18n";

/** Name of a built-in category, then what it is for if the panel shows it. */
const BUILT_IN = new Map<string, readonly [TextKey, TextKey?]>([
  ["browser", ["content:tool_categories.browser", "content:tool_category_hints.browser"]],
  ["chart", ["content:tool_categories.chart", "content:tool_category_hints.chart"]],
  ["desktop", ["content:tool_categories.desktop", "content:tool_category_hints.desktop"]],
  ["fs", ["content:tool_categories.fs", "content:tool_category_hints.fs"]],
  ["git", ["content:tool_categories.git", "content:tool_category_hints.git"]],
  ["memory", ["content:tool_categories.memory"]],
  ["office", ["content:tool_categories.office", "content:tool_category_hints.office"]],
  ["shell", ["content:tool_categories.shell", "content:tool_category_hints.shell"]],
  ["skill", ["content:tool_categories.skill"]],
  ["skill_run", ["content:tool_categories.skill"]],
  ["task", ["content:tool_categories.task"]],
]);

interface CategoryColors {
  /** Classes of its tile, written in full: the precompiled Tailwind sheet only reads literals. */
  tile?: string;
  /** Its switch and its boxes; without one, the accent of the skin. */
  accent?: string;
}
const COLORS: ReadonlyMap<string, CategoryColors> = new Map([
  ["blue", { tile: "bg-blue-50 text-blue-600" }],
  ["sky", { tile: "bg-sky-50 text-sky-600", accent: "#0284c7" }],
  ["cyan", { tile: "bg-cyan-50 text-cyan-600", accent: "#0891b2" }],
  ["teal", { tile: "bg-teal-50 text-teal-600", accent: "#0d9488" }],
  ["emerald", { tile: "bg-emerald-50 text-emerald-600", accent: "#059669" }],
  ["green", { tile: "bg-green-50 text-green-600", accent: "var(--ok)" }],
  ["lime", { tile: "bg-lime-50 text-lime-600", accent: "#65a30d" }],
  ["amber", { tile: "bg-amber-50 text-amber-600", accent: "#d97706" }],
  ["orange", { tile: "bg-orange-50 text-orange-600", accent: "#ea580c" }],
  ["yellow", { tile: "bg-yellow-50 text-yellow-600", accent: "#ca8a04" }],
  ["red", { tile: "bg-red-100 text-red-600", accent: "#dc2626" }],
  ["rose", { tile: "bg-rose-100 text-rose-600", accent: "#e11d48" }],
  ["pink", { tile: "bg-pink-50 text-pink-600", accent: "#db2777" }],
  ["fuchsia", { tile: "bg-fuchsia-50 text-fuchsia-600", accent: "#c026d3" }],
  ["purple", { tile: "bg-purple-50 text-purple-600", accent: "#9333ea" }],
  ["violet", { tile: "bg-violet-50 text-violet-600", accent: "#7c3aed" }],
  ["indigo", { tile: "bg-indigo-50 text-indigo-600", accent: "#4f46e5" }],
]);

export function categoryLabel(cat: { name: string; label?: string | null | undefined }): string {
  const key = BUILT_IN.get(cat.name)?.[0];
  return key ? t(key) : cat.label || cat.name;
}

/** What a built-in category is for, in a few words. */
export function categoryHint(cat: { name: string }): string {
  const key = BUILT_IN.get(cat.name)?.[1];
  return key ? t(key) : "";
}

/** Colors of the category as the administrator chose them; none for slate or an unknown one. */
export function categoryColors(cat: { color?: string }): CategoryColors {
  return COLORS.get(cat.color?.toLowerCase() ?? "") ?? {};
}
