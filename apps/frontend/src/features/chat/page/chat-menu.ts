// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/chat-menu.ts — "Conversation" menu shared by the header, the panel row and the right click: entries and execution on a conversation, loaded first if not open. */
import type { TextKey } from "../../../platform/i18n";

export const EXPORT_FORMATS = [
  { id: "md", label: "chat:page.export_format.md" },
  { id: "json", label: "chat:page.export_format.json" },
  { id: "txt", label: "chat:page.export_format.txt" },
  { id: "pdf", label: "chat:page.export_format.pdf" },
] as const satisfies readonly { id: string; label: TextKey }[];

type FormatExport = (typeof EXPORT_FORMATS)[number]["id"];
// Action values are data shared with the components (French names kept).
export type ChatAction = "renommer" | "rechercher" | "archiver" | "supprimer" | `exporter:${FormatExport}`;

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
  deleteChat(id: string): unknown;
  exportChatAs(format: string): unknown;
}

export async function runChatAction(action: ChatAction, target: ChatTarget, d: ChatActions): Promise<void> {
  const id = String(target.id);
  if (action === "renommer") await d.renameChat(id, target.title);
  else if (action === "archiver") await d.archiveChat(id);
  else if (action === "supprimer") await d.deleteChat(id);
  else {
    // Search and export act on the open conversation: the other one is loaded first.
    if (String(d.currentChatId ?? "") !== id) await d.loadChat(id);
    if (action === "rechercher") d.messageSearchActive = true;
    else await d.exportChatAs(action.slice("exporter:".length));
  }
}
