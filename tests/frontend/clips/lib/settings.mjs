// SPDX-License-Identifier: MIT
/** tests/frontend/clips/lib/settings.mjs — Settings window opened on a page and a part, shared by the scenes of the settings, secrets, skills and templates */
import { atRest, parkPointer, quoted } from "./recording.mjs";

/** Settings window in the language of `t`. */
export function settingsWindow({ t }) {
  const gear = `button[title=${quoted(t("chat:page.sidebar.settings"))}]:visible`;
  const dialog = `[role="dialog"][aria-label=${quoted(t("settings:modal.title"))}]`;

  // Opens the window on a page of the rail and one of its parts, pointer out of the picture, window at rest.
  async function open(page, tab = "", part = "") {
    await page.locator(gear).first().click();
    const win = page.locator(dialog);
    await win.waitFor();
    if (tab)
      await win
        .getByRole("navigation", { name: t("settings:rail.sections") })
        .getByRole("button", { name: tab, exact: true })
        .click();
    if (part) await win.locator(`[data-sous-menu] [data-section="${part}"]`).click();
    await parkPointer(page);
    await atRest(page);
    return win;
  }

  return { gear, dialog, open };
}
