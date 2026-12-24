// SPDX-License-Identifier: MIT
/** apps/core/src/images/routes.ts — the account's image routes: status offered to the account, gallery of originals, versions, upload, creation and AI edit (NDJSON), video, keep, file (thumbnail), deletion; another account's image answers 404. */
import { HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  imageEditBodySchema,
  imageGenerateBodySchema,
  imageUploadBodySchema,
  videoGenerateBodySchema,
} from "@elpis/contracts";
import type { Base } from "@elpis/db";
import type { FastifyReply } from "fastify";

import { ImageError } from "./base";
import { cleanPrefs, enabledIn, readSettings, readyFor, toolEnabledIn } from "./acces";
import { getImageConfig, getVideoConfig, imageReady, publicStatus, publicVideoStatus } from "./config";
import type { ConfigImage } from "./config";
import { prepareCreation } from "./create";
import { prepareEdit } from "./edit";
import { streamJob } from "./job";
import {
  countForUser,
  deleteImage,
  extensionOf,
  getImage,
  keepVariant,
  listImages,
  listVersions,
} from "./magasin";
import { capabilities, knownCapabilities, modelName } from "./service";
import { storeUpload, UPLOAD_BODY_MAX } from "./upload";
import { prepareVideo, startVideo, stopVideo, videoOf } from "./video";
import type { SessionWatch } from "../relay/session-watch";
import type { DefinitionRoute, Famille, Traitement } from "../routes";
import { requestAccountId } from "../accounts/routes";
import {
  boolParam,
  intParam,
  numberParam,
  parseBody,
  parseParams,
  reponseFichier,
  textParam,
} from "@elpis/http";
import type { CoreModule } from "../core-module";

interface ImageRoutesDeps extends SessionWatch {
  readonly base: Base;
  /** Stops the job streams when the process stops. */
  readonly stop?: AbortSignal;
}

/** Longest wait of the status route for the sd-server probe (seconds). */
const STATUS_PROBE_S = 3.0;
const NOT_FOUND = "Image introuvable ou expirée.";
const LETTER_OR_DIGIT = /^[\p{L}\p{N}]$/u;

/** Name offered for the download, the interface's: `<description>-<seed>.<ext>`, the first 8 characters of the id without a seed. */
export function downloadName(prompt: string, seed: number | null, mime: string, imageId = ""): string {
  let slug = "";
  let dash = false;
  for (const c of prompt || "") {
    if (LETTER_OR_DIGIT.test(c)) {
      slug += c;
      dash = false;
    } else if (!dash) {
      slug += "-";
      dash = true;
    }
  }
  slug = Array.from(slug.replace(/^-+|-+$/g, ""))
    .slice(0, 40)
    .join("")
    .replace(/-+$/, "");
  slug ||= "image";
  const tag =
    seed !== null
      ? String(seed)
      : Array.from(imageId || "")
          .slice(0, 8)
          .join("");
  const ext = extensionOf(mime);
  return tag ? `${slug}-${tag}.${ext}` : `${slug}.${ext}`;
}

/** What the account may be offered (groups, settings, count read from the base); a sd-server's model and features come from its capabilities: the ones already known when `known`, without asking it, else within `STATUS_PROBE_S`. */
async function statusFor(base: Base, uid: number, known: boolean): Promise<Dict> {
  const cfg = getImageConfig();
  if (!(await readyFor(base, uid, cfg))) return { ready: false, available: false };
  const settings = await readSettings(base, uid);
  const video = getVideoConfig();
  const read = known ? knownCapabilities : probedCapabilities;
  const [caps, videoCaps] = await Promise.all([
    cfg.provider === "sdcpp" ? read(cfg) : null,
    imageReady(video.engine) ? read(video.engine) : null,
  ]);
  const out: Dict = {
    ready: true,
    available: enabledIn(settings),
    tool_enabled: toolEnabledIn(settings),
    ...publicStatus(cfg, caps),
  };
  if (cfg.provider === "sdcpp") out["model"] = modelName({ model: "" }, caps);
  out["video"] = imageReady(video.engine) ? publicVideoStatus(video, videoCaps) : null;
  out["prefs"] = cleanPrefs(settings?.image_prefs, cfg);
  out["stored"] = await countForUser(base, uid);
  return out;
}

