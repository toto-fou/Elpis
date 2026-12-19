// SPDX-License-Identifier: MIT
/** tests/frontend/lib/studio.mjs — the Studio in the journeys: the way in (More, then Studio), a deletion confirmed in the shared window. */
export async function openStudio(page) {
  await page.locator("[data-menu-plus]:visible").first().click();
  await page.locator('[data-precharge="studio"]').click();
  await page.locator("[data-studio]").waitFor({ state: "visible" });
}

/** Confirms the deletion asked just before; gives the title of the window. */
export async function confirmDeletion(page) {
  const title = page.locator("#app-modal-title");
  await title.waitFor({ state: "visible" });
  const text = (await title.innerText()).trim();
  await page.locator('[aria-labelledby="app-modal-title"] button', { hasText: "Supprimer" }).click();
  await title.waitFor({ state: "detached" });
  return text;
}
