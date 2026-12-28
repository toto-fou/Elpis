// SPDX-License-Identifier: MIT
/** packages/locks/src/index.ts — entry point of @elpis/locks: elpis.verrou.v1.1 file protocol, shared by every process of the application. */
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
} from "./verrou";
export { brancherJournal } from "./ports";
export * from "./distants";
export * from "./balayage";
