// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/chat-menu.ts — "Conversation" menu shared by the header and the right click: entries and execution on a conversation, loaded first if not open. */
import type { TextKey } from "../../../platform/i18n";
import type { MoveTarget } from "../../projects/projects";

/** Attributes of an entry of the conversation menu and of its panel. */
export const MENU_ITEM = {
  type: "button",
  role: "menuitem",
  class:
    "w-full text-left px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none rounded-lg flex items-center gap-2.5 transition-colors",
} as const;

export const EXPORT_FORMATS = [
  { id: "md", label: "chat:page.export_format.md" },
  { id: "json", label: "chat:page.export_format.json" },
  { id: "txt", label: "chat:page.export_format.txt" },
  { id: "pdf", label: "chat:page.export_format.pdf" },
] as const satisfies readonly { id: string; label: TextKey }[];

type FormatExport = (typeof EXPORT_FORMATS)[number]["id"];
// Action values are data shared with the components (French names kept).
export type ChatAction =
  | "renommer"
  | "rechercher"
  | "archiver"
  | "restaurer"
  | "supprimer"
  | `exporter:${FormatExport}`
  | `move:${MoveTarget}`;

interface ChatTarget {
  id: string;
  title: string;
}

/** What the menu reads from the root (chat domains). */
export interface ChatActions {
  readonly currentChatId: string | null;
  messageSearchActive: boolean;
  messageSearch: string;
  loadChat(id: string): unknown;
  renameChat(id: string, title: string): unknown;
  archiveChat(id: string): unknown;
  restoreChat(id: string): unknown;
  deleteChat(id: string): unknown;
  exportChatAs(format: string): unknown;
  moveChat(id: string, target: MoveTarget): unknown;
}

export async function runChatAction(action: ChatAction, target: ChatTarget, d: ChatActions): Promise<void> {
  const id = String(target.id);
  if (action === "renommer") await d.renameChat(id, target.title);
  else if (action === "archiver") await d.archiveChat(id);
  else if (action === "restaurer") await d.restoreChat(id);
  else if (action === "supprimer") await d.deleteChat(id);
  else if (action.startsWith("move:")) {
    const target = action.slice("move:".length);
    await d.moveChat(id, target);
  } else {
    // Search and export act on the open conversation: loaded first, or shown again from another page.
    await d.loadChat(id);
    if (action === "rechercher") d.messageSearchActive = true;
    else await d.exportChatAs(action.slice("exporter:".length));
  }
}
