// SPDX-License-Identifier: MIT
/** apps/core/src/images/routes.ts — routes utilisateur des images : état proposé au compte, galerie, fichier (vignette), suppression ; images d'autrui en 404 (shared_infra/image/routes.py). */
import { HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { Base } from "@elpis/db";
import type { FastifyReply } from "fastify";

import { ImageError } from "./base";
import { cleanPrefs, enabledIn, readSettings, readyFor, toolEnabledIn } from "./acces";
import { getImageConfig, publicStatus } from "./config";
import type { ConfigImage } from "./config";
import { countForUser, deleteImage, getImage, listImages } from "./magasin";
import { capabilities, modelName } from "./service";
import type { DefinitionRoute, Famille, Traitement } from "../routes";
import { utilisateur } from "../accounts/routes";
import { intParam, numberParam, parseParams, reponseFichier, textParam } from "@elpis/http";
import type { CoreModule } from "../core-module";

export interface DependancesImages {
  readonly base: Base;
}

const EXT: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};
/** Attente maximale de la sonde de sd-server par la route d'état (secondes). */
const STATUS_PROBE_S = 3.0;
const INTROUVABLE = "Image introuvable ou expirée.";
const LETTER_OR_DIGIT = /^[\p{L}\p{N}]$/u;

/** Nom proposé au téléchargement, celui de l'interface : `<description>-<graine>.<ext>`, les 8 premiers caractères de l'id à défaut de graine. */
export function downloadName(prompt: string, seed: number | null, mime: string, imageId = ""): string {
  let slug = "";
  let tiret = false;
  for (const c of prompt || "") {
    if (LETTER_OR_DIGIT.test(c)) {
      slug += c;
      tiret = false;
    } else if (!tiret) {
      slug += "-";
      tiret = true;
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
  const ext = EXT[mime] ?? "png";
  return tag ? `${slug}-${tag}.${ext}` : `${slug}.${ext}`;
}

/** Ce que le compte peut se voir proposer (groupes, réglages, compteur relus en base). */
export async function statusFor(base: Base, uid: number): Promise<Dict> {
  const cfg = getImageConfig();
  if (!(await readyFor(base, uid, cfg))) return { ready: false, available: false };
  const settings = await readSettings(base, uid);
  const out: Dict = {
    ready: true,
    available: enabledIn(settings),
    tool_enabled: toolEnabledIn(settings),
    ...publicStatus(cfg),
  };
  out["prefs"] = cleanPrefs(settings?.image_prefs, cfg);
  out["stored"] = await countForUser(base, uid);
  return out;
}

/** sd-server sert le modèle qu'il a chargé : son nom vient de ses capacités (en cache) ; moteur muet ou lent : vide. */
async function announcedModel(cfg: ConfigImage): Promise<string> {
  const controle = new AbortController();
  const minuterie = setTimeout(() => controle.abort(), STATUS_PROBE_S * 1000);
  const delai = new Promise<never>((_, refus) =>
    controle.signal.addEventListener("abort", () => refus(controle.signal.reason), { once: true }),
  );
  try {
    return modelName({ model: "" }, await Promise.race([capabilities(cfg, controle.signal), delai]));
  } catch (e) {
    if (e instanceof ImageError || controle.signal.aborted) return "";
    throw e;
  } finally {
    clearTimeout(minuterie);
  }
}

/** Fichier purgé entre la lecture de la ligne et l'envoi : 404 comme une image expirée (Python : 500). */
async function envoyerImage(...args: Parameters<typeof reponseFichier>): Promise<FastifyReply> {
  try {
    return await reponseFichier(...args);
  } catch (e) {
    if ((e as { cause?: { code?: unknown } }).cause?.code === "ENOENT") throw new HttpError(404, INTROUVABLE);
    throw e;
  }
}

function route(methode: DefinitionRoute["methode"], chemin: string, traiter: Traitement): DefinitionRoute {
  return { methode, chemin, processus: ["main"], acces: "session", traiter };
}

/** Lire et effacer SES images ne demande que d'en être le propriétaire : celle d'un autre compte répond 404, comme une image inexistante. */
export function creerFamilleImages(dep: DependancesImages): Famille {
  const base = dep.base;
  return {
    nom: "images",
    routes: [
      route("GET", "/api/image/status", async (req) => {
        const uid = utilisateur(req);
        const out = await statusFor(base, uid);
        if (out["ready"] === true && out["provider"] === "sdcpp")
          out["model"] = await announcedModel(getImageConfig());
        return out;
      }),
      route("GET", "/api/images", async (req) => {
        const uid = utilisateur(req);
        const { query } = parseParams(req, {
          query: {
            before: numberParam().optional(),
            limit: intParam().default(50),
            chat_id: textParam({ min: 1, max: 191 }).optional(),
          },
        });
        const [items, suite, total] = await listImages(base, uid, {
          before: query.before ?? null,
          limit: query.limit,
          chatId: query.chat_id ?? null,
        });
        return { items, next_before: suite, total, keep: getImageConfig().keep_per_user };
      }),
      route("GET", "/api/images/:image_id", async (req, rep) => {
        const uid = utilisateur(req);
        const { path, query } = parseParams(req, {
          path: { image_id: textParam() },
          query: { thumb: intParam().default(0) },
        });
        const imageId = path.image_id;
        const row = await getImage(base, uid, imageId);
        if (!row) throw new HttpError(404, INTROUVABLE);
        const headers = {
          "Cache-Control": "private, max-age=31536000, immutable",
          "X-Content-Type-Options": "nosniff",
        };
        if (query.thumb !== 0 && row.thumb_path)
          return envoyerImage(req, rep, row.thumb_path, { mediaType: "image/webp", headers });
        return envoyerImage(req, rep, row.path, {
          mediaType: row.mime,
          filename: downloadName(row.prompt, row.seed, row.mime, imageId),
          contentDispositionType: "inline",
          headers,
        });
      }),
      route("DELETE", "/api/images/:image_id", async (req) => {
        const uid = utilisateur(req);
        const { path } = parseParams(req, { path: { image_id: textParam() } });
        if (!(await deleteImage(base, uid, path.image_id))) throw new HttpError(404, INTROUVABLE);
        return { ok: true };
      }),
    ],
  };
}

export const module: CoreModule = {
  name: "images",
  routes: (ctx) => creerFamilleImages({ base: ctx.base }),
};
