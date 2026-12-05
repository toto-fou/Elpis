// SPDX-License-Identifier: MIT
/** packages/mcp-tools/test/index.ts — the `@elpis/mcp-tools/test` entry: helpers, differential runner, golden readers, host goldens and the argument-schema agreement. */
export {
  ClientBrut,
  CATEGORIE_TACHES,
  CATEGORIE_MEMOIRE,
  outilsTodo,
  outilsMemoire,
  outilsGit,
} from "./aides";
export { evenements, rejouer, demarrerTs, ecarts } from "./differentiel";
export type { Etape, Cible } from "./differentiel";
export { CHEMINS_GOLDENS, lireGolden, SIGNATURES_REELLES, famillesTodoMemory } from "./familles-test";
export { argumentsRequis, hoteDesGoldens } from "./hote-goldens";
export type { Traitement, HoteGoldens } from "./hote-goldens";
export { argumentsDisagreements } from "./tool-arguments-agreement";
