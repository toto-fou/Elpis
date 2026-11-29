// SPDX-License-Identifier: MIT
/** apps/core/src/index.ts — API du core pour les tests et les autres paquets. */
export { creerApp } from "./app";
export type { Extension, OptionsApp } from "./app";
export { composer, configurerAuditDuCore } from "./composition";
export type { Composition } from "./composition";
export { CycleDeVie } from "./cycle";
export { Journal, journal } from "./journal";
export { resoudreModeApp } from "./mode";
export type { ModeApp } from "./mode";
export { monterFamilles } from "./routes";
export type { Acces, DefinitionRoute, Famille, Garde, Gardes, RouteMontee, Traitement } from "./routes";
export { adresseEcoute } from "./ecoute";
