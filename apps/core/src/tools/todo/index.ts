// SPDX-License-Identifier: MIT
/** apps/core/src/tools/todo/index.ts — logique pure de l'outil `todowrite` (normalisation, résultat, corps) à brancher sur le socle MCP. */
export { dependancesTodo, todoItemDump, todowrite } from "./ecriture";
export type { DependancesTodo } from "./ecriture";
export {
  coerce,
  normalize,
  normStatus,
  normText,
  signature,
  similar,
  strictItemSchema,
} from "./normalisation";
export { buildResult } from "./resultat";
