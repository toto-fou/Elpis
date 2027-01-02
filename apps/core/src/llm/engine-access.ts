// SPDX-License-Identifier: MIT
/** apps/core/src/llm/engine-access.ts — the inference servers an account may use, and whether it may load their models. */
import type { Dict } from "@elpis/common";
import { covers, resolveRight } from "@elpis/contracts";
import type { Executeur } from "@elpis/db";

import { accessUnchecked, lastRules, rightOf } from "../accounts/rights";
import { parseId } from "./identifiers";
import { BUILTIN_KEY, connectorKey, parseEngineKey } from "./moteurs";
import type { PortAccesMoteurs } from "./ports";

export const canManageModels = (base: Executeur, uid: number): Promise<boolean> =>
  rightOf(base, uid, "manage_models");

/** Whether an account may use a server (on or off): a personal connector belongs to its owner alone, the others follow the rules; a check that could not conclude is a 503 `access_check_failed`. */
export async function canUseEngine(base: Executeur, uid: number, key: string): Promise<boolean> {
  const [kind, id] = parseEngineKey(key) ?? [];
  if (kind === undefined) return false;
  if (kind === "conn") {
    let row: { scope: unknown; owner_user_id: unknown } | undefined;
    try {
      row = await base.get("SELECT scope, owner_user_id FROM llm_connectors WHERE id=?", [id]);
    } catch (e) {
      throw accessUnchecked(`connector ${id}`, e);
    }
    if (row?.scope === "user") return parseId(row.owner_user_id) === uid;
    if (row?.scope !== "shared") return false;
  }
  return covers(await rightOf(base, uid, "engines"), kind === "conn" ? connectorKey(id) : BUILTIN_KEY);
}

/** The shared connectors an account may use. */
export async function openConnectors(base: Executeur, uid: number, rows: readonly Dict[]): Promise<Dict[]> {
  const open = await rightOf(base, uid, "engines");
  return rows.filter((row) => covers(open, connectorKey(Number(row["id"]))));
}

/** Answer given at once to the broadcasts, from the last rules read: open until they are; a connector is answered by its own route. */
export const engineAccessPort = (base: Executeur): PortAccesMoteurs => ({
  peutUtiliserMoteur(uid, key) {
    const rules = lastRules(base, uid);
    return rules === undefined || covers(resolveRight("engines", rules).value, key);
  },
});
