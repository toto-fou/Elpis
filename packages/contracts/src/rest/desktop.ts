// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/desktop.ts — the account's desktop machines and its active target (`/api/desktop/*`). */
import { z } from "zod";

import { entier } from "./commun";

const desktopTargetSchema = z.object({ name: z.string(), os: z.string(), default: z.boolean() });
export const desktopTargetsResponseSchema = z.object({
  targets: z.array(desktopTargetSchema),
  count: entier,
});

/** An empty `target`: no machine chosen. */
export const activeDesktopTargetResponseSchema = z.object({ target: z.string().nullable() });
export const activeDesktopTargetBodySchema = z.object({ target: z.string() });
export const activeDesktopTargetSetSchema = z.object({ ok: z.literal(true), target: z.string() });
