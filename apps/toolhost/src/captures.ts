// SPDX-License-Identifier: MIT
/** apps/toolhost/src/captures.ts — images served by the host: JPEG and PNG of the browser service of the account's sandbox, to their owner only. */
import { HttpError } from "@elpis/common";
import { parseParams, textParam } from "@elpis/http";
import { classifyError, getPwSessionOwner, serviceRequest } from "@elpis/browser";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { Famille } from "./app";
import type { Journal } from "./journal";
import { readService } from "./mcp/browser/sandbox-service";

const SCREENSHOT_ROUTE = "/api/playwright/screenshot/:filename";
// Steps in JPEG (PNG before 2026-11, still read back in the history), vision in JPEG, the rest in PNG.
const NAME_PATTERNS = [
  /^step_([A-Za-z0-9-]{8,64})_[0-9]+\.(?:jpg|png)$/u,
  /^vision_([A-Za-z0-9-]{8,64})_[0-9]+\.jpg$/u,
  /^shot_([A-Za-z0-9-]{8,64})_[0-9]+\.png$/u,
] as const;
const NO_CACHE = { "cache-control": "no-store, no-cache, must-revalidate", pragma: "no-cache" } as const;
const ATTEMPTS = 4;

interface ScreenshotContext {
  readonly journal: Journal;
  /** Wait between two tries (tests). */
  readonly wait?: (ms: number) => Promise<void>;
}

/** Accepted capture name and the session identifier it carries; 400 otherwise. */
export function sessionOfScreenshot(filename: string): string {
  const base = filename.slice(filename.lastIndexOf("/") + 1);
  if (base !== filename || base.includes("..") || !/\.(?:png|jpg)$/u.test(base.toLowerCase()))
    throw new HttpError(400, "Invalid filename");
  const sid = NAME_PATTERNS.map((pattern) => pattern.exec(base)?.[1]).find((s) => s !== undefined);
  if (!sid) throw new HttpError(400, "Invalid screenshot filename pattern");
  return sid;
}

async function serveScreenshot(
  ctx: ScreenshotContext,
  req: FastifyRequest,
  rep: FastifyReply,
): Promise<FastifyReply> {
  const { filename } = parseParams(req, { path: { filename: textParam() } }).path;
  const sid = sessionOfScreenshot(filename);
  const expected = req.identite?.username ?? `user_${Math.trunc(req.identite?.user_id ?? 0)}`;
  const owner = await getPwSessionOwner(sid);
  if (owner === null) {
    ctx.journal.warn(
      `[pw_screenshot] DENIED: sid=${sid.slice(0, 8)} sans propriétaire connu (user=${expected})`,
    );
    throw new HttpError(403, "Access denied: unknown session");
  }
  if (owner !== expected) {
    ctx.journal.warn(`[pw_screenshot] DENIED: user=${expected} tried to access session of user=${owner}`);
    throw new HttpError(403, "Access denied: not your session");
  }
  const wait = ctx.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  // The image is read from the service of the account's sandbox, through its socket.
  const service = readService(owner);
  try {
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      if (attempt > 0) await wait(300 * attempt);
      const r = await serviceRequest(service, `/screenshots/${filename}`, { delaiMs: 5000 });
      if (r.statut === 200)
        return rep
          .code(200)
          .headers(NO_CACHE)
          .type(filename.endsWith(".jpg") ? "image/jpeg" : "image/png")
          .send(r.corps);
      if (r.statut !== 404) {
        ctx.journal.warn(`[pw_screenshot] PLAYWRIGHT_ERROR: ${filename} → ${r.statut}`);
        throw new HttpError(502, `Playwright returned ${r.statut}`);
      }
    }
  } catch (e) {
    if (e instanceof HttpError) throw e;
    const { genre: kind, message } = classifyError(e);
    const cause = kind === "connexion" ? "All connection attempts failed" : message;
    ctx.journal.error(`[pw_screenshot] PLAYWRIGHT_DOWN: ${owner} (${cause})`);
    throw new HttpError(503, `Playwright unreachable: ${cause}`);
  }
  ctx.journal.warn(
    `[pw_screenshot] NOT_READY: ${filename} 404 after ${ATTEMPTS} retries (file never appeared)`,
  );
  throw new HttpError(404, "Screenshot not ready");
}

export function createScreenshotFamily(ctx: ScreenshotContext): Famille {
  return {
    nom: "captures",
    routes: [
      {
        methode: "GET",
        chemin: SCREENSHOT_ROUTE,
        processus: ["toolhost"],
        acces: "enveloppe",
        traiter: (req, rep) => serveScreenshot(ctx, req, rep),
      },
    ],
  };
}
