// SPDX-License-Identifier: MIT
/** apps/frontend/test/platform/i18n.test.ts — the interface language: French under the tests, a switch without reloading (lang, dir, cookie), the pseudo-language, an unknown code. */
import { LANGUAGE_COOKIE, LANGUAGES, PSEUDO_CLOSE, PSEUDO_OPEN } from "@elpis/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  activeLanguage,
  changeLanguage,
  languagesOffered,
  setAccountChoice,
  setLanguageConfig,
  startI18n,
  t,
} from "../../src/platform/i18n";

function forgetCookie(): void {
  document.cookie = `${LANGUAGE_COOKIE}=; Path=/; Max-Age=0`;
}

afterEach(async () => {
  setLanguageConfig(undefined);
  forgetCookie();
  localStorage.clear();
  await changeLanguage("fr");
});

describe("t()", () => {
  it("French under the tests, with its parameters", () => {
    expect(activeLanguage.value).toBe("fr");
    expect(t("settings:help.clip_play", { caption: "Agents" })).toBe("Lire la démonstration : Agents");
  });

  it("switches language in place: texts, <html lang dir>, the cookie", async () => {
    await changeLanguage("en");
    expect(t("settings:language.menu")).toBe("Language");
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
    expect(document.cookie).toContain(`${LANGUAGE_COOKIE}=en`);
  });

  it("a number with decimals is written as the language does", async () => {
    expect(t("common:crop.percent", { value: 33.3 })).toBe("33,3 %");
    await changeLanguage("en");
    expect(t("common:crop.percent", { value: 33.3 })).toBe("33.3%");
  });

  it("the pseudo-language marks every text and keeps the parameters", async () => {
    await changeLanguage("en-XA");
    const text = t("settings:help.clip_play", { caption: "Agents" });
    expect(text.startsWith(PSEUDO_OPEN) && text.endsWith(PSEUDO_CLOSE)).toBe(true);
    expect(text).toContain("Agents");
  });

  it("an unknown code changes nothing", async () => {
    await changeLanguage("xx");
    expect(activeLanguage.value).toBe("fr");
  });
});

describe("which language is shown", () => {
  // Before any account choice: the cookie is what `resolve` reads.
  it("a cookie that does not decode does not stop the language from being resolved", () => {
    document.cookie = `${LANGUAGE_COOKIE}=%E0%A4%A; Path=/`;
    expect(() => setLanguageConfig({ default_language: "fr", preview: false })).not.toThrow();
    expect(activeLanguage.value).toBe("fr");
  });

  it("at start-up: this browser's last language when the instance offers it, otherwise the instance's", async () => {
    localStorage.setItem("elpis.i18n", JSON.stringify({ default_language: "en", preview: false }));
    forgetCookie();
    await startI18n();
    expect(activeLanguage.value).toBe("en");
    document.cookie = `${LANGUAGE_COOKIE}=fr; Path=/`;
    await startI18n();
    expect(activeLanguage.value).toBe("fr");
    document.cookie = `${LANGUAGE_COOKIE}=en-XA; Path=/`;
    await startI18n();
    expect(activeLanguage.value).toBe("en");
  });

  it("the account's choice wins, an empty one follows the instance, a choice not offered is ignored", async () => {
    setLanguageConfig({ default_language: "fr", preview: false });
    setAccountChoice("en");
    await vi.waitFor(() => expect(activeLanguage.value).toBe("en"));
    setAccountChoice("");
    await vi.waitFor(() => expect(activeLanguage.value).toBe("fr"));
    expect(languagesOffered.value).toEqual(LANGUAGES.filter((l) => l.status === "stable"));
    setAccountChoice("en-XA");
    await Promise.resolve();
    expect(activeLanguage.value).toBe("fr");
    setAccountChoice("");
  });
});
