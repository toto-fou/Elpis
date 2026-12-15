// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/preferences.ts — préférences d'affichage du chat pour les tests : un déroulé, le reste par défaut. */
import { DEFAULT_CHAT_PREFERENCES } from "../../src/features/settings/chat-display";
import type { Workflow, ChatPreferences } from "../../src/features/settings/chat-display";

export function prefsDeroule(deroule: Workflow, autres: Partial<ChatPreferences> = {}): ChatPreferences {
  return { ...DEFAULT_CHAT_PREFERENCES, workflow: deroule, ...autres };
}
