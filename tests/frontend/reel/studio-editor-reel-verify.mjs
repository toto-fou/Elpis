// SPDX-License-Identifier: MIT
/** tests/frontend/reel/studio-editor-reel-verify.mjs — the Studio's editing space against the real TS core and a fake sd-server: import, crop with the mouse, undo and redo, saved version, zone edit (mask sent, variants shown large, one kept), stop, instruction rewritten by the main model, back to the gallery. */
// Run: ELPIS_NODE_MODULES=…/services/browser/node_modules [ELPIS_CHROMIUM=…] [SHOTS_DIR=…] node tests/frontend/reel/studio-editor-reel-verify.mjs
import fs from "node:fs";
import path from "node:path";
import { apparait, attendreMontage, contexteConnecte, demarrerCoreReel, lancerNavigateur, verifications } from "../lib/core-reel.mjs";
import { makePng, startFakeSdServer } from "../lib/fake-sd-server.mjs";
import { openStudio } from "../lib/studio.mjs";

const RED = [200, 40, 40];
const BLUE = [40, 60, 200];
const GREEN = [30, 160, 80];
const YELLOW = [230, 200, 40];
const v = verifications("studio-editor-reel");
const shots = process.env.SHOTS_DIR;
if (shots) fs.mkdirSync(shots, { recursive: true });

