// SPDX-License-Identifier: MIT
/** services/browser/src/captures.ts — screenshots on request: JPEG through Chromium (CDP), vision width, files of a session, screenshot on failure. */
import type { Request } from "express";
import fs from "fs";
import path from "path";
import type { CDPSession, Page } from "playwright";

import type { ServiceContext } from "./contexte.ts";
import { SCREENSHOT_DIR } from "./settings.ts";
import { within } from "./session_util.ts";
import { ignoreErrno, noteFailure, tolerated } from "./best-effort.ts";

/** Width of the screenshot (`0`: none) and time allowed to take it. */
interface ScreenshotOptions {
  width?: number;
  timeoutMs?: number;
}

// On-request screenshots: headers of the tool host (account setting, model vision), never the request body.
export const screenshotsRequested = (req: Pick<Request, "get">): boolean =>
  req.get("x-elpis-captures") === "1";
export const visionRequested = (req: Pick<Request, "get">): boolean => req.get("x-elpis-vision") === "1";
// Step of the call, reserved at its first request (screenshot name, since_step mark): two overlapping calls never share one.
export function callStep(req: Pick<Request, "session" | "pas">): number {
  if (req.pas === undefined) {
    const s = req.session;
    const n = (s?.screenshotCounter || 0) + 1;
    if (s) s.screenshotCounter = n;
    req.pas = n;
  }
  return req.pas;
}
// Screenshot asked by the agent (pw_page screenshot, pw_observe som): shot_<sid>_<n>.png, n the step of the call; always shown in the chat.
export const explicitScreenshotName = (req: Pick<Request, "session" | "sessionId" | "pas">): string =>
  `shot_${req.sessionId}_${callStep(req)}.png`;
// JPEG q70 by Chromium (CDP): 2 to 3 times faster than a PNG through page.screenshot; width of the vision.
const JPEG_QUALITY = 70;
export const VISION_WIDTH = 1024;
const _cdpByPage = new WeakMap<Page, Promise<CDPSession>>();

// CDP session of a page, opened at its first screenshot and kept with it.
function cdpOf(page: Page): Promise<CDPSession> {
  let c = _cdpByPage.get(page);
  if (!c) {
    c = page.context().newCDPSession(page);
    _cdpByPage.set(page, c);
  }
  return c;
}

// Visible window as JPEG; `width`: scaled down by Chromium to that width (frame of the scrolled page), never up.
async function captureJpeg(
  page: Page,
  { width = 0, timeoutMs = 3000 }: ScreenshotOptions = {},
): Promise<Buffer> {
  const capture = async () => {
    const cdp = await cdpOf(page);
    const opts: {
      format: "jpeg";
      quality: number;
      clip?: { x: number; y: number; width: number; height: number; scale: number };
    } = { format: "jpeg", quality: JPEG_QUALITY };
    if (width) {
      const v = (await cdp.send("Page.getLayoutMetrics")).cssVisualViewport;
      if (v.clientWidth > width)
        opts.clip = {
          x: v.pageX,
          y: v.pageY,
          width: v.clientWidth,
          height: v.clientHeight,
          scale: width / v.clientWidth,
        };
    }
    return Buffer.from((await cdp.send("Page.captureScreenshot", opts)).data, "base64");
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`capture timeout (${timeoutMs} ms)`)), timeoutMs);
  });
  try {
    return await Promise.race([capture(), timeout]);
  } catch (e) {
    const c = _cdpByPage.get(page);
    _cdpByPage.delete(page);
    c?.then((session) => session.detach()).catch(tolerated("captures.then"));
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// Screenshot written under `name` in the screenshots folder; none during a secret login.
export async function writeScreenshot(
  ctx: ServiceContext,
  page: Page | null | undefined,
  sid: string | undefined,
  name: string,
  options?: ScreenshotOptions,
): Promise<string | null> {
  const { sessions } = ctx;
  if (!page || !sid || sessions.get(sid)?._connexionEnCours) return null;
  try {
    await fs.promises.writeFile(within(SCREENSHOT_DIR, name), await captureJpeg(page, options));
    return name;
  } catch (e) {
    console.warn(`[captures] ${name}: ${(e as Error).message}`);
    return null;
  }
}

/** Address under which the tool host serves the images of a session, to its account alone. */
const SERVED = "/api/playwright/screenshot/";
/** Number of the last image kept: unlike the step of a call, it never comes twice. */
let lastImage = Date.now();

/** Keeps an image for the life of its session; returns its address in Elpis. */
export function keepImage(sid: string, image: Buffer): string {
  const name = `shot_${sid}_${++lastImage}.png`;
  fs.writeFileSync(path.join(SCREENSHOT_DIR, name), image);
  return SERVED + name;
}

/** Files of a session: step_<sid>_<n>.jpg, vision_<sid>_<n>.jpg, shot_<sid>_<n>.png, smart_<sid>.png. */
export const SCREENSHOT_SID_RE = /^(?:step|vision|smart|shot)_([A-Za-z0-9-]{8,64})(?:_\d+)?\.(?:png|jpg)$/;

/** Removes the images of a session. */
export function cleanupSessionScreenshots(sid: string): void {
  try {
    for (const f of fs.readdirSync(SCREENSHOT_DIR))
      if (SCREENSHOT_SID_RE.exec(f)?.[1] === sid) fs.rmSync(path.join(SCREENSHOT_DIR, f), { force: true });
  } catch (e) {
    ignoreErrno("captures.cleanupSessionScreenshots", e, "ENOENT");
  }
}

/** Image of the page a step failed on; none when Chromium cannot take it. */
export async function screenshotOnFailure(
  page: Page,
  sid: string | undefined,
): Promise<{ screenshot_url?: string }> {
  if (!sid) return {};
  try {
    return { screenshot_url: keepImage(sid, await page.screenshot({ fullPage: false })) };
  } catch (e) {
    noteFailure("captures.screenshotOnFailure", e);
    return {};
  }
}
