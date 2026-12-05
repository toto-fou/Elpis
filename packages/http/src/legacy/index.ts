// SPDX-License-Identifier: MIT
/** packages/http/src/legacy/index.ts — entry of @elpis/http/legacy: the Python-shaped HTTP layer (Pydantic-lax schemas, FastAPI inputs, `json.loads` bodies, Python JSON replies) only the frozen zones import. */
export { corpsJson, corpsJsonValeurs, lireCorps } from "./corps";
export { erreurValidation, horsBornes, py, SchemaPy, valider, validerPy } from "./pydantic";
export type {
  Champs,
  ContraintesFlottant,
  ContraintesNombre,
  ContraintesTaille,
  ErreurPy,
  OptionsModele,
  Sortie,
  SortieChamps,
} from "./pydantic";
export { reponseJsonPy } from "./reponses";
export { entrees } from "./validation";
export type { Entrees, SpecEntrees } from "./validation";
