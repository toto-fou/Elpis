// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-skins.ts — console › System › Appearance: list, state, import, form, export and deletion of skins (routes/admin/skins.py). */
import { open } from "node:fs/promises";

import { schemaCorpsEtatSkins, schemaCorpsSkinEditeur } from "@elpis/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import { deleteSkin, exportZip, importZip, saveFromEditor, setState } from "../appearance/ecritures";
import {
  defaultSkin,
  listSkins,
  MAX_ZIP_BYTES,
  SkinError,
  SkinExistsError,
  SkinNotFoundError,
  skinDetail,
  skinEnforced,
} from "../appearance/skins";
import type { DefinitionRoute, Famille, Traitement } from "../routes";
import { HttpError } from "@elpis/common";
import {
  boolParam,
  lireFormulaire,
  parseBody,
  parseInput,
  parseParams,
  receivedFile,
  textParam,
} from "@elpis/http";
import type { FichierRecu } from "@elpis/http";

/** I/O errors the shared handler turns into 400 (not 500; R6 of B1-25). */
const CODES_REQUALIFIES = new Set(["ENAMETOOLONG", "ELOOP", "EINVAL", "EILSEQ"]);

function charge(): Record<string, unknown> {
  return { skins: listSkins(true), default: defaultSkin(), enforced: skinEnforced() };
}

/** `_err`: not found 404, already exists 409, other refusal 400; an I/O error remains a 500 failure. */
async function moteur<T>(f: () => T | Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    if (e instanceof SkinNotFoundError) throw new HttpError(404, e.message);
    if (e instanceof SkinExistsError) throw new HttpError(409, e.message);
    if (e instanceof SkinError) throw new HttpError(400, e.message);
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && CODES_REQUALIFIES.has(code)) throw new Error(String(e), { cause: e });
    throw e;
  }
}

function route(
  methode: "GET" | "POST" | "PUT" | "DELETE",
  chemin: string,
  traiter: Traitement,
): DefinitionRoute {
  return { methode, chemin, processus: ["admin"], acces: "admin", traiter };
}

function idDe(req: FastifyRequest): string {
  return parseParams(req, { path: { skin_id: textParam() } }).path.skin_id;
}

/** The import form: `file` (required) and `overwrite`: `overwrite` is a boolean word, absent or empty meaning false. */
const IMPORT_FORM = z.object({ file: receivedFile, overwrite: boolParam().optional() });

/** `await file.read(MAX_ZIP_BYTES + 1)`: at most one byte over the cap, the import then refuses the archive. */
async function lireBorne(f: FichierRecu, max: number): Promise<Buffer> {
  const fd = await open(f.chemin, "r");
  try {
    const tampon = Buffer.alloc(Math.min(f.taille, max));
    const { bytesRead } = await fd.read(tampon, 0, tampon.length, 0);
    return tampon.subarray(0, bytesRead);
  } finally {
    await fd.close();
  }
}

/** `file` and `overwrite` of the import form: one 422 listing both fields' failures. */
async function formulaireImport(req: FastifyRequest): Promise<{ fichier: FichierRecu; overwrite: boolean }> {
  const f = await lireFormulaire(req);
  const brut = f.get("overwrite");
  const { file, overwrite } = parseInput("body", IMPORT_FORM, {
    file: f.get("file"),
    overwrite: brut === "" ? undefined : brut,
  });
  return { fichier: file, overwrite: overwrite ?? false };
}

export function creerFamilleAdminSkins(): Famille {
  return {
    nom: "admin-skins",
    routes: [
      route("GET", "/api/admin/skins", (_req, rep: FastifyReply) =>
        rep.header("cache-control", "no-cache").send(charge()),
      ),
      route("PUT", "/api/admin/skins", async (req) => {
        const c = parseBody(req, schemaCorpsEtatSkins);
        await moteur(() => setState(c.enabled ?? null, c.default ?? null, c.enforced ?? null));
        return charge();
      }),
      route("POST", "/api/admin/skins/import", async (req) => {
        const { fichier, overwrite } = await formulaireImport(req);
        const octets = await lireBorne(fichier, MAX_ZIP_BYTES + 1);
        const skin = await moteur(() => importZip(octets, overwrite));
        return { ok: true, skin, ...charge() };
      }),
      route("POST", "/api/admin/skins", async (req) => {
        const corps = parseBody(req, schemaCorpsSkinEditeur);
        const skin = await moteur(() => saveFromEditor(corps));
        return { ok: true, skin, ...charge() };
      }),
      route("GET", "/api/admin/skins/:skin_id/export", async (req, rep) => {
        const [nom, octets] = await moteur(() => exportZip(idDe(req)));
        return rep
          .type("application/zip")
          .headers({ "content-disposition": `attachment; filename="${nom}"`, "cache-control": "no-store" })
          .send(octets);
      }),
      route("GET", "/api/admin/skins/:skin_id", (req) => moteur(() => skinDetail(idDe(req)))),
      route("DELETE", "/api/admin/skins/:skin_id", async (req) => {
        await moteur(() => deleteSkin(idDe(req)));
        return { ok: true, ...charge() };
      }),
    ],
  };
}
