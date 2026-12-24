// SPDX-License-Identifier: MIT
/** apps/core/src/appearance/routes.ts — skins de l'instance servis à main et à la console, habillages personnels à main seul (shared_infra/appearance/routes.py). */
import { createHash } from "node:crypto";
import { closeSync, fstatSync, readFileSync } from "node:fs";

import { ligneUtilisateur } from "@elpis/auth";
import { encodeUtf8Strict, estDict, HttpError, isErrno, warnThrottled } from "@elpis/common";
import { PREFIXE_PERSO } from "@elpis/contracts";
import { parseInput, parseParams, readJsonBody, textParam } from "@elpis/http";
import { openFolderUnder, openLeaf } from "@elpis/security";
import type { Executeur } from "@elpis/db";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import {
  assetPath,
  assetType,
  defaultSkin,
  detectImage,
  ID_RE,
  IMAGE_MIME,
  isEnabled,
  listSkins,
  MAX_ASSET_BYTES,
  mascotsCatalogue,
  renderCss,
  renderEditeur,
  SkinExistsError,
  skinsDir,
} from "./skins";
import {
  enregistrerPerso,
  feuillePerso,
  listerPerso,
  persoActif,
  persoMax,
  supprimerPerso,
} from "./comptes-perso";
import type { SkinPerso } from "./comptes-perso";
import { evaluerSkinPerso } from "./perso";
import type { ModeApp } from "../mode";
import type { DefinitionRoute, Famille, Traitement } from "../routes";
import { requestAccountId } from "../accounts/routes";
import type { CoreModule } from "../core-module";

interface DependancesApparence {
  readonly base: Executeur;
  readonly mode: ModeApp;
}

/** Route commune : la console lit les skins de l'instance pour son propre thème. */
function route(chemin: string, traiter: Traitement): DefinitionRoute {
  return { methode: "GET", chemin, processus: ["main", "admin"], acces: "session", traiter };
}

/** Route du compte : jamais montée dans la console. */
function routeCompte(
  chemin: string,
  traiter: Traitement,
  methode: DefinitionRoute["methode"] = "GET",
): DefinitionRoute {
  return { methode, chemin, processus: ["main"], acces: "session", traiter };
}

const ENTETES_CSS = { "cache-control": "private, max-age=60", "x-content-type-options": "nosniff" };

/** Feuille servie avec son ETag, les mêmes en-têtes pour un skin importé et pour un habillage personnel. */
function servirCss(req: FastifyRequest, rep: FastifyReply, css: string): FastifyReply {
  const octets = encodeUtf8Strict(css);
  return servir(req, rep, octets, "text/css; charset=utf-8", { etag: etag(octets), ...ENTETES_CSS });
}

/** Refus 403 quand l'administrateur a coupé les habillages personnels. */
function exigerPerso(): void {
  if (!persoActif()) throw new HttpError(403, "Les habillages personnels sont désactivés.");
}

/** Habillage du compte tel que l'interface le liste : même forme qu'un skin de `/api/skins`, plus `perso`. */
function entreePerso(p: SkinPerso): Record<string, unknown> {
  const { rev, ...reste } = p;
  return { ...reste, builtin: false, perso: true, css_url: `/api/skins/perso/${p.id}/skin.css?v=${rev}` };
}

/** ETag : 20 premiers chiffres hexadécimaux du SHA-1 du contenu. */
function etag(octets: Buffer): string {
  return `"${createHash("sha1").update(octets).digest("hex").slice(0, 20)}"`;
}

/** Corps, ou 304 si le client a déjà cette version (`If-None-Match` comparé tel quel). */
function servir(
  req: FastifyRequest,
  rep: FastifyReply,
  octets: Buffer,
  type: string,
  entetes: Record<string, string>,
): FastifyReply {
  if (req.headers["if-none-match"] === entetes["etag"]) return rep.code(304).headers(entetes).send();
  return rep.type(type).headers(entetes).send(octets);
}

