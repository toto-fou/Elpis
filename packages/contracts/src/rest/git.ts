// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/git.ts — comptes git du compte (`/api/git/connectors*`) : portée sur un hôte (tout l'hôte, une organisation ou un dépôt), jeton en écriture seule, test et dépôts côté serveur. */
import { z } from "zod";

import { dictionnaire, entier, horodatage } from "./commun";

export const schemaConnecteurGit = z.object({
  id: entier,
  owner_user_id: entier,
  provider_type: z.string(),
  host: z.string(),
  /** `""` : tout l'hôte ; chemin d'une organisation ou d'un dépôt ; `null` : sans portée (compte inactif). */
  path: z.string().nullable(),
  api_base: z.string(),
  label: z.string(),
  username: z.string(),
  token_scheme: z.string(),
  created_at: horodatage,
  updated_at: horodatage,
  last_used: horodatage.nullable(),
  has_token: z.boolean(),
  /** The vault holds a token for this connector but cannot decrypt it (key changed): not the same as no token. */
  token_unreadable: z.boolean().optional(),
  /** Jeton importé du bac, à vérifier par son propriétaire avant de servir. */
  to_verify: z.boolean().optional(),
});
export type ConnecteurGit = z.infer<typeof schemaConnecteurGit>;
export const schemaReponseConnecteursGit = z.object({
  connectors: z.array(schemaConnecteurGit),
  provider_types: z.array(z.string()),
});

/** `null` stands for an absent field. */
export const schemaCorpsAnalyseUrlGit = z.object({
  url: z.string().nullable().optional(),
  provider_type: z.string().nullable().optional(),
});
/** Analyse d'une URL de dépôt : hôte, chemin du dépôt (vide s'il ne se lit pas), type détecté et base d'API ; `{ok: false}` si l'URL ne dit rien. */
export const schemaReponseAnalyseUrlGit = z.union([
  z.object({
    ok: z.literal(true),
    host: z.string(),
    path: z.string(),
    detected_provider_type: z.string(),
    api_base: z.string(),
    scheme: z.string(),
  }),
  z.object({ ok: z.literal(false) }),
]);

/** `null` stands for an absent optional field (`path`: the whole host). */
export const schemaCorpsConnecteurGit = z.object({
  provider_type: z.string(),
  host: z.string(),
  path: z.string().nullable().optional(),
  token: z.string(),
  api_base: z.string().nullable().optional(),
  label: z.string().nullable().optional(),
  username: z.string().nullable().optional(),
});
/** Partial update: an absent field is unchanged; `null` clears a text field, keeps `path` and `token`. */
export const schemaCorpsMajConnecteurGit = z.object({
  provider_type: z.string().nullable().optional(),
  host: z.string().nullable().optional(),
  path: z.string().nullable().optional(),
  token: z.string().nullable().optional(),
  api_base: z.string().nullable().optional(),
  label: z.string().nullable().optional(),
  username: z.string().nullable().optional(),
});
export const schemaReponseConnecteurGitCree = z.object({ ok: z.literal(true), id: entier });

/** Dépôts visibles par le jeton ; hors garde SSRF ou API absente : `{ok: false, error}`. */
export const schemaReponseDepotsGit = z.looseObject({
  ok: z.boolean(),
  error: z.string().optional(),
  host: z.string().optional(),
  repos: z.array(dictionnaire).optional(),
});
export const schemaReponseEssaiGit = z.looseObject({
  ok: z.boolean(),
  error: z.string().optional(),
  hint: z.string().optional(),
  host: z.string().optional(),
  api_base: z.string().optional(),
});
