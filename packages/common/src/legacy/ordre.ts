// SPDX-License-Identifier: MIT
/** packages/common/src/legacy/ordre.ts — Python's insertion order of the keys a JavaScript object orders otherwise (integer keys first). */
import { estCleEntiere } from "../ordre";

const ordresDesCles = new WeakMap<object, { liste: string[]; vues: Set<string> }>();

/** Retient l'ordre d'insertion Python de `cles` si JS le perdrait. */
export function noterOrdreDesCles(objet: object, cles: readonly string[]): void {
  if (cles.some(estCleEntiere)) ordresDesCles.set(objet, { liste: [...cles], vues: new Set(cles) });
}

/** Avant l'ajout de `cle` : la place Python d'une nouvelle clé est la dernière, même entière. */
export function noterCleAjoutee(objet: object, cle: string): void {
  if (Object.hasOwn(objet, cle)) return;
  const ordre = ordresDesCles.get(objet);
  if (ordre !== undefined) {
    if (ordre.vues.has(cle)) ordre.liste.splice(ordre.liste.indexOf(cle), 1);
    ordre.liste.push(cle);
    ordre.vues.add(cle);
  } else if (estCleEntiere(cle)) {
    const cles = Object.keys(objet);
    if (cles.length > 0) noterOrdreDesCles(objet, [...cles, cle]);
  }
}

/** Clés dans l'ordre Python : l'ordre retenu (clés encore présentes), puis celles ajoutées sans `poserCle`. */
export function clesOrdonnees(objet: object): readonly string[] {
  const cles = Object.keys(objet);
  const ordre = ordresDesCles.get(objet);
  if (ordre === undefined) return cles;
  const presentes = new Set(cles);
  const sortie = ordre.liste.filter((cle) => presentes.has(cle));
  for (const cle of cles) if (!ordre.vues.has(cle)) sortie.push(cle);
  return sortie;
}
