// SPDX-License-Identifier: MIT
/** apps/core/src/llm/engine-policy-schema.ts — the `can_manage_models` column of `llm_engine_policies` read as a flag: `null` inherits, a boolean or a number is its truth, anything else refuses. */
import { warnThrottled } from "@elpis/common";
import { z } from "zod";

import { journal } from "../journal";

const log = journal("engine_access");

const manageFlagSchema = z.union([
  z.boolean(),
  z.number().transform((n) => n !== 0),
  z.bigint().transform((n) => n !== 0n),
]);

class StoredPolicyError extends Error {
  override name = "StoredPolicyError";
}

/** `null` when the column holds no value (the account inherits); a stored form that is not a boolean or a number reads as not allowed, warned once. */
export function readManageFlag(raw: unknown): boolean | null {
  if (raw === null || raw === undefined) return null;
  const parsed = manageFlagSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  warnThrottled(
    "[engine_access] can_manage_models unreadable, read as not allowed",
    new StoredPolicyError("can_manage_models is neither a boolean nor a number"),
    log,
  );
  return false;
}
