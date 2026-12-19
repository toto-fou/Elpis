// SPDX-License-Identifier: MIT
/** services/browser/src/captures.ts — captures d'écran à la demande : JPEG via Chromium (CDP), largeur de vision, fichiers d'une session, capture sur échec. */
import type { Request } from "express";
import fs from "fs";
import path from "path";
import type { CDPSession, Page } from "playwright";

import type { ServiceContext } from "./contexte.ts";
import { SCREENSHOT_DIR } from "./reglages.ts";
import { sous } from "./session_util.ts";
import { ignoreErrno, noteFailure, tolerated } from "./best-effort.ts";

/** Largeur de la capture (`0` : aucune) et délai accordé pour la prendre. */
interface OptionsCapture {
  largeur?: number;
  delaiMs?: number;
}

// ── Captures à la demande : en-têtes de l'hôte d'outils (réglage du compte, vision du modèle), jamais le corps de la requête.
export const capturesDemandees = (req: Pick<Request, "get">): boolean => req.get("x-elpis-captures") === "1";
export const visionDemandee = (req: Pick<Request, "get">): boolean => req.get("x-elpis-vision") === "1";
// Pas de l'appel, réservé à sa première demande (nom d'une capture, repère de since_step) : deux appels qui se chevauchent n'ont jamais le même.
export function pasDeLAppel(req: Pick<Request, "session" | "pas">): number {
  if (req.pas === undefined) {
    const s = req.session;
    const n = (s?.screenshotCounter || 0) + 1;
    if (s) s.screenshotCounter = n;
    req.pas = n;
  }
  return req.pas;
}
// Capture demandée par l'agent (pw_page screenshot, pw_observe som) : shot_<sid>_<n>.png, n le pas de l'appel ; toujours montrée dans le chat.
export const nomCaptureExplicite = (req: Pick<Request, "session" | "sessionId" | "pas">): string =>
  `shot_${req.sessionId}_${pasDeLAppel(req)}.png`;
// JPEG q70 par Chromium (CDP) : 2 à 3 fois plus rapide qu'un PNG par page.screenshot (banc du 12/11) ; largeur de la vision.
const QUALITE_JPEG = 70;
export const LARGEUR_VISION = 1024;
const _cdpDesPages = new WeakMap<Page, Promise<CDPSession>>();

// Session CDP d'une page, ouverte à sa première capture et gardée avec elle.
function cdpDe(page: Page): Promise<CDPSession> {
  let c = _cdpDesPages.get(page);
  if (!c) {
    c = page.context().newCDPSession(page);
    _cdpDesPages.set(page, c);
  }
  return c;
}

// Fenêtre visible en JPEG ; `largeur` : réduite par Chromium à cette largeur (cadre de la page défilée), sans réduction en deçà.
async function captureJpeg(
  page: Page,
  { largeur = 0, delaiMs = 3000 }: OptionsCapture = {},
): Promise<Buffer> {
  const capturer = async () => {
    const cdp = await cdpDe(page);
    const opts: {
      format: "jpeg";
      quality: number;
      clip?: { x: number; y: number; width: number; height: number; scale: number };
    } = { format: "jpeg", quality: QUALITE_JPEG };
    if (largeur) {
      const v = (await cdp.send("Page.getLayoutMetrics")).cssVisualViewport;
      if (v.clientWidth > largeur)
        opts.clip = {
          x: v.pageX,
          y: v.pageY,
          width: v.clientWidth,
          height: v.clientHeight,
          scale: largeur / v.clientWidth,
        };
    }
    return Buffer.from((await cdp.send("Page.captureScreenshot", opts)).data, "base64");
  };
  let minuterie: ReturnType<typeof setTimeout> | undefined;
  const delai = new Promise<never>((_, rejeter) => {
    minuterie = setTimeout(() => rejeter(new Error(`capture timeout (${delaiMs} ms)`)), delaiMs);
  });
  try {
    return await Promise.race([capturer(), delai]);
  } catch (e) {
    const c = _cdpDesPages.get(page);
    _cdpDesPages.delete(page);
    c?.then((session) => session.detach()).catch(tolerated("captures.then"));
    throw e;
  } finally {
    clearTimeout(minuterie);
  }
}

// Capture écrite sous `nom` dans le dossier des captures ; aucune pendant une connexion par secret.
export async function ecrireCapture(
  ctx: ServiceContext,
  page: Page | null | undefined,
  sid: string | undefined,
  nom: string,
  options?: OptionsCapture,
): Promise<string | null> {
  const { sessions } = ctx;
  if (!page || !sid || sessions.get(sid)?._connexionEnCours) return null;
  try {
    await fs.promises.writeFile(sous(SCREENSHOT_DIR, nom), await captureJpeg(page, options));
    return nom;
  } catch (e) {
    console.warn(`[captures] ${nom}: ${(e as Error).message}`);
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
