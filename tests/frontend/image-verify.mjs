// SPDX-License-Identifier: MIT
/** tests/frontend/image-verify.mjs — images in the browser, on the mocked routes of image-server.mjs: those of the model's tool and of an old conversation in the chat, then the Studio (gallery, creation, reuse) and the account's preferences. */
// Run: PERF_PORT=8934 node tests/frontend/image-server.mjs & PERF_PORT=8934 [SHOTS_DIR=…] node tests/frontend/image-verify.mjs
import fs from "node:fs";
import { BASE_URL, gotoApp, launch } from "../perf/lib/harness.mjs";
import { confirmDeletion, openStudio } from "./lib/studio.mjs";

const SHOTS = process.env.SHOTS_DIR;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const checks = [];
const ok = (name, cond, detail = "") => {
  checks.push(Boolean(cond));
  console.log(`  ${cond ? "✓" : "✗"} ${name}${cond || !detail ? "" : ` — ${detail}`}`);
};

const { browser, page, errors } = await launch({ reducedMotion: "reduce" });
page.setDefaultTimeout(15000);

const scenario = (state = {}) => page.request.post(`${BASE_URL}/__test/image`, { data: state });
const calls = async () => (await page.request.get(`${BASE_URL}/__test/calls`)).json();
const shot = (name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : null);
const textOf = async (locator) => (await locator.innerText()).trim();
/** Waits until `read` gives something true; false after five seconds. */
async function until(read) {
  for (let i = 0; i < 50; i++) {
    if (await read()) return true;
    await page.waitForTimeout(100);
  }
  return false;
}
const openChat = async () => {
  await page.evaluate(() => window.__racine().loadChat("img1"));
  await page.locator('[data-image-id="tool01"]').waitFor({ state: "attached" });
};
const composer = page.locator("#app textarea").first();
const cells = page.locator("[data-studio-cell]");
const description = page.locator("[data-studio-create-text]");
const bar = (name) => page.locator(`[data-studio-create-${name}]`);

