// SPDX-License-Identifier: MIT
/** packages/db/src/access-rules.ts — migration 0035_access_rules: the servers opened to a group or an account, and the network profile and quota kept in the settings of an account, copied into `access_rules`; the old places stay, for a return to an earlier version. */
import { estDict, parseStoredJson } from "@elpis/common";

import type { Executeur } from "./base";
import type { Migration } from "./migration";
import { hasTable } from "./schema";

/** JSON of a column, `undefined` when it holds none that reads. */
function stored(text: unknown): unknown {
  if (typeof text !== "string") return undefined;
  try {
    return parseStoredJson(text);
  } catch (e) {
    if (e instanceof SyntaxError) return undefined;
    throw e;
  }
}

/** Rule of the servers: a list that does not read opens none. */
const engines = (text: unknown) => {
  const keys = stored(text);
  return Array.isArray(keys) ? keys.filter((key) => typeof key === "string") : [];
};

/** Rules an account had in its settings: an imposed profile that does not read, like settings that do not, is the isolated one. */
function ofSettings(text: unknown): Record<string, unknown> {
  const settings = stored(text);
  if (!estDict(settings)) return text ? { network: "isolated" } : {};
  const { forced_network_profile_id: forced, sandbox_quota_mb: quota } = settings;
  const network = typeof forced === "string" ? forced.trim() : forced == null ? "" : "isolated";
  return {
    ...(network && { network }),
    ...(typeof quota === "number" && { disk: Math.max(0, Math.trunc(quota)) }),
  };
}

export const MIGRATION_ACCESS_RULES: Migration = {
  name: "0035_access_rules",
  tables: [],
  async migrer(x: Executeur) {
    const rules = new Map<string, Record<string, unknown>>();
    for (const { id, settings_json } of await x.all<{ id: number; settings_json: unknown }>(
      "SELECT id, settings_json FROM users",
    ))
      rules.set(`user:${id}`, ofSettings(settings_json));
    if (await hasTable(x, "llm_engine_policies"))
      for (const row of await x.all("SELECT * FROM llm_engine_policies")) {
        const holder = `${String(row["principal_type"])}:${String(row["principal_id"])}`;
        rules.set(holder, {
          ...rules.get(holder),
          ...(row["engine_keys"] !== null && { engines: engines(row["engine_keys"]) }),
          ...(row["can_manage_models"] !== null && { manage_models: Number(row["can_manage_models"]) > 0 }),
        });
      }
    for (const [holder, given] of rules)
      if (Object.keys(given).length)
        await x.run("INSERT INTO access_rules(holder, rules) VALUES(?, ?)", [holder, JSON.stringify(given)]);
  },
};
