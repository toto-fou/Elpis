// SPDX-License-Identifier: MIT
/** packages/http/src/legacy/index.ts — entry of @elpis/http/legacy: the Python-shaped HTTP layer (Pydantic-lax schemas, FastAPI inputs, `json.loads` bodies, Python JSON replies) only the frozen zones import. */
export { corpsJson, corpsJsonValeurs } from "./corps";
export { py, SchemaPy, valider, validerPy } from "./pydantic";
export type { Champs, ErreurPy } from "./pydantic";
export { reponseJsonPy } from "./reponses";
export { entrees } from "./validation";
