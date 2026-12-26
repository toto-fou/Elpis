// SPDX-License-Identifier: MIT
/** tests/frontend/reel/studio-video-reel-verify.mjs — videos of the Studio against the real TS core and a fake sd-server that gives a real WebM file: an imported image animated, the page reloaded during the job, the video played from the server, reused and deleted; then the console's test of the video engine. */
// Run: ELPIS_NODE_MODULES=…/services/browser/node_modules [ELPIS_CHROMIUM=…] [SHOTS_DIR=…] node tests/frontend/reel/studio-video-reel-verify.mjs
import fs from "node:fs";
import path from "node:path";
import { apparait, attendreMontage, contexteConnecte, demarrerCoreReel, lancerNavigateur, verifications } from "../lib/core-reel.mjs";
import { makePng, startFakeSdServer } from "../lib/fake-sd-server.mjs";
import { confirmDeletion, openStudio } from "../lib/studio.mjs";

const v = verifications("studio-video-reel");
const shots = process.env.SHOTS_DIR;
if (shots) fs.mkdirSync(shots, { recursive: true });

/** One second of a moving square, recorded by the browser. */
async function recordWebm(browser) {
  const page = await browser.newPage();
  const b64 = await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 192 });
    const g = canvas.getContext("2d");
    const recorder = new MediaRecorder(canvas.captureStream(24), { mimeType: "video/webm;codecs=vp8" });
    const parts = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    const stopped = new Promise((resolve) => (recorder.onstop = resolve));
    recorder.start();
    for (let i = 0; i < 24; i++) {
      g.fillStyle = "#1e3a8a";
      g.fillRect(0, 0, 320, 192);
      g.fillStyle = "#facc15";
      g.fillRect(10 + i * 10, 70, 50, 50);
      await new Promise((resolve) => setTimeout(resolve, 42));
    }
    recorder.stop();
    await stopped;
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
  });
  await page.close();
  return Buffer.from(b64, "base64");
}

