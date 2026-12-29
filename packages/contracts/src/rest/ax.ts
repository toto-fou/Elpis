// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/ax.ts — AX memory of the sites (`/api/ax/*`): sites learnt, tree as text, credentials, purges. */
import { z } from "zod";

import { entier } from "./commun";

export const schemaSiteAx = z.object({
  site: z.string(),
  elements: entier,
  regions: entier,
  paths: entier,
  transitions: entier,
  has_credentials: z.boolean(),
  cred_username: z.string().nullable(),
  cred_origin: z.string().nullable(),
  cred_use_count: entier,
  last_activity: z.number().nullable(),
});
export const schemaReponseSitesAx = z.object({ sites: z.array(schemaSiteAx), count: entier });

export const schemaReponseArbreAsciiAx = z.object({ site: z.string(), ascii: z.string() });

export const schemaSuppressionsAx = z.object({
  nodes: entier,
  selectors: entier,
  transitions: entier,
  credentials: entier,
});
export const schemaReponseSuppressionSiteAx = z.object({ deleted: schemaSuppressionsAx });
export const schemaReponseSuppressionLotAx = z.object({
  deleted: schemaSuppressionsAx.extend({ sites_processed: entier }),
});
export const schemaReponseIdentifiantsAx = z.object({ deleted: entier });
export const schemaReponsePerimeAx = z.object({ marked: entier });
export const schemaReponsePerimeLotAx = z.object({ marked: entier, sites_processed: entier });
export const schemaCorpsLotAx = z.object({
  sites: z.array(z.string()),
  include_credentials: z.boolean().optional(),
});
