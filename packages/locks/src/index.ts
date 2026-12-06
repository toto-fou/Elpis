// SPDX-License-Identifier: MIT
/** packages/locks/src/index.ts — entry point of @elpis/locks: elpis.verrou.v1.1 file protocol shared with the Python services. */
export {
  avecVerrou,
  avecVerrouSync,
  cheminVerrou,
  definirProcessus,
  identiteMachine,
  nomProcessus,
  PEREMPTION_DEFAUT_MS,
  pidVivant,
  SUFFIXE_PERIME,
  SUFFIXE_REPRISE,
  VerrouFichier,
  VerrouOccupe,
  VERSION,
} from "./verrou";
export type { OptionsVerrou } from "./verrou";
export { brancherJournal } from "./ports";
export type { FabriqueJournal, Journal } from "./ports";
export * from "./distants";
export * from "./balayage";
