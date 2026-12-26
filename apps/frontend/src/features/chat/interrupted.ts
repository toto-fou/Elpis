// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/interrupted.ts — content of an answer stopped before its first word: a marker stored as the server writes it (apps/core/src/turn/historique.ts), read in the interface's language. */
import { t } from "../../platform/i18n";

export const INTERRUPTED_MARKER = "_(génération interrompue)_";

/** The content of an answer as it is read, copied or exported. */
export function answerText(content: string): string {
  return content === INTERRUPTED_MARKER ? `_(${t("chat:message.interrupted_marker")})_` : content;
}
