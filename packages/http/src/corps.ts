// SPDX-License-Identifier: MIT
/** packages/http/src/corps.ts — the request body kept as bytes (`corpsBrut`) for every route, multipart excepted. */
import type { FastifyInstance, FastifyRequest } from "fastify";

declare module "fastify" {
  interface FastifyRequest {
    readonly corpsBrut: Buffer;
  }
}

const VIDE = Buffer.alloc(0);
const octets = new WeakMap<FastifyRequest, Buffer>();
const typesOriginaux = new WeakMap<FastifyRequest, string>();

const JETON = /^[\w!#$%&'*+.^`|~-]+$/;
const SOUS_TYPE = /^[\w!#$%&'*+.^`|~-]+\s*$/;

/** Grammaire de `ContentType` de Fastify 5 : un type qu'il refuse donne 415 avant tout analyseur, « * » compris. */
function typeAccepteParFastify(valeur: string): boolean {
  if (valeur === "" || valeur === "undefined") return false;
  const pointVirgule = valeur.indexOf(";");
  const media = (pointVirgule < 0 ? valeur : valeur.slice(0, pointVirgule)).toLowerCase();
  const barre = media.indexOf("/");
  if (barre < 0) return false;
  return JETON.test(media.slice(0, barre).trimStart()) && SOUS_TYPE.test(media.slice(barre + 1).trimEnd());
}

/** Corps en octets (sauf multipart) ; un Content-Type que Fastify refuserait est masqué le temps de la lecture, puis rendu. */
export function installerLecteurCorps(app: FastifyInstance): void {
  app.decorateRequest("corpsBrut", {
    getter(this: FastifyRequest) {
      return octets.get(this) ?? VIDE;
    },
  });
  app.addHook("onRequest", async (requete) => {
    const type = requete.raw.headers["content-type"];
    if (type !== undefined && !typeAccepteParFastify(type)) {
      typesOriginaux.set(requete, type);
      requete.raw.headers["content-type"] = "application/octet-stream";
    }
  });
  app.addHook("preValidation", async (requete) => {
    const type = typesOriginaux.get(requete);
    if (type !== undefined) requete.raw.headers["content-type"] = type;
  });
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "buffer" }, (requete, corps, fini) => {
    octets.set(requete, corps as Buffer);
    fini(null, corps);
  });
}
