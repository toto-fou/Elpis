// SPDX-License-Identifier: MIT
/** packages/mcp-tools/test/index.ts — the `@elpis/mcp-tools/test` entry: helpers, differential runner, golden readers, host goldens, the argument-schema agreement and a call made with a client's token. */
export {
  ClientBrut,
  CATEGORIE_TACHES,
  CATEGORIE_MEMOIRE,
  outilsTodo,
  outilsMemoire,
  gitTools,
} from "./aides";
export { evenements, rejouer, demarrerTs, ecarts } from "./differentiel";
export type { Etape, Cible } from "./differentiel";
export { CHEMINS_GOLDENS, lireGolden, SIGNATURES_REELLES, famillesTodoMemory } from "./familles-test";
export { requiredArguments as argumentsRequis, goldenHost as hoteDesGoldens } from "./golden-host";
export type { Answer as Traitement, GoldenHost as HoteGoldens } from "./golden-host";
export { argumentsDisagreements } from "./tool-arguments-agreement";
export { avecJeton as withToken } from "../src/contexte";
