// SPDX-License-Identifier: MIT
/** apps/core/test/accounts/stored-settings-contract.test.ts — the stored settings schema and the PUT contract never declare one key with two types, and every key a helper reads is in the schema. */
import { storedSettingsSchema } from "@elpis/auth";
import { schemaCorpsReglages } from "@elpis/contracts";
import { describe, expect, it } from "vitest";
import { z } from "zod";

/** JSON types a schema accepts as input; `any` when it accepts everything. */
function kinds(schema: z.ZodType): Set<string> {
  const walk = (js: Record<string, unknown>): string[] => {
    const alternatives = js["anyOf"];
    if (Array.isArray(alternatives)) return alternatives.flatMap((a) => walk(a as Record<string, unknown>));
    if (typeof js["type"] === "string") return [js["type"]];
    if (Array.isArray(js["enum"])) return ["string"];
    if (js["const"] !== undefined) return [typeof js["const"] === "number" ? "number" : "string"];
    return ["any"];
  };
  return new Set(
    walk(z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>),
  );
}

/** Keys the server owns or the contract leaves to the frontend: not in the PUT shape. */
const NOT_IN_PUT = ["forced_network_profile_id", "network_profile_id", "sandbox_quota_mb"];
/** Values other lots own: opaque in the stored schema, typed in the PUT shape. */
const OPAQUE = ["mcp_servers", "shared_mcp_visible", "custom_agents", "image_prefs"];

describe("stored settings schema and PUT contract", () => {
  const stored = storedSettingsSchema.shape as Record<string, z.ZodType>;
  const contract = schemaCorpsReglages.shape as Record<string, z.ZodType>;

  it("every key is either in the PUT shape or listed as not writable", () => {
    for (const key of Object.keys(stored))
      expect(Object.hasOwn(contract, key) || NOT_IN_PUT.includes(key), key).toBe(true);
    for (const key of NOT_IN_PUT) expect(Object.hasOwn(contract, key), key).toBe(false);
  });

  it("a key shared by both accepts the types the contract declares (no second type)", () => {
    for (const key of Object.keys(stored).filter((k) => Object.hasOwn(contract, k))) {
      const wire = kinds(contract[key] as z.ZodType);
      const store = kinds(stored[key] as z.ZodType);
      if (OPAQUE.includes(key)) {
        expect(store.has("any"), key).toBe(true);
        continue;
      }
      for (const kind of wire) expect(store.has(kind) || store.has("any"), `${key}: ${kind}`).toBe(true);
    }
  });

  it("keys read by the helpers that still take a plain record are in the schema", () => {
    const readBy: Record<string, string[]> = {
      compactionActive: ["compression_enabled"],
      resolveThreshold: ["compression_threshold_pct", "compression_threshold_tokens"],
      resolveMaxRounds: ["compression_max_rounds"],
      resolvePersonal: ["mcp_servers"],
      resolveForAgents: ["mcp_servers", "shared_mcp_visible"],
      rehydrateMcpSecrets: ["mcp_servers", "shared_mcp_visible"],
      agentSaveAndTurnExecution: ["custom_agents", "image_prefs"],
    };
    for (const [helper, keys] of Object.entries(readBy))
      for (const key of keys) expect(Object.hasOwn(stored, key), `${helper}: ${key}`).toBe(true);
  });
});
