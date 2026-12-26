// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/help.ts — help window: user guide (`/api/help/readme`), or administration guide on the console (`/api/admin/help`), loaded once per language, reloaded after a failure, section requested on open. */
import { schemaReponseAide } from "@elpis/contracts";

import { isConsolePage } from "../../app/page";
import { activeLanguage, t } from "../../platform/i18n";
import type { SettingsContext, VueApi } from "./types";

/** Guide section (key `<!-- help: key -->`) opened from every page other than the chat. */
export const HELP_SECTIONS: Readonly<Record<string, string>> = {
  routines: "routines",
  agents: "agents",
  projects: "projects",
};

/** Key of the guide section matching the current screen; empty on the home page. */
export function helpKey(vue: string, editorOpen: boolean, inChat: boolean): string {
  if (vue !== "chat") return HELP_SECTIONS[vue] ?? "";
  if (editorOpen) return "editor";
  return inChat ? "chat" : "";
}

export function createHelp(vue: VueApi, ctx: SettingsContext) {
  const { ref } = vue;
  const showHelpModal = ref(false);
  const readmeContent = ref("");
  const isLoadingReadme = ref(false);
  const helpSection = ref("");
  /** Language of the guide on screen; empty as long as none is loaded. */
  let loaded = "";
  let pending: Promise<void> | null = null;

  async function load(): Promise<void> {
    const lang = activeLanguage.value;
    isLoadingReadme.value = true;
    const r = await ctx.http.request(
      isConsolePage() ? "/api/admin/help" : "/api/help/readme",
      {},
      { schema: schemaReponseAide },
    );
    const text = r.type === "ok" ? r.value.content : "";
    loaded = text && lang;
    readmeContent.value = text || t("settings:help.unavailable");
    isLoadingReadme.value = false;
    pending = null;
  }

  /** Opens help on the section with key or anchor `section`, else on the current screen's; a load in progress is awaited, not doubled. */
  async function openHelp(section?: unknown): Promise<void> {
    helpSection.value = typeof section === "string" ? section : (ctx.helpContext?.() ?? "");
    showHelpModal.value = true;
    if (loaded === activeLanguage.value) return;
    pending ??= load();
    await pending;
  }

  return { showHelpModal, readmeContent, isLoadingReadme, helpSection, openHelp };
}
