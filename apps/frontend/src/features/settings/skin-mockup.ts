// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/skin-mockup.ts — texts of the skin preview mockup (`assets/apercu.html` of the `appearance` skill, shipped in English), put in the interface's language. */
import { activeLanguage, t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { escapeHtml } from "../../utils/pure-utils";

/** By `data-text` of the mockup's elements. */
const TEXTS: ReadonlyMap<string, TextKey> = new Map([
  ["chat", "settings:skin_preview.mockup.chat"],
  ["recent", "settings:skin_preview.mockup.recent"],
  ["meeting", "settings:skin_preview.mockup.meeting"],
  ["plan", "settings:skin_preview.mockup.plan"],
  ["account", "settings:skin_preview.mockup.account"],
  ["title", "settings:skin_preview.mockup.title"],
  ["badge", "settings:skin_preview.preview"],
  ["applied", "settings:skins.applied"],
  ["question", "settings:skin_preview.mockup.question"],
  ["summary", "settings:skin_preview.mockup.summary"],
  ["done", "settings:skin_preview.mockup.done"],
  ["details", "settings:skin_preview.mockup.details"],
  ["updated", "settings:skin_preview.mockup.updated"],
  ["task", "settings:skin_preview.mockup.task"],
  ["state", "settings:skin_preview.mockup.state"],
  ["mockup", "settings:skin_preview.mockup.mockup"],
  ["finished", "settings:skin_preview.mockup.finished"],
  ["tests", "settings:skin_preview.mockup.tests"],
  ["ongoing", "settings:skin_preview.mockup.ongoing"],
  ["write", "settings:skin_preview.mockup.write"],
  ["attach", "settings:skin_preview.mockup.attach"],
  ["send", "settings:skin_preview.mockup.send"],
]);
const LABELLED = /(<([a-z0-9]+)[^<>]* data-text="([a-z]+)">)[^<]*(?=<\/\2>)/g;

export function translateMockup(html: string): string {
  return html
    .replace('<html lang="en">', () => `<html lang="${activeLanguage.value}">`)
    .replace(LABELLED, (whole: string, tag: string, _name: string, id: string) => {
      const key = TEXTS.get(id);
      return key ? tag + escapeHtml(t(key)) : whole;
    });
}
