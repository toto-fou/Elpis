// SPDX-License-Identifier: MIT
/** tools/demo/record.mts — records a scene in a language: isolated instance, Chromium in an Xvfb screen, lossless ffmpeg capture, then MP4, GIF and PNG. */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { chromium, type Page } from "playwright-core";

import { CURSOR_SCRIPT, moveTo, pause } from "./cursor.mts";
import { MODEL, type SceneModule } from "./engine.mts";
import { ACCOUNT, MAIN_URL, ROOT, startInstance } from "./instance.mts";
import { readLanguage } from "./language.mts";

const WIDTH = 1440;
const HEIGHT = 900;
const DISPLAY = ":97";
const GIF_WIDTH = 1200;
// 25 fps: an exact GIF delay of 4 cs (browsers slow down below 2 cs).
const GIF_FPS = 25;
const SPEED = 1.3;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { lang: { type: "string", default: "en" } },
});
const lang = readLanguage(values.lang);
const sceneName = positionals[0] ?? "presentation";
const name = `${sceneName}.${lang}`;
const sceneFile = path.join(import.meta.dirname, "scenes", `${sceneName}.mts`);
const OUT = path.join(import.meta.dirname, "out");

function run(argv: string[]): Promise<void> {
  return new Promise((ok, fail) => {
    const p = spawn(argv[0]!, argv.slice(1), { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d: Buffer) => (err = (err + d.toString()).slice(-2000)));
    p.on("exit", (c) => (c === 0 ? ok() : fail(new Error(`${argv[0]} ${c}\n${err}`))));
  });
}

async function waitForFile(f: string, timeout = 10_000): Promise<void> {
  const end = Date.now() + timeout;
  while (!existsSync(f)) {
    if (Date.now() > end) throw new Error(`${f} is missing`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** Lossless capture of the Xvfb screen; “q” on its standard input ends it cleanly. */
function capture(raw: string): ChildProcess {
  const input = ["-f", "x11grab", "-draw_mouse", "0", "-video_size", `${WIDTH}x${HEIGHT}`];
  const source = ["-framerate", "30", "-i", `${DISPLAY}.0+0,0`];
  const codec = ["-c:v", "libx264rgb", "-crf", "0", "-preset", "ultrafast"];
  return spawn("ffmpeg", ["-y", "-loglevel", "error", ...input, ...source, ...codec, raw], {
    stdio: ["pipe", "ignore", "inherit"],
  });
}

async function encode(raw: string): Promise<void> {
  const mp4 = path.join(OUT, `${name}.mp4`);
  const gif = path.join(OUT, `${name}.gif`);
  const palette = path.join(OUT, `${name}-palette.png`);
  const speed = `setpts=PTS/${SPEED}`;
  const h264 = ["-c:v", "libx264", "-crf", "20", "-preset", "slow", "-pix_fmt", "yuv420p"];
  await run(["ffmpeg", "-y", "-i", raw, "-vf", speed, ...h264, "-movflags", "+faststart", mp4]);
  // Two passes (palette, then encoding): in a single one, split keeps every frame in memory.
  const frames = `${speed},fps=${GIF_FPS},scale=${GIF_WIDTH}:-1:flags=lanczos`;
  const colors = `${frames},palettegen=max_colors=256:stats_mode=diff`;
  await run(["ffmpeg", "-y", "-i", raw, "-vf", colors, palette]);
  const dither = `${frames}[v];[v][1:v]paletteuse=dither=sierra2_4a:diff_mode=rectangle`;
  await run(["ffmpeg", "-y", "-i", raw, "-i", palette, "-lavfi", dither, gif]);
  for (const f of [mp4, gif]) console.log(`${f}  ${(statSync(f).size / 1e6).toFixed(1)} MB`);
}

/** Chromium as an application window in the Xvfb screen; the capture covers the scene alone. */
async function film(scene: ReturnType<SceneModule["scene"]>, raw: string): Promise<void> {
  // Application window (--app): no tabs, no address bar; throwaway profile under .instance/.
  const ctx = await chromium.launchPersistentContext(path.join(ROOT, "chromium"), {
    headless: false,
    viewport: null,
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "WAYLAND_DISPLAY")),
      DISPLAY,
    },
    args: [
      "--ozone-platform=x11",
      `--app=${MAIN_URL}/`,
      `--window-size=${WIDTH},${HEIGHT}`,
      "--window-position=0,0",
      "--force-device-scale-factor=1",
      "--hide-scrollbars",
      "--disable-features=Translate,TranslateUI",
    ],
  });
  try {
    await ctx.addInitScript(CURSOR_SCRIPT);
    const r = await ctx.request.post(`${MAIN_URL}/api/login-lite`, { data: ACCOUNT });
    if (!r.ok()) throw new Error(`sign-in: ${r.status()}`);
    const page: Page = ctx.pages()[0] ?? (await ctx.newPage());
    await page.goto(`${MAIN_URL}/`);
    const size = await page.evaluate(() => [innerWidth, innerHeight]);
    if (size[0] !== WIDTH || size[1] !== HEIGHT)
      throw new Error(`window ${size.join("x")}, expected ${WIDTH}x${HEIGHT}`);
    // The model list is sometimes empty on the first load: the page is loaded again.
    for (let trial = 0; ; trial++) {
      await page.locator("textarea").first().waitFor();
      try {
        await page.locator(`button[title='${MODEL}']`).waitFor({ timeout: 10_000 });
        break;
      } catch (e) {
        if (trial >= 2) throw e;
        await page.reload();
      }
    }
    await scene.before?.(page);
    await moveTo(page, 980, 640);
    await pause(page, 1500);
    const ffmpeg = capture(raw);
    const done = new Promise((ok) => ffmpeg.on("exit", ok));
    try {
      await pause(page, 1200);
      await scene.play(page);
      ffmpeg.stdin!.end("q");
    } catch (e) {
      ffmpeg.kill("SIGKILL");
      await page.screenshot({ path: path.join(OUT, `${name}-failed.png`) });
      throw e;
    }
    await done;
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  } finally {
    await ctx.close();
  }
}

mkdirSync(OUT, { recursive: true });
const scene = ((await import(pathToFileURL(sceneFile).href)) as SceneModule).scene(lang);
// Screen larger than the window: at the same size, X trims it by a pixel.
const screen = `${WIDTH + 64}x${HEIGHT + 64}x24`;
const xvfb = spawn("Xvfb", [DISPLAY, "-screen", "0", screen, "-nolisten", "tcp"], { stdio: "ignore" });
const raw = path.join(OUT, `${name}-raw.mkv`);
try {
  await waitForFile(`/tmp/.X11-unix/X${DISPLAY.slice(1)}`);
  const instance = await startInstance(sceneFile, lang, scene);
  try {
    await film(scene, raw);
  } finally {
    await instance.stop();
  }
} finally {
  xvfb.kill();
}
await encode(raw);
