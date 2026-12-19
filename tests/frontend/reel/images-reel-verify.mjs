// SPDX-License-Identifier: MIT
/** tests/frontend/reel/images-reel-verify.mjs — the Studio against the real TS core and a fake OpenAI-compatible engine: images of the account listed, one deleted, one created (waiting cell, request received, stop, image stored without a conversation), prompt reused. */
// Run: ELPIS_NODE_MODULES=…/services/browser/node_modules [ELPIS_CHROMIUM=…] node tests/frontend/reel/images-reel-verify.mjs
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { attendreMontage, contexteConnecte, demarrerCoreReel, lancerNavigateur, verifications } from "../lib/core-reel.mjs";
import { startFakeImages } from "../lib/fake-images.mjs";
import { confirmDeletion, openStudio } from "../lib/studio.mjs";

const v = verifications("images-reel");
const engine = await startFakeImages();
const core = await demarrerCoreReel({
  configSup: { image: { enabled: true, provider: "openai", url: engine.url, model: "m" } },
});
const browser = await lancerNavigateur();
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

/** Three images already stored for the account, files included. */
function storeImages() {
  const db = new DatabaseSync(path.join(core.dossier, "racine/user_db/app.db"));
  const uid = db.prepare("SELECT id FROM users WHERE username=?").get(core.comptes.user.username).id;
  const insert = db.prepare(
    "INSERT INTO generated_images(id,user_id,chat_id,prompt,params_json,model,mime,width,height,bytes,rel_path,thumb_rel_path,created_at) VALUES(?,?,NULL,?,'{}','m','image/png',512,512,10,?,'',?)",
  );
  const folder = path.join(core.dossier, "racine/user_db/generated_images");
  fs.mkdirSync(folder, { recursive: true });
  ["a", "b", "c"].forEach((letter, i) => {
    const id = letter.repeat(32);
    insert.run(id, uid, `Image ${i + 1}`, `${id}.png`, 1700000000 + i);
    fs.writeFileSync(path.join(folder, `${id}.png`), PNG);
  });
  db.close();
}

try {
  storeImages();
  const ctx = await contexteConnecte(browser, core.urlMain, core.comptes.user);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message || e)));
  const gallery = async () => {
    const r = await ctx.request.get(core.urlMain + "/api/images");
    return r.ok() ? r.json() : { total: -1, items: [] };
  };
  const cells = page.locator("[data-studio-cell]");

  await page.goto(core.urlMain + "/");
  await attendreMontage(page);
  await openStudio(page);
  await cells.first().waitFor({ state: "visible" });
  v.ok("Studio opened as a page", (await page.locator('[data-studio][role="region"]').count()) === 1);
  v.ok("three images listed", (await cells.count()) === 3 && (await gallery()).total === 3);

  await cells.first().hover();
  await cells.first().locator("[data-studio-menu-button]").click();
  await page.locator("[data-studio-menu]").waitFor({ state: "visible" });
  const menu = await page.evaluate(() => {
    const box = document.querySelector("[data-studio-menu]").getBoundingClientRect();
    const studio = document.querySelector("[data-studio]").getBoundingClientRect();
    const seen = document.elementFromPoint(box.left + 4, box.top + box.height / 2)?.closest("[data-studio-menu]") !== null;
    return { left: box.left, studio: studio.left, seen };
  });
  v.ok("menu of the first image inside the Studio, not under the sidebar", menu.left >= menu.studio && menu.seen, JSON.stringify(menu));
  if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, "images-tile-menu.png") });
  await page.keyboard.press("Escape");

  await cells.nth(1).locator("[data-studio-open]").click();
  const deletion = page.waitForResponse((r) => /\/api\/images\/[a-f0-9]{32}$/.test(r.url()) && r.request().method() === "DELETE");
  await cells.nth(1).hover();
  await cells.nth(1).locator("[data-studio-menu-button]").click();
  await page.locator('[data-menu-action="delete"]').click();
  v.ok("deletion from the menu asked in the shared window", (await confirmDeletion(page)) === "Supprimer cette image ?");
  v.ok("deletion accepted", (await deletion).ok());
  await page.waitForFunction(() => document.querySelectorAll("[data-studio-cell]").length === 2);
  v.ok("focus on the open image once its neighbour is gone", await page.waitForFunction(() => document.activeElement?.matches("[data-studio-open][aria-current]"), null, { timeout: 3000 }).then(() => true, () => false));
  v.ok("image deleted on the server", (await gallery()).total === 2);

  const text = page.locator("[data-studio-create-text]");
  const waiting = page.locator("[data-studio-creating]");
  let release = engine.hold();
  await text.fill("Un phare sous l’orage");
  await text.press("Enter");
  await waiting.first().waitFor({ state: "visible" });
  v.ok("creation followed in the panel, not among the images", (await waiting.count()) === 1 && (await cells.count()) === 2);
  v.ok("bar emptied at once", (await text.inputValue()) === "");
  if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, "images-creating.png") });
  await cells.first().locator("[data-studio-open]").click();
  const line = page.locator('[data-studio-running="image"]');
  v.ok("another image opened: the creation stays on a line", (await line.count()) === 1 && (await waiting.count()) === 0);
  if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, "images-creating-line.png") });
  await line.click();
  await waiting.waitFor({ state: "visible" });
  await engine.received(1);
  v.ok("engine asked for the description", /phare/.test(engine.requests[0].prompt ?? ""));
  release();
  await page.waitForFunction(() => document.querySelectorAll("[data-studio-cell]").length === 3);
  v.ok("image in the gallery, creation over", (await waiting.count()) === 0);
  const [created] = (await gallery()).items;
  v.ok(
    "image stored without a conversation",
    created.prompt === "Un phare sous l’orage" && created.chat_id === null && created.source === "generated",
    JSON.stringify(created),
  );
  v.ok("new image shown in the panel", (await page.locator("[data-studio-shown]").getAttribute("data-studio-shown")) === created.id);

  await page.locator("[data-studio-reuse]").click();
  v.ok("prompt put back in the bar", (await text.inputValue()) === "Un phare sous l’orage");
  release = engine.hold();
  await page.locator("[data-studio-create-start]").click();
  await engine.received(2);
  await page.locator("[data-studio-creating-stop]").click();
  await waiting.waitFor({ state: "detached" });
  v.ok("stopped: the engine's request is dropped", await engine.abandoned());
  release();
  v.ok("stopped: text given back, no message", (await text.inputValue()) !== "" && (await page.locator("[data-studio-create-error]").count()) === 0);
  v.ok("stopped: nothing stored", (await gallery()).total === 3);

  await page.keyboard.press("Escape");
  await page.locator("[data-studio]").waitFor({ state: "detached" });
  v.ok("Escape closes the Studio", (await page.locator("[data-studio]").count()) === 0);
  v.ok("no page error", errors.length === 0, errors.join(" | "));
} finally {
  await browser.close();
  await core.arreter();
  await engine.stop();
}
process.exit(v.bilan());
