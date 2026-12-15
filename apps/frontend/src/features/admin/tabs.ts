// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/tabs.ts — per-task sub-tabs of the Images and Voice pages: tabs, a setting attached to its tab, the "changed" dot. */
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

interface ConsoleTab {
  readonly id: string;
  readonly label: TextKey;
  /** Paths (relative to the page prefix) kept in this tab; the others go to the first. */
  readonly fields: readonly string[];
}

export interface DisplayedTab {
  readonly id: string;
  readonly label: string;
  readonly changed: boolean;
}

export const IMAGES_TABS: readonly ConsoleTab[] = Object.freeze([
  { id: "connexion", label: "admin:tabs.connection", fields: [] },
  {
    id: "limites",
    label: "admin:tabs.limits",
    fields: [
      "max_side",
      "default_side",
      "max_n",
      "max_concurrent",
      "timeout_sec",
      "size_policy",
      "sizes",
      "edit_mode",
    ],
  },
  {
    id: "acces",
    label: "admin:tabs.access",
    fields: ["groups", "tool_max_calls", "enhance_enabled", "keep_per_user"],
  },
]);

export const VOICE_TABS: readonly ConsoleTab[] = Object.freeze([
  { id: "dictee", label: "admin:tabs.dictation", fields: ["stt."] },
  { id: "lecture", label: "admin:tabs.reading", fields: ["tts."] },
]);

/** Tab of a full config path (`image.max_side`), or "" if it is not on the page (activation included). */
function tabOf(tabs: readonly ConsoleTab[], prefix: string, path: string): string {
  if (!path.startsWith(prefix)) return "";
  const rest = path.slice(prefix.length);
  if (rest === "enabled") return "";
  const found = tabs.find((o) => o.fields.some((c) => rest === c || (c.endsWith(".") && rest.startsWith(c))));
  return (found ?? tabs[0])?.id ?? "";
}

/** Tabs of the page with the "changed" dot on those holding an unsaved change. */
export function tabsWithChanges(
  tabs: readonly ConsoleTab[],
  prefix: string,
  changes: readonly { store: string; path: string }[],
): DisplayedTab[] {
  const dirty = new Set(changes.filter((m) => m.store === "config").map((m) => tabOf(tabs, prefix, m.path)));
  return tabs.map((o) => ({ id: o.id, label: t(o.label), changed: dirty.has(o.id) }));
}
