// SPDX-License-Identifier: MIT
/** apps/core/src/images/enhance-target.ts — the main model that rewrites an image request: the one the account picked in the chat, with the same access rules as a text turn (409 otherwise). */
import { HttpError } from "@elpis/common";
import type { Base } from "@elpis/db";

import { journal } from "../journal";
import { canUseEngine } from "../llm/acces-moteurs";
import { EngineUnavailable, resolveLlmTarget } from "../llm/cible";
import type { LlmTarget } from "../llm/cible";
import { BUILTIN_KEY, connectorKey } from "../llm/moteurs";

const log = journal("image");

/** The model picked in the chat: no connector means the built-in server. */
export interface PickedModel {
  readonly model: string | null;
  readonly connector_id: number | null;
}

export async function resolveEnhanceTarget(base: Base, uid: number, picked: PickedModel): Promise<LlmTarget> {
  const cid = picked.connector_id;
  let target: LlmTarget;
  try {
    target = await resolveLlmTarget(uid, cid, picked.model, { strict: true });
  } catch (e) {
    if (e instanceof EngineUnavailable)
      throw new HttpError(409, { code: "engine_unavailable", reason: e.reason, message: e.message });
    throw e;
  }
  let allowed: boolean;
  try {
    allowed = await canUseEngine(base, uid, cid ? connectorKey(cid) : BUILTIN_KEY);
  } catch (e) {
    log.warn(`[image.engine_access] engine access check failed (${String(e)}): refused`);
    throw new HttpError(503, {
      code: "engine_unavailable",
      reason: "access_check_failed",
      message: "Contrôle d'accès au serveur indisponible, réessayez.",
    });
  }
  if (!allowed)
    throw new HttpError(409, {
      code: "engine_unavailable",
      reason: "forbidden",
      message: "Ce serveur ne vous est pas ouvert.",
    });
  return target;
}
