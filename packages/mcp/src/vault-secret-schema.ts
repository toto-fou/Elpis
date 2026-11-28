// SPDX-License-Identifier: MIT
/** packages/mcp/src/vault-secret-schema.ts — the value of an MCP server's vault secret as `secretsEnJson` writes it: the token, and header and environment pairs as a list of `{name, value}` or as an object of name to value. */
import { z } from "zod";

const pair = z.object({ name: z.string().min(1), value: z.string() });

const pairs = z.union([
  z.array(pair),
  z
    .record(z.string().min(1), z.string())
    .transform((o) => Object.entries(o).map(([name, value]) => ({ name, value }))),
]);

export const vaultSecretSchema = z.object({
  auth: z.string().default(""),
  headers: pairs.default([]),
  env: pairs.default([]),
});