const engine = await startFakeSdServer({ colors: [GREEN, YELLOW] });
const core = await demarrerCoreReel({ configSup: { image: { enabled: true, provider: "sdcpp", url: engine.url } } });
const browser = await lancerNavigateur();
try {
  const ctx = await contexteConnecte(browser, core.urlMain, core.comptes.user);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message || e)));
  const shot = (name) => (shots ? page.screenshot({ path: path.join(shots, `editor-${name}.png`) }) : null);
  const api = async (url) => {
    const r = await ctx.request.get(core.urlMain + url);
    return r.ok() ? r.json() : { status: r.status() };
  };
  const tool = (name) => page.locator(`[data-editor-tool="${name}"]`).click();
  /** Mouse drag inside `box`, from and to as fractions of its size. */
  const drag = async (box, from, to) => {
    const at = ([x, y]) => [box.x + box.width * x, box.y + box.height * y];
    await page.mouse.move(...at(from));
    await page.mouse.down();
    await page.mouse.move(...at(to), { steps: 8 });
    await page.mouse.up();
  };
  /** Colour drawn by the scene at a fraction of its canvas. */
  const sceneColor = (x, y) =>
    page.evaluate(
      ([fx, fy]) => {
        const c = document.querySelector("[data-editor-stage] canvas");
        return [...c.getContext("2d").getImageData(Math.floor(c.width * fx), Math.floor(c.height * fy), 1, 1).data].slice(0, 3);
      },
      [x, y],
    );
  const near = (a, b) => a.every((n, i) => Math.abs(n - b[i]) <= 3);
  const sceneTurns = async (color) => {
    for (let i = 0; i < 50; i++) {
      if (near(await sceneColor(0.5, 0.5), color)) return true;
      await page.waitForTimeout(100);
    }
    return false;
  };

  const speak = engine.silence();
  await page.goto(core.urlMain + "/");
  await attendreMontage(page);
  await openStudio(page);
  v.ok("creation bar shown before the engine answers", await apparait(page.locator("[data-studio-create]"), 1500));
  v.ok("empty Studio, over its creation bar", await apparait(page.locator("[data-studio-empty]")));
  speak();

  const source = makePng(512, 384, (x) => (x < 256 ? RED : BLUE));
  await page.locator('[data-studio] input[type="file"]').setInputFiles({ name: "halves.png", mimeType: "image/png", buffer: source });
  v.ok("imported image listed", await apparait(page.locator("[data-studio-cell]")));
  const original = (await api("/api/images")).items[0];
  v.ok("import stored as such", original.source === "imported" && original.width === 512 && original.height === 384, JSON.stringify(original));
  const toast = page.locator(".elpis-toasts > *").first();
  await toast.waitFor({ state: "visible" });
  const [toasts, bar] = [await page.locator(".elpis-toasts").boundingBox(), await page.locator("[data-studio-create]").boundingBox()];
  v.ok("notifications over the creation bar, its button in reach", toasts.y + toasts.height <= bar.y, JSON.stringify({ toasts, bar }));
  await shot("1-gallery");

  await page.locator("[data-studio-edit]").click();
  v.ok("editing space opens from the panel", await apparait(page.locator("[data-editor-stage] canvas")));
  v.ok("scene draws the image", (await sceneTurns(BLUE)) && near(await sceneColor(0.25, 0.5), RED));
  v.ok(
    "engine tools offered",
    (await page.locator('[data-editor-tool="instruction"]').count()) === 1 && (await page.locator('[data-editor-tool="zone"]').count()) === 1,
  );

  const stage = await page.locator("[data-editor-stage]").boundingBox();
  await drag(stage, [0.998, 0.5], [0.5, 0.5]);
  await shot("2-crop");
  await page.locator("[data-editor-apply]").click();
  v.ok("crop listed among the changes", (await page.locator("[data-editor-changes] li").count()) === 1);
  v.ok("cropped scene keeps the left half only", (await sceneTurns(RED)) && near(await sceneColor(0.95, 0.5), RED));
  await page.keyboard.press("Control+z");
  v.ok("Ctrl+Z brings the whole image back", await sceneTurns(BLUE));
  await page.keyboard.press("Control+Shift+Z");
  v.ok("Ctrl+Shift+Z crops again", await sceneTurns(RED));
  await page.keyboard.press("Control+Shift+O");
  await page.locator("[data-studio]").waitFor({ state: "hidden" });
  v.ok("a new chat hides the editing space without a question", (await page.locator("#app-modal-title").count()) === 0);
  await openStudio(page);
  v.ok(
    "the crop not saved is found again",
    (await sceneTurns(RED)) && (await page.locator("[data-editor-changes] li").count()) === 1,
  );
  await page.locator("[data-editor-save]").click();
  v.ok("version saved", await apparait(page.locator("[data-editor-notice]")));
  let saved = await api(`/api/images/${original.id}/versions`);
  const cropped = saved.versions[0];
  v.ok(
    "server keeps the original and the cropped version",
    saved.original.width === 512 && saved.versions.length === 1 && Math.abs(cropped.width - 256) <= 6 && cropped.height === 384,
    JSON.stringify(saved),
  );

  await tool("zone");
  await page.locator('[data-zone-mode="rectangle"]').click();
  v.ok("no edit without a zone", await page.locator("[data-editor-ai-create]").isDisabled());
  const layer = await page.locator("[data-zone-layer]").boundingBox();
  await drag(layer, [0.25, 0.25], [0.6, 0.6]);
  await page.locator("[data-editor-ai-text]").fill("A stone fountain");
  await page.locator('[data-variant-count="2"]').click();
  await shot("3-zone");
  await page.locator("[data-editor-ai-create]").click();
  v.ok("two variants offered", (await apparait(page.locator('[data-variant="1"]'), 20000)) && (await page.locator("[data-variant]").count()) === 2);
  const sent = engine.state.requests[0];
  v.ok(
    "engine asked with the image, the reference, the mask and the text",
    sent.prompt === "A stone fountain" && sent.batch_count === 2 && sent.strength === 0.95 && !!sent.init_image && sent.ref_images?.length === 1 && !!sent.mask_image,
    JSON.stringify(Object.keys(sent)),
  );
  v.ok("size asked on the engine's step", sent.width % 64 === 0 && sent.height === 384, `${sent.width}x${sent.height}`);
  const mask = await page.evaluate(async (url) => {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const at = (x, y) => g.getImageData(Math.floor(c.width * x), Math.floor(c.height * y), 1, 1).data[0];
    return { size: [c.width, c.height], inside: at(0.42, 0.42), left: at(0.1, 0.42), below: at(0.42, 0.85), corner: at(0.95, 0.05) };
  }, sent.mask_image);
  v.ok(
    "mask: white inside the drawn zone, black outside, at the size asked",
    mask.inside === 255 && mask.left === 0 && mask.below === 0 && mask.corner === 0 && mask.size[0] === sent.width && mask.size[1] === sent.height,
    JSON.stringify(mask),
  );
  v.ok("first variant shown large", await sceneTurns(GREEN));
  await page.locator('[data-variant="1"]').click();
  v.ok("picked variant replaces it in the scene", await sceneTurns(YELLOW));
  await shot("4-variant");
  await page.locator("[data-editor-compare]").click();
  v.ok("Compare shows the starting image", await sceneTurns(RED));
  await page.locator("[data-editor-compare]").click();
  v.ok("variants are not versions yet", (await api("/api/images")).total === 2);

  await page.locator("[data-editor-ai-keep]").click();
  v.ok("kept variant announced", await apparait(page.locator("[data-editor-notice]")));
  v.ok("kept variant is the image being edited", await sceneTurns(YELLOW));
  await page.waitForFunction(() => !document.querySelector("[data-editor-ai-results]"));
  saved = await api(`/api/images/${original.id}/versions`);
  v.ok("server has two versions, the other variant gone", saved.versions.length === 2 && (await api("/api/images")).total === 3, JSON.stringify(saved.versions.map((x) => x.id)));

  const release = engine.hold();
  await tool("instruction");
  await page.locator("[data-editor-ai-text]").fill("String lights above the square");
  await page.locator("[data-editor-ai-create]").click();
  v.ok("waiting shown", await apparait(page.locator("[data-editor-ai-status]")));
  for (let i = 0; i < 100 && engine.state.requests.length < 2; i++) await page.waitForTimeout(50);
  v.ok("instruction alone sends no mask", !engine.state.requests[1]?.mask_image && engine.state.requests[1]?.ref_images?.length === 1);
  await page.locator("[data-editor-ai-stop]").click();
  for (let i = 0; i < 100 && !engine.state.cancelled.length; i++) await page.waitForTimeout(50);
  release();
  v.ok("Stop cancels the job on the engine", engine.state.cancelled[0] === "job-2", JSON.stringify(engine.state.cancelled));
  v.ok("Create offered again", await apparait(page.locator("[data-editor-ai-create]")));

  const asked = core.llm.completions().length;
  core.llm.scripter("Hang string lights above the two coloured halves, keep everything else.");
  await page.locator("[data-editor-ai-enhance]").click();
  await page.locator("[data-editor-ai-text]").fill("des guirlandes");
  await page.locator("[data-editor-ai-create]").click();
  v.ok("instruction used shown under the variants", await apparait(page.locator("[data-editor-ai-used]")));
  const rewriting = JSON.stringify(core.llm.completions().slice(asked));
  v.ok("main model reads the zone edit kept before, then the change", rewriting.includes("A stone fountain") && rewriting.includes("des guirlandes"), rewriting.slice(0, 400));
  v.ok("engine gets the rewritten instruction", engine.state.requests.at(-1)?.prompt.startsWith("Hang string lights"), engine.state.requests.at(-1)?.prompt);
  await shot("6-enhanced");
  await page.locator("[data-editor-ai-keep]").click();
  await page.waitForFunction(() => !document.querySelector("[data-editor-ai-results]"));

  await page.keyboard.press("Escape");
  v.ok("Escape goes back to the gallery", await apparait(page.locator("[data-studio-gallery]")));
  v.ok("panel lists the original and its versions", await apparait(page.locator("[data-studio-version]").nth(2)));
  await shot("5-versions");
  await page.keyboard.press("Escape");
  await page.locator("[data-studio]").waitFor({ state: "hidden" });
  v.ok("a second Escape goes back to the chat", (await page.locator("[data-studio]").count()) === 0);
  v.ok("no JS error", errors.length === 0, errors.join(" | "));
} finally {
  await browser.close();
  await core.arreter();
  await engine.stop();
}
process.exit(v.bilan());
