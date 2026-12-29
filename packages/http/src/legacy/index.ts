// SPDX-License-Identifier: MIT
/** packages/http/src/legacy/index.ts — entry of @elpis/http/legacy: what the frozen zones still import of the Python-shaped layer (Pydantic-lax argument types, Python JSON replies). */
export { py, SchemaPy, validerPy } from "./pydantic";
export type { Champs, ErreurPy } from "./pydantic";
export { reponseJsonPy } from "./reponses";