const browser = await lancerNavigateur();
const images = await startFakeSdServer({ colors: [[30, 160, 80]] });
const videos = await startFakeSdServer({ video: await recordWebm(browser) });
const core = await demarrerCoreReel({
  configSup: {
    image: { enabled: true, provider: "sdcpp", url: images.url },
    video: { enabled: true, url: videos.url },
  },
});
try {
  const ctx = await contexteConnecte(browser, core.urlMain, core.comptes.user);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message || e)));
  page.on("console", (m) => m.type() === "error" && /Content Security Policy/.test(m.text()) && errors.push(m.text()));
  const shot = (name) => (shots ? page.screenshot({ path: path.join(shots, `video-${name}.png`) }) : null);
  const items = async () => (await (await ctx.request.get(`${core.urlMain}/api/images`)).json()).items;
  const bar = (name) => page.locator(`[data-studio-create-${name}]`);

  await page.goto(`${core.urlMain}/`);
  await attendreMontage(page);
  await openStudio(page);
  v.ok("image or video offered", await apparait(page.locator('[data-studio-kind="video"]')));
  await page.locator('[data-studio] input[type="file"]').setInputFiles({
    name: "source.png",
    mimeType: "image/png",
    buffer: makePng(600, 400, (x) => (x < 300 ? [200, 40, 40] : [40, 60, 200])),
  });
  await page.locator("[data-studio-animate]").click();
  v.ok("Animate: the image starts the video", (await bar("start-image").count()) === 1 && (await bar("format").count()) === 0);
  await shot("1-bar");
  await bar("seconds").selectOption("3");
  await bar("text").fill("la caméra avance");
  const release = videos.hold();
  await bar("start").click();
  v.ok("creation followed in the panel with the time taken", await apparait(page.locator("[data-studio-creating-time]")));
  v.ok("bar emptied: text and start image", (await bar("text").inputValue()) === "" && (await bar("start-image").count()) === 0);
  await shot("2-creating");

  await page.reload();
  await attendreMontage(page);
  await openStudio(page);
  const line = page.locator('[data-studio-running="video"]');
  v.ok("job found again after a reload, on a line of the panel", await apparait(line));
  await line.click();
  v.ok("its line opens it", await apparait(page.locator('[data-studio-creating="video"]')));
  const [sent] = videos.state.requests;
  v.ok(
    "engine asked for three seconds, at the image's format, from the image",
    sent.video_frames === 73 && sent.fps === 24 && sent.width === 768 && sent.height === 512 && /^data:image\/png/.test(sent.init_image),
    JSON.stringify({ ...sent, init_image: sent.init_image?.slice(0, 24) }),
  );
  release();
  v.ok("video in the gallery", await apparait(page.locator("[data-studio-video-badge]")));
  const [film, source] = await items();
  v.ok(
    "video stored, linked to its image",
    film.mime === "video/webm" && film.start_image === source.id && film.prompt === "la caméra avance" && film.seconds > 3,
    JSON.stringify(film),
  );
  const player = page.locator("[data-studio-player]");
  await player.waitFor({ state: "visible" });
  const played = await player.evaluate(async (video) => {
    video.muted = true;
    await video.play();
    for (let i = 0; i < 40 && video.currentTime < 0.3; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    const at = video.currentTime;
    video.pause();
    return { at, width: video.videoWidth };
  });
  v.ok("video plays from the server", played.at >= 0.3 && played.width === 320, JSON.stringify(played));
  const still = page.locator("[data-studio-video-badge]").locator("xpath=..").locator("video");
  v.ok(
    "gallery shows its first image",
    await still.evaluate(async (video) => {
      for (let i = 0; i < 40 && video.readyState < 2; i++) await new Promise((resolve) => setTimeout(resolve, 100));
      return video.readyState >= 2;
    }),
  );
  await shot("3-video");
  await page.locator("[data-studio-reuse]").click();
  v.ok(
    "Reuse brings back the text, the duration and the start image",
    (await bar("text").inputValue()) === "la caméra avance" && (await bar("seconds").inputValue()) === "3" && (await bar("start-image").count()) === 1,
  );

  const hold = videos.hold();
  const before = videos.state.requests.length;
  await bar("start").click();
  await page.locator("[data-studio-creating]").waitFor({ state: "visible" });
  for (let i = 0; i < 50 && videos.state.requests.length === before; i++) await page.waitForTimeout(100);
  await page.locator("[data-studio-creating-stop]").click();
  for (let i = 0; i < 50 && videos.state.cancelled.length === 0; i++) await page.waitForTimeout(100);
  v.ok("stopped: the engine's job is cancelled", videos.state.cancelled.length === 1);
  hold();
  v.ok("stopped: nothing left running, nothing stored, text given back", (await page.locator("[data-studio-creating], [data-studio-running]").count()) === 0 && (await items()).length === 2 && (await bar("text").inputValue()) === "la caméra avance");

  await page.locator("[data-studio-delete]").click();
  v.ok("deletion of a video asked", (await confirmDeletion(page)) === "Supprimer cette vidéo ?");
  await page.locator("[data-studio-video-badge]").waitFor({ state: "detached" });
  v.ok("video deleted, its image kept", (await items()).map((it) => it.id).join() === source.id);
  v.ok("no page error, nothing refused by the security policy", errors.length === 0, errors.join(" | "));

  const admin = await contexteConnecte(browser, core.urlAdmin, core.comptes.admin);
  const test = async (url) => {
    const r = await admin.request.post(`${core.urlAdmin}/api/admin/video/test`, { data: { url }, headers: { origin: core.urlAdmin } });
    return r.json();
  };
  v.ok("console: video engine accepted", (await test(videos.url)).ok === true);
  const refused = await test(images.url);
  v.ok("console: an image engine is refused", refused.ok === false && /modèle vidéo/.test(refused.error), JSON.stringify(refused));
} finally {
  await browser.close();
  await core.arreter();
  await images.stop();
  await videos.stop();
}
process.exit(v.bilan());
