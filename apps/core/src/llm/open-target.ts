// SPDX-License-Identifier: MIT
/** apps/core/src/llm/open-target.ts — the model server an account picked for a request (text turn, compaction, image request), once its access is checked. */
import { HttpError } from "@elpis/common";
import type { Base } from "@elpis/db";

import { t } from "../language";
import { exigerMoteurOuvert } from "./acces-moteurs";
import { EngineUnavailable, resolveLlmTarget } from "./cible";
import type { LlmTarget } from "./cible";
import { BUILTIN_KEY, connectorKey } from "./moteurs";

/** Target of a connector (none: the built-in server); 409 when it is unavailable or closed to this account, 503 when the check could not conclude. */
export async function resolveOpenTarget(
  base: Base,
  uid: number,
  cid: number | null,
  model: string | null,
): Promise<LlmTarget> {
  let target: LlmTarget;
  try {
    target = await resolveLlmTarget(uid, cid, model, { strict: true });
  } catch (e) {
    if (e instanceof EngineUnavailable)
      throw new HttpError(409, { code: "engine_unavailable", reason: e.reason, message: e.message });
    throw e;
  }
  if (!(await exigerMoteurOuvert(base, uid, cid ? connectorKey(cid) : BUILTIN_KEY)))
    throw new HttpError(409, {
      code: "engine_unavailable",
      reason: "forbidden",
      message: t("server:engine_access.forbidden"),
    });
  return target;
}
