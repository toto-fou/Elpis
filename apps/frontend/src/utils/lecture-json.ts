// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/lecture-json.ts — lecture défensive d'un JSON reçu en `unknown` : accès typés avec repli, sans exception. */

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
