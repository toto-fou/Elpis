// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/skin-mockup.test.ts — the shipped skin preview mockup is read in the interface's language: every text of its page comes from the catalogue. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { translateMockup } from "../../src/features/settings/skin-mockup";
import { changeLanguage } from "../../src/platform/i18n";
import { unmarked } from "../i18n/pseudo";

const MOCKUP = readFileSync(
  join(import.meta.dirname, "../../../core/skills/appearance/assets/apercu.html"),
  "utf8",
);
const page = (html: string): Document => new DOMParser().parseFromString(html, "text/html");

afterEach(() => changeLanguage("fr"));

describe("skin preview mockup", () => {
  it("in French, then in English as shipped", async () => {
    const french = page(translateMockup(MOCKUP));
    expect(french.documentElement.lang).toBe("fr");
    expect(french.querySelector(".header")?.textContent).toBe("Nouvelle idée Aperçu");
    await changeLanguage("en");
    expect(translateMockup(MOCKUP)).toBe(MOCKUP);
  });

  it("no text of the page outside the catalogue but names and code", async () => {
    await changeLanguage("en-XA");
    const body = page(translateMockup(MOCKUP)).body;
    expect(unmarked(body, ["Elpis", "Routines", "Skills", "npm test", "function hello"])).toEqual([]);
  });

  it("an unknown text stays as it is, a text is never read as HTML", () => {
    expect(translateMockup('<b data-text="other">Autre</b>')).toBe('<b data-text="other">Autre</b>');
    expect(translateMockup('<b data-text="send">x</b><i>y</i>')).toBe(
      '<b data-text="send">Envoyer</b><i>y</i>',
    );
  });
});
