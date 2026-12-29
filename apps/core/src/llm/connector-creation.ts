// SPDX-License-Identifier: MIT
/** apps/core/src/llm/connector-creation.ts — connector added by a request, of an account or of the console: stored with its key, then written to the security log. */
import type { Dict } from "@elpis/common";
import type { Base } from "@elpis/db";
import type { FastifyRequest } from "fastify";

import { auditerRequete, requestActor } from "../audit-log/auditer";
import { refusStockage } from "./cle-coffre";
import { createConnector } from "./connecteurs";
import type { ChampsConnecteur } from "./connecteurs";
import { invalidateCache } from "./fenetre-contexte";

/** Connector created with the scope and the owner its route gives; a failed write says why, never the key. */
export async function addConnector(base: Base, req: FastifyRequest, c: ChampsConnecteur): Promise<Dict> {
  let id: number;
  try {
    id = await createConnector(base, c, requestActor(req));
  } catch (e) {
    throw refusStockage("Cannot store the connector", e);
  }
  auditerRequete(req, "llm.connector.create", {
    connector_id: id,
    provider_type: c.provider_type,
    scope: c.scope,
  });
  invalidateCache();
  return { ok: true, id };
}