/** Image d'un habillage lue par descripteur (dossier sans lien, fichier ordinaire seulement, plafonné) ; `null` si elle manque ou ne convient pas. */
function lireImage(skinId: string, nom: string): Buffer | null {
  let dfd = -1;
  try {
    dfd = openFolderUnder(skinsDir(), `${skinId}/assets`);
    const fd = openLeaf(dfd, nom);
    try {
      return fstatSync(fd).size > MAX_ASSET_BYTES ? null : readFileSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch (e) {
    if (!isErrno(e, "ENOENT") && !isErrno(e, "ENOTDIR") && !isErrno(e, "ELOOP"))
      warnThrottled("[appearance] skin image unreadable", e);
    return null;
  } finally {
    if (dfd >= 0) closeSync(dfd);
  }
}

const pathSkinId = (req: FastifyRequest): string =>
  parseParams(req, { path: { skin_id: textParam() } }).path.skin_id;

const overwriteField = z.object({ overwrite: z.boolean().optional() });

/** Write body: the manifest as sent (the report says what is wrong with it), plus `overwrite` (a boolean) that is not part of it; an absent body is the layer's 422 "champ requis". */
function separer(req: FastifyRequest): { habillage: unknown; ecraser: boolean } {
  const read = readJsonBody(req);
  const corps: unknown = read.present ? read.value : parseInput("body", z.never(), undefined);
  if (!estDict(corps)) return { habillage: corps, ecraser: false };
  const { overwrite, ...habillage } = corps;
  return { habillage, ecraser: parseInput("body", overwriteField, { overwrite }).overwrite === true };
}

export function creerFamilleApparence(dep: DependancesApparence): Famille {
  const estAdmin = async (uid: number): Promise<boolean> => {
    const moi = await ligneUtilisateur(dep.base, uid);
    return moi !== undefined && Number(moi.is_admin) === 1;
  };
  /** `_may_read` : skin activé, ou aperçu réservé à un administrateur dans la console ; `main` ne sert jamais un skin désactivé. */
  const peutLire = async (req: FastifyRequest, skinId: string): Promise<void> => {
    const uid = requestAccountId(req);
    if (isEnabled(skinId)) return;
    if (dep.mode !== "admin" || !(await estAdmin(uid))) throw new HttpError(404, "Skin inconnu");
  };
  return {
    nom: "apparence",
    routes: [
      route("/api/skins", (req, rep) => {
        const uid = requestAccountId(req);
        return rep.header("cache-control", "no-cache").send({
          skins: [
            ...listSkins(),
            ...(dep.mode === "main" && persoActif()
              ? listerPerso(uid).map((p) => ({ ...entreePerso(p), id: `${PREFIXE_PERSO}${p.id}` }))
              : []),
          ],
          default: defaultSkin(),
          mascottes: mascotsCatalogue(),
        });
      }),
      route("/api/skins/:skin_id/skin.css", async (req, rep) => {
        const skinId = pathSkinId(req);
        if (skinId && !ID_RE.test(skinId)) throw new HttpError(404, "Skin inconnu");
        await peutLire(req, skinId);
        const css = renderCss(skinId);
        if (css === null) throw new HttpError(404, "Skin inconnu");
        return servirCss(req, rep, css);
      }),
      route("/api/skins/:skin_id/editeur.css", async (req, rep) => {
        const skinId = pathSkinId(req);
        if (!ID_RE.test(skinId)) throw new HttpError(404, "Skin inconnu");
        await peutLire(req, skinId);
        const css = renderEditeur(skinId);
        if (css === null) throw new HttpError(404, "Skin inconnu");
        return servirCss(req, rep, css);
      }),
      routeCompte("/api/skins/perso", (req, rep) => {
        const uid = requestAccountId(req);
        exigerPerso();
        return rep
          .header("cache-control", "no-cache")
          .send({ skins: listerPerso(uid).map(entreePerso), max: persoMax() });
      }),
      routeCompte(
        "/api/skins/perso/verifier",
        (req) => {
          requestAccountId(req);
          exigerPerso();
          return evaluerSkinPerso(separer(req).habillage).rapport;
        },
        "POST",
      ),
      routeCompte(
        "/api/skins/perso",
        async (req) => {
          const uid = requestAccountId(req);
          exigerPerso();
          const { habillage, ecraser } = separer(req);
          const { rapport, manifeste } = evaluerSkinPerso(habillage);
          if (manifeste === null) throw new HttpError(400, rapport);
          const id = String(manifeste["id"]);
          let remplace: boolean | null;
          try {
            remplace = await enregistrerPerso(uid, manifeste, ecraser);
          } catch (e) {
            if (e instanceof SkinExistsError) throw new HttpError(409, e.message);
            throw e;
          }
          if (remplace === null)
            throw new HttpError(409, `Plafond atteint : ${persoMax()} habillages par compte.`);
          const cree = listerPerso(uid).find((p) => p.id === id);
          if (cree === undefined) throw new HttpError(500, "Habillage illisible après écriture.");
          return { ok: true, remplace, skin: entreePerso(cree), rapport };
        },
        "POST",
      ),
      routeCompte(
        "/api/skins/perso/:skin_id",
        async (req) => {
          const uid = requestAccountId(req);
          exigerPerso();
          if (!(await supprimerPerso(uid, pathSkinId(req)))) throw new HttpError(404, "Habillage inconnu");
          return { ok: true };
        },
        "DELETE",
      ),
      routeCompte("/api/skins/perso/:skin_id/skin.css", (req, rep) => {
        const uid = requestAccountId(req);
        exigerPerso();
        const f = feuillePerso(uid, pathSkinId(req));
        if (f === null) throw new HttpError(404, "Habillage inconnu");
        return servirCss(req, rep, f.css);
      }),
      route("/api/skins/:skin_id/assets/:name", async (req, rep) => {
        const { skin_id: skinId, name } = parseParams(req, {
          path: { skin_id: textParam(), name: textParam() },
        }).path;
        if (assetPath(skinId, name) === null) throw new HttpError(404, "Image inconnue");
        await peutLire(req, skinId);
        const octets = lireImage(skinId, name);
        if (octets === null) throw new HttpError(404, "Image inconnue");
        const type = detectImage(octets.subarray(0, 16));
        if (type === null || type !== assetType(name)) throw new HttpError(404, "Image inconnue");
        return servir(req, rep, octets, IMAGE_MIME[type] ?? "application/octet-stream", {
          etag: etag(octets),
          "cache-control": "private, max-age=300",
          "x-content-type-options": "nosniff",
          "content-security-policy": "default-src 'none'; sandbox",
        });
      }),
    ],
  };
}

export const module: CoreModule = {
  name: "appearance",
  routes: (ctx) => creerFamilleApparence({ base: ctx.base, mode: ctx.mode }),
};
