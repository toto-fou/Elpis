// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/chat-title.ts — title shown for a chat: its own, otherwise that of a new chat. */
import { t } from "../platform/i18n";

export const chatTitle = (title: string | null | undefined): string =>
  title || t("chat:page.sidebar.new_chat");
