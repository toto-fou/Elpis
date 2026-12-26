// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/tool-categories.ts — name shown for a tool category, or for the tool family of a token: the built-in ones from the catalogue, a third-party server's as it ships it. */
import { t } from "../platform/i18n";
import type { TextKey } from "../platform/i18n";

const BUILT_IN: ReadonlyMap<string, TextKey> = new Map([
  ["browser", "content:tool_categories.browser"],
  ["chart", "content:tool_categories.chart"],
  ["desktop", "content:tool_categories.desktop"],
  ["fs", "content:tool_categories.fs"],
  ["git", "content:tool_categories.git"],
  ["memory", "content:tool_categories.memory"],
  ["office", "content:tool_categories.office"],
  ["shell", "content:tool_categories.shell"],
  ["skill", "content:tool_categories.skill"],
  ["skill_run", "content:tool_categories.skill"],
  ["task", "content:tool_categories.task"],
]);

export function categoryLabel(cat: { name: string; label?: string | null | undefined }): string {
  const key = BUILT_IN.get(cat.name);
  return key ? t(key) : cat.label || cat.name;
}
