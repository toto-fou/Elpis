// SPDX-License-Identifier: MIT
/** tests/frontend/reel/projects-reel-verify.mjs — projects against the real TS core: creation, instructions (draft, save), first chat started in the project, new chat staying in it, move by the menu and undo, header link, deletion keeping the chats. */
// Run: ELPIS_NODE_MODULES=…/services/browser/node_modules node tests/frontend/reel/projects-reel-verify.mjs (ELPIS_SHOTS=dir: screenshots)
import {
  demarrerCoreReel,
  lancerNavigateur,
  contexteConnecte,
  attendreMontage,
  verifications,
  Client,
  apparait,
  disparait,
} from "../lib/core-reel.mjs";

const v = verifications("projects-reel");
const core = await demarrerCoreReel({ tokParS: 400, outilsEnProcessus: true });
const nav = await lancerNavigateur();
try {
  const api = new Client(core.urlMain);
  await api.req("POST", "/api/login-lite", core.comptes.user);
  const ctx = await contexteConnecte(nav, core.urlMain, core.comptes.user);
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message || e)));
  page.on("console", (m) => {
    if (/missing from the root|Vue warn/.test(m.text())) errors.push(m.text());
  });
  let n = 0;
  const shot = async (name) => {
    if (process.env.ELPIS_SHOTS) {
      await page.waitForTimeout(350);
      await page.screenshot({ path: `${process.env.ELPIS_SHOTS}/${++n}-${name}.png` });
    }
  };
  const projects = async () => (await api.req("GET", "/api/projects")).items;
  const chats = async () => (await api.req("GET", "/api/saved/chats")).items;
  const area = page.locator("[data-projects-page]");
  const prompt = async (text) => {
    const i = page.locator('[role="dialog"] input:visible').last();
    await i.fill(text);
    await i.press("Enter");
  };
  if (process.env.ELPIS_DARK)
    await api.req("PUT", "/api/settings", { dark_mode: true, dark_mode_auto: false });
  await page.goto(core.urlMain + "/");
  await attendreMontage(page);

  await page.locator("[data-menu-projects]").click();
  v.ok("empty list explains what a project is", await apparait(area.locator("[data-projects-empty]")));
  await shot("empty");
  await area.locator("[data-project-new]").click();
  await prompt("Elpis");
  v.ok("created project opens on its page", await apparait(area.locator("h2", { hasText: "Elpis" })));
  await area.locator('[data-project-tab="instructions"]').click();
  await area.locator("[data-project-instructions]").fill("Réponds en français, en une phrase.");
  await page.keyboard.press("Escape");
  await area.locator("[data-project]").first().click();
  await area.locator('[data-project-tab="instructions"]').click();
  v.ok(
    "unsaved instructions survive leaving the page",
    (await area.locator("[data-project-instructions]").inputValue()).startsWith("Réponds"),
  );
  await shot("instructions");
  await area.locator("[data-project-save]").click();
  v.ok(
    "save: button leaves, core holds the text",
    (await disparait(area.locator("[data-project-save]"))) &&
      (await projects())[0].instructions.startsWith("Réponds"),
  );
  const id = (await projects())[0].id;

  await area.locator("[data-project-chat]").click();
  v.ok(
    "new chat from the page: chip set to the project",
    await apparait(page.locator("[data-project-chip]", { hasText: "Elpis" })),
  );
  await shot("chip");
  await page.locator("[data-project-chip] button").first().click();
  await shot("chip-menu");
  await page.keyboard.press("Escape");
  await page.locator("textarea:visible").first().fill("Bonjour");
  await page.keyboard.press("Enter");
  v.ok(
    "sent: header shows the project",
    await apparait(page.locator("[data-chat-project]", { hasText: "Elpis" })),
  );
  v.ok(
    "core: the chat is in the project",
    (await chats()).some((c) => c.project_id === id),
  );
  await disparait(page.locator('button[title="Arrêter la génération"]'));
  v.ok(
    "sidebar row names the project",
    await apparait(page.locator("[data-row-project]", { hasText: "Elpis" })),
  );
  await shot("chat");
  await page.reload();
  await attendreMontage(page);
  v.ok(
    "reload: the open chat still shows its project",
    await apparait(page.locator("[data-chat-project]", { hasText: "Elpis" })),
  );
  await page.keyboard.press("Control+Shift+O");
  v.ok(
    "new chat from a project chat stays in it",
    await apparait(page.locator("[data-project-chip]", { hasText: "Elpis" })),
  );

  const other = (await chats()).find((c) => c.project_id === null);
  await page.locator(`[data-chat-id="${other.id}"]`).click({ button: "right" });
  await page.locator('[data-conv-action="move"]:visible').click();
  const fits = () =>
    page.locator("#custom-context-menu").evaluate((e) => {
      const r = e.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight;
    });
  v.ok("menu unfolded: inside the window", await fits());
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 520 });
  await page.locator(`[data-chat-id="${other.id}"]`).click({ button: "right" });
  // The same chat's menu reopens unfolded.
  await page.locator(`[data-conv-move="${id}"]:visible`).waitFor();
  v.ok("low window: menu unfolded inside it", await fits());
  await page.setViewportSize({ width: 1440, height: 900 });
  await shot("move-menu");
  await page.locator(`[data-conv-move="${id}"]:visible`).click();
  v.ok(
    "moved by the menu",
    (await apparait(page.locator(`[data-chat-id="${other.id}"] [data-row-project]`))) &&
      (await chats()).find((c) => c.id === other.id).project_id === id,
  );
  await page.locator(".elpis-toasts button", { hasText: "Annuler" }).last().click();
  v.ok("undo puts it back", await disparait(page.locator(`[data-chat-id="${other.id}"] [data-row-project]`)));

  await page.locator("[data-menu-projects]").click();
  await shot("list");
  await area.locator("[data-project]").first().click();
  v.ok("project page lists its chat", (await area.locator("[data-project-chat-row]").count()) === 1);
  await shot("project");
  const before = (await chats()).length;
  await area.locator("[data-project-delete]").click();
  await page.waitForTimeout(300);
  await shot("delete");
  await page
    .locator('[role="dialog"] button:visible, [role="alertdialog"] button:visible', { hasText: "Garder" })
    .click();
  v.ok(
    "deleted, chats kept",
    (await apparait(area.locator("[data-projects-empty]"))) &&
      (await chats()).length === before &&
      (await chats()).every((c) => c.project_id === null),
  );
  v.ok("no page error", errors.length === 0, errors.join(" | "));
} finally {
  await nav.close();
  await core.arreter();
}
process.exit(v.bilan());
