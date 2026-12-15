// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/language.test.ts — Settings › Language: the languages offered, the choice applied at once, a choice no longer offered read as the instance's, the account's language applied when its settings load. */
import * as Vue from "vue";
import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createLanguageSettings } from "../../src/features/settings/language";
import type { Persistence } from "../../src/features/settings/persistence";
import type { AppSettings } from "../../src/features/settings/types";
import { activeLanguage, changeLanguage, setLanguageConfig } from "../../src/platform/i18n";

/** Saving that answers `ok`, and remembers the keys asked and how to roll back. */
function saving(ok = true) {
  const calls: { keys: readonly string[]; rollback?: () => void }[] = [];
  const p = {
    persistKeys: (keys: readonly string[], opts: { rollback?: () => void } = {}) => {
      calls.push({ keys, rollback: opts.rollback });
      if (!ok) opts.rollback?.();
      return Promise.resolve(ok);
    },
  } as unknown as Persistence;
  return { p, calls };
}

afterEach(async () => {
  setLanguageConfig({ default_language: "fr", preview: false });
  await changeLanguage("fr");
});

describe("language setting", () => {
  it("only French offered: one language, the instance's", () => {
    setLanguageConfig({ default_language: "fr", preview: false });
    const l = createLanguageSettings(Vue, ref<AppSettings>({ ui_lang: "" }), saving().p);
    expect(l.severalLanguages.value).toBe(false);
    expect(l.chosenLanguage.value).toBe("fr");
  });

  it("a choice applies at once; one no longer offered reads as the instance's", async () => {
    setLanguageConfig({ default_language: "fr", preview: true });
    const settings = ref<AppSettings>({ ui_lang: "" });
    const l = createLanguageSettings(Vue, settings, saving().p);
    expect(l.languagesOffered.value.map((x) => x.code)).toEqual(["fr", "en"]);
    l.chooseLanguage("en");
    expect(settings.value.ui_lang).toBe("en");
    await vi.waitFor(() => expect(activeLanguage.value).toBe("en"));
    setLanguageConfig({ default_language: "fr", preview: false });
    expect(l.chosenLanguage.value).toBe("fr");
  });

  it("the account's language applies when its settings load", async () => {
    setLanguageConfig({ default_language: "fr", preview: true });
    const settings = ref<AppSettings>({});
    createLanguageSettings(Vue, settings, saving().p);
    settings.value = { ui_lang: "en" };
    await vi.waitFor(() => expect(activeLanguage.value).toBe("en"));
  });

  it("the console's menu saves the choice at once; a failed save puts the previous one back", async () => {
    setLanguageConfig({ default_language: "fr", preview: true });
    const settings = ref<AppSettings>({ ui_lang: "" });
    const ok = saving();
    expect(await createLanguageSettings(Vue, settings, ok.p).setLanguage("en")).toBe(true);
    expect(ok.calls.map((c) => c.keys)).toEqual([["ui_lang"]]);
    expect(settings.value.ui_lang).toBe("en");
    const failed = saving(false);
    expect(await createLanguageSettings(Vue, settings, failed.p).setLanguage("fr")).toBe(false);
    expect(settings.value.ui_lang).toBe("en");
  });
});
