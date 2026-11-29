// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/lecture-json.ts — lecture défensive d'un JSON reçu en `unknown` : accès typés avec repli, sans exception. */

import type { ZodType } from "zod";

import { journal } from "../platform/journal";

export type Objet = Record<string, unknown>;

export const estObjet = (v: unknown): v is Objet => typeof v === "object" && v !== null && !Array.isArray(v);

/** L'objet, ou un objet vide. */
export const objet = (v: unknown): Objet => (estObjet(v) ? v : {});

/** Le tableau, ou un tableau vide. */
export const liste = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Les éléments objets d'un tableau. */
export const listeObjets = (v: unknown): Objet[] => liste(v).filter(estObjet);

export const texte = (v: unknown, repli = ""): string => (typeof v === "string" ? v : repli);

export const nombre = (v: unknown, repli = 0): number =>
  typeof v === "number" && Number.isFinite(v) ? v : repli;

export const booleen = (v: unknown, repli = false): boolean => (typeof v === "boolean" ? v : repli);

/** Path of the response URL without query or fragment (safe to log). */
const cheminReponse = (res: Response): string => (res.url || "").split(/[?#]/)[0] ?? "";

/** Route pattern for the throttle key: identifiers replaced, so the number of keys stays bounded. */
const cleRoute = (chemin: string): string => chemin.replace(/\/(?:\d+|[0-9a-f-]{8,})(?=\/|$)/gi, "/:id");

/** Corps JSON d'une réponse, `null` s'il est absent ou illisible (l'échec est tracé, une fois par minute et par chemin). */
export async function corpsJson(res: Response | null): Promise<unknown> {
  if (!res) return null;
  try {
    return (await res.json()) as unknown;
  } catch (err) {
    if (res.status !== 204) {
      const chemin = cheminReponse(res);
      journal.warnThrottled("json:" + cleRoute(chemin), `[http] unreadable JSON body from ${chemin}`, err);
    }
    return null;
  }
}

/** Texte du champ `detail` d'un corps d'erreur, ou `repli`. */
export function detailErreur(corps: unknown, repli = ""): string {
  const d = objet(corps)["detail"];
  return typeof d === "string" ? d : repli;
}

/** Corps JSON d'une réponse validé par un schéma ; `null` si la réponse manque, est en échec ou ne correspond pas. */
export async function lireSchema<T>(res: Response | null, schema: ZodType<T>): Promise<T | null> {
  if (!res) return null;
  const chemin = cheminReponse(res);
  if (!res.ok) {
    journal.warnThrottled("http:" + cleRoute(chemin), `[http] ${chemin} answered HTTP ${res.status}`);
    return null;
  }
  const lu = schema.safeParse(await corpsJson(res));
  if (lu.success) return lu.data;
  const champs = lu.error.issues.map((i) => `${i.path.join(".")}:${i.code}`).join(", ");
  journal.warnThrottled(
    "schema:" + cleRoute(chemin),
    `[http] ${chemin} response does not match its schema (${champs})`,
  );
  return null;
}

/** Comme `lireSchema`, mais une réponse absente, en échec ou hors schéma appelle `signaler` (l'utilisateur doit le voir). */
export async function lireSchemaOuSignaler<T>(
  res: Response | null,
  schema: ZodType<T>,
  signaler: () => void,
): Promise<T | null> {
  const lu = await lireSchema(res, schema);
  if (lu === null) signaler();
  return lu;
}
