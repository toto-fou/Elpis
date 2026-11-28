// SPDX-License-Identifier: MIT
/** apps/toolhost/src/rappel-schema.ts — the reply of the core's quota route (`GET /api/internal/sandbox/quota`): `quota_mb` is a number of megabytes (the account setting is any number), or null (or absent) when the account has no override. */
import { z } from "zod";

export const quotaReplySchema = z.object({ quota_mb: z.number().nullish() });
