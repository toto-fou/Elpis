// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/api.ts — Studio `/api/desktop/*` responses: success JSON validated by the C2 schemas, error body returned as it is. */
import {
  schemaReponseActionBureau,
  schemaReponseCaptureBureau,
  schemaReponseCibleActive,
  schemaReponseCiblesBureau,
  schemaReponseChoixEcran,
  schemaReponseEcransBureau,
  schemaReponseEtatExecutionBureau,
  schemaReponseExecutionBureau,
  schemaReponseLancementBureau,
  schemaReponseLectureBureau,
  schemaReponseMatriceBureau,
} from "@elpis/contracts";

import { t } from "../../platform/i18n";

const SCHEMAS = {
  targets: schemaReponseCiblesBureau,
  activeTarget: schemaReponseCibleActive,
  capture: schemaReponseCaptureBureau,
  screens: schemaReponseEcransBureau,
  screenChoice: schemaReponseChoixEcran,
  read: schemaReponseLectureBureau,
  action: schemaReponseActionBureau,
  launch: schemaReponseLancementBureau,
  execution: schemaReponseExecutionBureau,
  state: schemaReponseEtatExecutionBureau,
  matrix: schemaReponseMatriceBureau,
} as const;

export type DesktopKey = keyof typeof SCHEMAS;
/** JSON body of a response (`{}` without a response); a success outside the contract becomes a failure `reponse_invalide`. */
export type DesktopReader = (r: Response | null, key: DesktopKey) => Promise<Record<string, unknown>>;

export const readDesktopJson: DesktopReader = async (r, key) => {
  if (!r) return {};
  const raw = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (r.ok && !SCHEMAS[key].safeParse(raw).success)
    return { ok: false, error: "reponse_invalide", message: t("studio:errors.invalid_response") };
  return raw;
};
