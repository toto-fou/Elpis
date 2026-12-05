// SPDX-License-Identifier: MIT
/** packages/http/src/legacy/corps.ts — the request body decoded as Python's `json.loads` and read as FastAPI 0.136 reads it. */
import { ErreurJsonPy, pyJsonLoads, pyJsonLoadsOctets, stripPy, texteJsonPy } from "@elpis/common/legacy";
import type { FastifyRequest } from "fastify";

import { HttpError } from "../erreurs";
import { erreurValidation } from "./pydantic";

type Decodage = { ok: true; valeur: unknown } | { ok: false; erreur: Error };

const decodages = new WeakMap<FastifyRequest, Decodage>();

function decoder(requete: FastifyRequest): Decodage {
  const deja = decodages.get(requete);
  if (deja) return deja;
  let resultat: Decodage;
  try {
    resultat = { ok: true, valeur: pyJsonLoadsOctets(requete.corpsBrut) };
  } catch (e) {
    resultat = { ok: false, erreur: e instanceof Error ? e : new Error(String(e)) };
  }
  decodages.set(requete, resultat);
  return resultat;
}

/** `await request.json()` : JSON illisible ⇒ 400 « Corps JSON invalide » (gestionnaire de server/app.py), sinon panne 500. */
export function corpsJson(requete: FastifyRequest): unknown {
  const r = decoder(requete);
  if (r.ok) return r.valeur;
  if (r.erreur instanceof ErreurJsonPy)
    throw new HttpError(400, "Corps JSON invalide : " + r.erreur.message.slice(0, 200));
  throw r.erreur;
}

/** `await request.json()` gardé en valeurs Python (flottants entiers, grands entiers, ordre des clés), erreurs de `corpsJson`. */
export function corpsJsonValeurs(requete: FastifyRequest): unknown {
  corpsJson(requete);
  return pyJsonLoads(texteJsonPy(requete.corpsBrut));
}

/** Type JSON pour FastAPI (`strict_content_type`) : `application/json` ou `application/*+json`, lu par `email.message`. */
function estTypeJson(valeur: string): boolean {
  const type = stripPy(valeur.split(";", 1)[0] ?? "").toLowerCase();
  const parties = type.split("/");
  if (parties.length !== 2) return false;
  const [principal, sous = ""] = parties;
  return principal === "application" && (sous === "json" || sous.endsWith("+json"));
}

/** Corps d'un paramètre `Body` : absent (vide ou `null`), JSON décodé, ou octets si le type n'est pas JSON. */
export function lireCorps(requete: FastifyRequest): { present: false } | { present: true; valeur: unknown } {
  const brut = requete.corpsBrut;
  if (brut.length === 0) return { present: false };
  const type = requete.headers["content-type"];
  if (!type || !estTypeJson(type)) return { present: true, valeur: brut };
  const r = decoder(requete);
  if (r.ok) return r.valeur === null ? { present: false } : { present: true, valeur: r.valeur };
  if (r.erreur instanceof ErreurJsonPy) {
    throw erreurValidation([
      {
        type: "json_invalid",
        loc: ["body", r.erreur.pos],
        msg: "JSON decode error",
        input: {},
        ctx: { error: r.erreur.msgPy },
      },
    ]);
  }
  throw new HttpError(400, "There was an error parsing the body");
}
