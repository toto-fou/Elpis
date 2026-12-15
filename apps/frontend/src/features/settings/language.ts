// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/language.ts — Settings › Language: the languages the instance offers, the account's choice applied at once and followed when the value changes (load, cancel, failed save), saved with the panel's other settings. */
import type { Ref } from "vue";

import { instanceLanguage, languagesOffered, setAccountChoice } from "../../platform/i18n";
import type { Persistence } from "./persistence";
import type { AppSettings, VueApi } from "./types";

export function createLanguageSettings(vue: VueApi, settings: Ref<AppSettings>, persistence: Persistence) {
  const { computed, watch } = vue;
  const severalLanguages = computed(() => languagesOffered.value.length > 1);
  /** The language shown as chosen: the saved choice when offered, otherwise the instance's (an account that never chose follows it). */
  const chosenLanguage = computed(() => {
    const c = settings.value.ui_lang ?? "";
    return languagesOffered.value.some((l) => l.code === c) ? c : instanceLanguage.value;
  });

  function chooseLanguage(code: string): void {
    settings.value.ui_lang = code;
  }

  /** The choice saved at once (the console's menu, which has no panel to save); a failed save puts the previous one back. */
  function setLanguage(code: string): Promise<boolean> {
    const before = settings.value.ui_lang;
    settings.value.ui_lang = code;
    return persistence.persistKeys(["ui_lang"], { rollback: () => (settings.value.ui_lang = before) });
  }

  // Before the account's settings are read, the browser's last language stays.
  watch(
    () => settings.value.ui_lang,
    (v) => {
      if (v !== undefined) setAccountChoice(v);
    },
  );

  return {
    languagesOffered,
    severalLanguages,
    chosenLanguage,
    chooseLanguage,
    setLanguage,
  };
}
