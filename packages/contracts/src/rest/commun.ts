// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/commun.ts — bricks of the REST contracts: whole numbers, timestamps, `{ok: true}` acknowledgements. */
import { z } from "zod";

export const entier = z.number().int();
/** Seconds since the epoch, float (`1700000000.0` arrives as `1700000000`). */
export const horodatage = z.number();
export const dictionnaire = z.record(z.string(), z.unknown());

export const schemaOk = z.object({ ok: z.literal(true) });