try {
  console.log("Chat: no Images mode");
  await scenario();
  await gotoApp(page, "/");
  await composer.focus();
  await page.keyboard.press("Alt+i");
  await page.waitForTimeout(300);
  ok("Alt+I does nothing", (await page.locator("[data-image-bar]").count()) === 0 && (await composer.inputValue()) === "");
  await composer.fill("/ima");
  await page.waitForTimeout(300);
  ok("/image is not offered", !/\/image/.test(await page.locator("#app").innerText()));
  await composer.fill("");

  console.log("Chat: images of the model's tool");
  await scenario({ delay: 300 });
  await composer.fill("Dessine un mouton");
  await page.locator('#app button[aria-label="Envoyer le message"]').first().click();
  await page.locator("[data-image-progress]").first().waitFor({ state: "visible" });
  ok("tile during the computation", true);
  const grid = page.locator("[data-image-grid].is-tool .elpis-img-cell");
  await grid.first().waitFor({ state: "visible" });
  ok("image under the answer, tile gone", (await grid.count()) === 1 && (await until(async () => (await page.locator("[data-image-progress]").count()) === 0)));
  ok("turn sent without image settings", !("image_gen" in (await calls()).turns[0]));
  await shot("chat-tool");

  console.log("Chat: an old conversation");
  await scenario();
  await openChat();
  ok("request under the user's message", /16:9 · 1024×576 · ×2/.test(await textOf(page.locator("[data-image-request]").first())));
  await page.locator('[data-image-id="gone01"]').scrollIntoViewIfNeeded();
  ok("missing image shown as expired", await until(async () => (await page.locator('.elpis-img-frame:has-text("Expirée")').count()) === 1));
  const failure = page.locator('[data-image-error]:has-text("Délai dépassé")');
  ok("failed request told, without Retry", (await failure.count()) === 1 && (await failure.locator("button").count()) === 0);
  ok("description used can be unfolded", (await page.locator(".elpis-img-revised summary").count()) === 1);
  ok("no Variants button", (await page.locator('[data-image-grid] button:has-text("Variantes")').count()) === 0);

  const kept = page.locator('[data-image-id="keep01"]');
  const removeKept = async () => {
    await kept.scrollIntoViewIfNeeded();
    await kept.hover();
    await kept.locator('button[aria-label="Supprimer l’image"]').click();
  };
  await removeKept();
  ok("deletion shown at once", (await kept.locator('.elpis-img-frame:has-text("Supprimée")').count()) === 1);
  await page.locator('button:has-text("Annuler")').first().click();
  ok("Undo brings the image back", await until(async () => (await kept.locator("img").count()) === 1));
  await page.waitForTimeout(5300);
  ok("undone: nothing deleted", (await calls()).deletes.length === 0);
  await removeKept();
  await page.reload();
  ok("page reloaded before the delay: deletion sent", await until(async () => (await calls()).deletes.includes("keep01")));

  console.log("Chat: viewer");
  await scenario();
  await gotoApp(page, "/");
  await openChat();
  const viewer = page.locator("[data-image-viewer]");
  const count = page.locator(".elpis-img-viewer__count");
  await page.locator('[data-image-id="tool01"] .elpis-img-open').click();
  await viewer.waitFor({ state: "visible" });
  ok("opened as a dialog that holds the focus", await page.evaluate(() => document.activeElement.closest('[data-image-viewer][role="dialog"][aria-modal="true"]') !== null));
  ok("count 1 / 3", (await textOf(count)) === "1 / 3");
  await page.keyboard.press("ArrowRight");
  ok("→ next image", (await textOf(count)) === "2 / 3");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  ok("← goes round to the last", (await textOf(count)) === "3 / 3");
  await page.keyboard.press("Escape");
  ok("Escape closes it", await until(async () => (await viewer.count()) === 0));

  console.log("Chat to Studio");
  const tool01 = page.locator('[data-image-id="tool01"]');
  await tool01.hover();
  await tool01.locator('button[aria-label="Modifier l’image"]').click();
  await page.locator("[data-editor-stage] canvas").waitFor({ state: "visible" });
  ok("Edit opens the image in the Studio's editor, on the instruction", (await page.locator('[data-editor-tool="instruction"][aria-pressed="true"]').count()) === 1);
  await shot("editor-from-chat");
  await page.evaluate(() => window.__racine().closeStudio());

  console.log("Studio: gallery");
  await scenario();
  await openStudio(page);
  await cells.first().waitFor({ state: "visible" });
  ok("first page of 48", await until(async () => (await cells.count()) === 48));
  ok("total and images kept", (await textOf(page.locator("[data-studio-count]"))) === "60 / 50");
  await shot("studio");
  await page.locator("[data-studio-gallery] .overflow-y-auto").first().evaluate((el) => el.scrollTo(0, el.scrollHeight));
  ok("next page on scroll", await until(async () => (await cells.count()) === 60));
  const pages = (await calls()).gallery;
  ok("pages by date", pages.length === 2 && pages[1].before !== undefined);
  await page.locator('[data-studio-filter] button:has-text("Ce chat")').click();
  ok("this chat only", await until(async () => (await cells.count()) === 30));
  await cells.nth(1).locator("[data-studio-open]").click();
  await page.locator("[data-studio-delete]").click();
  ok("deletion asked in the shared window", (await confirmDeletion(page)) === "Supprimer cette image ?");
  ok("image deleted", await until(async () => (await cells.count()) === 29));
  await page.locator("[data-studio-preview]").click();
  await page.waitForTimeout(300);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  ok("Escape closes the full screen first", (await page.locator("[data-studio]").count()) === 1);
  await page.locator("[data-studio-conversation]").click();
  ok("the conversation opens in the chat", await until(async () => (await page.locator("[data-studio]").count()) === 0));

  console.log("Studio: creation");
  await scenario({ delay: 250 });
  await openStudio(page);
  await cells.first().waitFor({ state: "visible" });
  const waiting = page.locator("[data-studio-creating]");
  ok("nothing to create from an empty description", await bar("start").isDisabled());
  const pressed = () => page.locator("[data-studio-kind]").evaluateAll((all) => all.map((b) => [b.dataset.studioKind, b.getAttribute("aria-pressed"), getComputedStyle(b).backgroundColor !== "rgba(0, 0, 0, 0)"].join()).join(" "));
  await page.locator('[data-studio-kind="video"]').click();
  ok("video chosen, shown as such, with a duration", await until(async () => (await pressed()) === "image,false,false video,true,true") && (await bar("seconds").count()) === 1 && (await bar("count").count()) === 0, await pressed());
  await page.locator('[data-studio-kind="image"]').click();
  ok("back to images", await until(async () => (await pressed()) === "image,true,true video,false,false"), await pressed());
  ok("format of the account", /16:9/.test(await textOf(bar("format"))));
  await bar("format").click();
  const popover = page.locator('[data-studio-ratio="4:3"]');
  await popover.waitFor({ state: "visible" });
  const placed = await page.evaluate(() => {
    const menu = document.querySelector("[data-studio-create] .elpis-img-pop").getBoundingClientRect();
    const chip = document.querySelector("[data-studio-create-format]").getBoundingClientRect();
    const at = document.elementFromPoint(menu.left + menu.width / 2, menu.bottom - 6);
    return { above: menu.bottom <= chip.top, onTop: at?.closest(".elpis-img-pop") !== null, inside: menu.right <= innerWidth };
  });
  ok("formats over their button, in front of the gallery", placed.above && placed.onTop && placed.inside, JSON.stringify(placed));
  await shot("studio-formats");
  await popover.click();
  ok("format chosen, menu closed", /4:3/.test(await textOf(bar("format"))) && (await until(async () => (await popover.count()) === 0)));
  await bar("count").selectOption("2");
  await bar("enhance").click();
  ok("rewriting names the chat's model", /Enrichir · m1/.test(await textOf(bar("enhance"))));
  ok("choices kept for the account", await until(async () => (await calls()).settings.some((b) => b.image_prefs?.ratio === "4:3" && b.image_prefs.n === 2 && b.image_prefs.enhance)));
  await description.fill("Un phare au matin");
  await description.press("Enter");
  await waiting.first().waitFor({ state: "visible" });
  ok("the creation followed in the panel, with its description", (await waiting.count()) === 1 && /Un phare au matin/.test(await textOf(waiting)));
  ok("bar emptied at once, Create waits", (await description.inputValue()) === "" && (await bar("start").isDisabled()));
  await shot("studio-creating");
  ok("images created", await until(async () => (await waiting.count()) === 0 && (await cells.first().getAttribute("data-studio-cell")).startsWith("new")));
  const [asked] = (await calls()).creations;
  ok(
    "request of the bar",
    asked.prompt === "Un phare au matin" && asked.size === "1024x768" && asked.n === 2 && asked.enhance?.model === "m1",
    JSON.stringify(asked),
  );
  ok("first one shown, description emptied", (await page.locator("[data-studio-shown]").getAttribute("data-studio-shown")).startsWith("new") && (await description.inputValue()) === "");
  await page.locator("[data-studio-sent-prompt] summary").click();
  ok("prompt sent shown", /Enhanced: Un phare au matin/.test(await textOf(page.locator("[data-studio-sent-prompt]"))));
  await shot("studio-created");

  await scenario({ scenario: "error", delay: 50 });
  await page.locator("[data-studio-reuse]").click();
  ok("Reuse fills the bar", (await description.inputValue()) === "Un phare au matin");
  await bar("start").click();
  ok("failure told in the bar, text given back", await until(async () => (await bar("error").count()) === 1) && (await textOf(bar("error"))) === "Délai dépassé" && (await description.inputValue()) !== "");
  await scenario({ scenario: "refused" });
  await bar("start").click();
  ok("refusal told", await until(async () => /non autorisées/.test(await bar("error").innerText().catch(() => ""))));
  await scenario({ scenario: "slow", delay: 50 });
  await bar("start").click();
  await page.locator("[data-studio-creating-stop]").click();
  ok("stopped: request dropped, no message", await until(async () => (await calls()).dropped === 1) && (await bar("error").count()) === 0 && (await waiting.count()) === 0);

  await bar("recent").click();
  const recent = page.locator("[data-studio-recent-prompt]");
  await recent.first().waitFor({ state: "visible" });
  ok("recent prompts, the latest first", (await textOf(recent.first())) === "Un phare au matin" && (await recent.count()) === 12);
  await shot("studio-recent");
  await recent.nth(1).click();
  ok("a recent prompt fills the bar", (await description.inputValue()) === "Image 0");
  await bar("advanced").click();
  await bar("custom").click();
  ok("free dimensions in the advanced options", (await page.locator(".elpis-img-dims input").count()) === 2 && (await bar("seed").count()) === 1);
  await shot("studio-advanced");
  await page.keyboard.press("Escape");
  ok("Escape closes the options, the Studio stays", (await until(async () => (await page.locator(".elpis-img-dims").count()) === 0)) && (await page.locator("[data-studio]").count()) === 1);

  console.log("Studio: dark mode and narrow window");
  await page.evaluate(() => document.body.classList.add("elpis-app-dark", "elpis-dark-surface"));
  const surface = () => page.locator("[data-studio-create]").evaluate((el) => getComputedStyle(el).backgroundColor);
  ok("bar on a dark surface", await until(async () => /^rgba?\((\d|[1-5]\d), /.test(await surface())), await surface());
  await shot("studio-dark");
  await page.evaluate(() => document.body.classList.remove("elpis-app-dark", "elpis-dark-surface"));
  await page.setViewportSize({ width: 900, height: 700 });
  await page.waitForTimeout(300);
  const overflow = await page.locator("[data-studio-create]").evaluate((el) => el.scrollWidth - el.clientWidth);
  ok("bar within a narrow window", overflow <= 0, `${overflow} px`);
  await shot("studio-narrow");
  await page.setViewportSize({ width: 1440, height: 900 });

  console.log("Settings › Images");
  await scenario();
  await gotoApp(page, "/");
  await page.evaluate(() => window.__racine().openSettingsTab("features"));
  await page.locator("[data-feat-image]").waitFor({ state: "visible" });
  await page.locator('[data-sous-menu] [data-section="images"]').click();
  await page.locator("[data-feat-images]").waitFor({ state: "visible" });
  ok("images kept 37/50", /37\/50/.test(await textOf(page.locator("[data-pref-stored]"))));
  ok("format of the account ticked", (await page.locator('[data-pref-ratio] button[aria-pressed="true"][title="16:9"]').count()) === 1);
  await page.locator('[data-pref-ratio] button[title="3:2"]').click();
  ok("preference saved on its own", await until(async () => (await calls()).settings.some((b) => b.image_prefs?.ratio === "3:2")));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await openStudio(page);
  await bar("format").waitFor({ state: "visible" });
  ok("the Studio's bar follows Settings", await until(async () => /3:2/.test(await textOf(bar("format")))));
  await page.keyboard.press("Escape");
  ok("Escape closes the Studio", await until(async () => (await page.locator("[data-studio]").count()) === 0));

  ok("no page error", errors.length === 0, errors.slice(0, 5).join(" | "));
} finally {
  await browser.close();
}
const failed = checks.filter((c) => !c).length;
console.log(`${checks.length - failed}/${checks.length}`);
process.exit(failed ? 1 : 0);