/** The capabilities of a sd-server within `STATUS_PROBE_S`; `null` when it is silent, slow or unreadable. */
async function probedCapabilities(cfg: ConfigImage): Promise<Dict | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STATUS_PROBE_S * 1000);
  const deadline = new Promise<never>((_, reject) =>
    controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true }),
  );
  try {
    return await Promise.race([capabilities(cfg, controller.signal), deadline]);
  } catch (e) {
    if (e instanceof ImageError || controller.signal.aborted) return null;
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** File purged between the row read and the send: 404 like an expired image. */
async function sendImage(...args: Parameters<typeof reponseFichier>): Promise<FastifyReply> {
  try {
    return await reponseFichier(...args);
  } catch (e) {
    if ((e as { cause?: { code?: unknown } }).cause?.code === "ENOENT") throw new HttpError(404, NOT_FOUND);
    throw e;
  }
}

function route(methode: DefinitionRoute["methode"], chemin: string, traiter: Traitement): DefinitionRoute {
  return { methode, chemin, processus: ["main"], acces: "session", traiter };
}

/** Reading, keeping and deleting the account's images only needs owning them; another account's image answers 404, like a missing one; sending, creating or editing one needs the engine open to the account. */
export function creerFamilleImages(dep: ImageRoutesDeps): Famille {
  const base = dep.base;
  return {
    nom: "images",
    routes: [
      route("GET", "/api/image/status", async (req) => {
        const uid = requestAccountId(req);
        const { query } = parseParams(req, { query: { known: boolParam().default(false) } });
        return statusFor(base, uid, query.known);
      }),
      route("GET", "/api/images", async (req) => {
        const uid = requestAccountId(req);
        const { query } = parseParams(req, {
          query: {
            before: numberParam().optional(),
            limit: intParam().default(50),
            chat_id: textParam({ min: 1, max: 191 }).optional(),
          },
        });
        const [items, next, total] = await listImages(base, uid, {
          before: query.before ?? null,
          limit: query.limit,
          chatId: query.chat_id ?? null,
        });
        return { items, next_before: next, total, keep: getImageConfig().keep_per_user };
      }),
      {
        ...route("POST", "/api/images", async (req) => {
          const uid = requestAccountId(req);
          const cfg = getImageConfig();
          if (!(await readyFor(base, uid, cfg)))
            throw new HttpError(403, { code: "forbidden", message: "Images are not open to your account." });
          const item = await storeUpload(base, uid, parseBody(req, imageUploadBodySchema), cfg.keep_per_user);
          if (item === null) throw new HttpError(404, NOT_FOUND);
          return item;
        }),
        corps: { limite: UPLOAD_BODY_MAX, message: "Image too large." },
      },
      route("POST", "/api/images/generate", async (req, rep) => {
        const job = await prepareCreation(
          base,
          requestAccountId(req),
          parseBody(req, imageGenerateBodySchema),
        );
        await streamJob(job, req, rep, dep);
      }),
      route("GET", "/api/images/video", (req) => videoOf(requestAccountId(req))),
      route("POST", "/api/images/video", async (req) => {
        const uid = requestAccountId(req);
        const job = await prepareVideo(base, uid, parseBody(req, videoGenerateBodySchema));
        if (job === null) throw new HttpError(404, NOT_FOUND);
        startVideo(job, dep.stop);
        return videoOf(uid);
      }),
      route("DELETE", "/api/images/video", (req) => {
        const uid = requestAccountId(req);
        stopVideo(uid);
        return videoOf(uid);
      }),
      route("GET", "/api/images/:image_id/versions", async (req) => {
        const uid = requestAccountId(req);
        const { path } = parseParams(req, { path: { image_id: textParam() } });
        const versions = await listVersions(base, uid, path.image_id);
        if (versions === null) throw new HttpError(404, NOT_FOUND);
        return versions;
      }),
      route("POST", "/api/images/:image_id/edit", async (req, rep) => {
        const uid = requestAccountId(req);
        const { path } = parseParams(req, { path: { image_id: textParam() } });
        const job = await prepareEdit(base, uid, path.image_id, parseBody(req, imageEditBodySchema));
        if (job === null) throw new HttpError(404, NOT_FOUND);
        await streamJob(job, req, rep, dep);
      }),
      route("POST", "/api/images/:image_id/keep", async (req) => {
        const uid = requestAccountId(req);
        const { path } = parseParams(req, { path: { image_id: textParam() } });
        const kept = await keepVariant(base, uid, path.image_id, getImageConfig().keep_per_user);
        if (kept === null) throw new HttpError(404, NOT_FOUND);
        return kept;
      }),
      route("GET", "/api/images/:image_id", async (req, rep) => {
        const uid = requestAccountId(req);
        const { path, query } = parseParams(req, {
          path: { image_id: textParam() },
          query: { thumb: intParam().default(0) },
        });
        const imageId = path.image_id;
        const row = await getImage(base, uid, imageId);
        if (!row) throw new HttpError(404, NOT_FOUND);
        const headers = {
          "Cache-Control": "private, max-age=31536000, immutable",
          "X-Content-Type-Options": "nosniff",
        };
        if (query.thumb !== 0 && row.thumb_path)
          return sendImage(req, rep, row.thumb_path, { mediaType: "image/webp", headers });
        return sendImage(req, rep, row.path, {
          mediaType: row.mime,
          filename: downloadName(row.prompt, row.seed, row.mime, imageId),
          contentDispositionType: "inline",
          headers,
        });
      }),
      route("DELETE", "/api/images/:image_id", async (req) => {
        const uid = requestAccountId(req);
        const { path } = parseParams(req, { path: { image_id: textParam() } });
        if (!(await deleteImage(base, uid, path.image_id))) throw new HttpError(404, NOT_FOUND);
        return { ok: true };
      }),
    ],
  };
}

export const module: CoreModule = {
  name: "images",
  routes: (ctx) => creerFamilleImages({ base: ctx.base, auth: ctx.auth, stop: ctx.cycle.signalArret }),
  stopAccount: (_ctx, uid) => Number(stopVideo(uid)),
};
