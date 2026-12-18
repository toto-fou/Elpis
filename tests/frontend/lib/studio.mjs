// SPDX-License-Identifier: MIT
/** tests/frontend/lib/studio.mjs — the way into the Studio of the journeys: More, then Studio. */
export async function openStudio(page) {
  await page.locator("[data-menu-plus]:visible").first().click();
  await page.locator('[data-precharge="studio"]').click();
  await page.locator("[data-studio]").waitFor({ state: "visible" });
}
