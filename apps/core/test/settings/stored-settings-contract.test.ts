// SPDX-License-Identifier: MIT
/** apps/core/test/settings/stored-settings-contract.test.ts — the stored settings schema and the PUT contract never declare one key with two types. */
import { parseStoredSettings } from "@elpis/auth";
import { schemaCorpsReglages } from "@elpis/contracts";
import { describe, expect, it } from "vitest";
import { z } from "zod";

type Kind = "boolean" | "number" | "string";

/** A value of the type the contract declares for a key, and one of another type, or `null` when the contract accepts anything. */
function samples(schema: z.ZodType): { valid: unknown; other: unknown } | null {
  const js = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as {
    type?: Kind;
    enum?: string[];
  };
  if (js.type === "boolean") return { valid: true, other: "x" };
  if (js.type === "number") return { valid: 1.5, other: "x" };
  if (js.type === "string") return { valid: js.enum?.[0] ?? "x", other: 5 };
  return null;
}

/** Keys the stored schema leaves opaque: values other lots own, or that their reader validates. */
const OPAQUE = ["mcp_servers", "shared_mcp_visible", "custom_agents", "image_prefs"];

describe("stored settings schema and PUT contract", () => {
  const contract = schemaCorpsReglages.shape as Record<string, z.ZodType>;

  it("a key both declare reads a value of the contract's type and refuses another type", () => {
    let shared = 0;
    for (const [key, schema] of Object.entries(contract)) {
      const kinds = samples(schema);
      const declared = (value: unknown): boolean => key in parseStoredSettings({ [key]: value }).settings;
      if (kinds === null || OPAQUE.includes(key)) continue;
      if (!declared(kinds.valid)) continue;
      shared++;
      expect(parseStoredSettings({ [key]: kinds.valid }).fallbacks, `${key} reads its own type`).toEqual([]);
      expect(
        parseStoredSettings({ [key]: kinds.other }).fallbacks,
        `${key} refuses another type`,
      ).not.toEqual([]);
    }
    expect(shared).toBeGreaterThan(15);
  });

  it("the opaque keys the contract types still read any value", () => {
    for (const key of OPAQUE) expect(parseStoredSettings({ [key]: 5 }).fallbacks, key).toEqual([]);
  });
});
