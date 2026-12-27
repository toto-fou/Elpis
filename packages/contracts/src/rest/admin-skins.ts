// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/admin-skins.ts — console: skins (activation, default, editor, zip import, detail); the zip export is not JSON. */
import { z } from "zod";

import { schemaSkin } from "./apparence";
import { dictionnaire } from "./commun";

export const schemaSkinConsole = schemaSkin.extend({
  enabled: z.boolean(),
  source: z.enum(["builtin", "plugin"]),
  is_default: z.boolean(),
  locked: z.boolean(),
  enabled_by_default: z.boolean(),
  version: z.string(),
  author: z.string(),
  license: z.string(),
});
export type SkinConsole = z.infer<typeof schemaSkinConsole>;

export const schemaReponseSkinsConsole = z.object({
  skins: z.array(schemaSkinConsole),
  default: z.string(),
  /** Every account gets the default skin. */
  enforced: z.boolean(),
});
/** Response to a write: the full list is returned with the affected skin. */
export const schemaReponseSkinEcrit = schemaReponseSkinsConsole.extend({
  ok: z.literal(true),
  skin: schemaSkinConsole,
});
export const schemaReponseSkinSupprime = schemaReponseSkinsConsole.extend({ ok: z.literal(true) });

/** `enabled`: `{id: boolean}` object; an absent field is left as it is. */
export const schemaCorpsEtatSkins = z.object({
  enabled: z.record(z.string(), z.boolean()).optional(),
  default: z.string().optional(),
  enforced: z.boolean().optional(),
});

export const schemaJetonsSkin = z.object({
  light: z.record(z.string(), z.string()),
  dark: z.record(z.string(), z.string()).optional(),
});
/** `update` true modifies an existing skin; empty `css` removes the stylesheet, `editeur_css` that of the editor (absent: unchanged). */
export const schemaCorpsSkinEditeur = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string().optional(),
  version: z.string().optional(),
  author: z.string().optional(),
  license: z.string().optional(),
  darkBase: z.boolean().optional(),
  swatch: z.array(z.string()),
  tokens: schemaJetonsSkin,
  brand: dictionnaire.nullable().optional(),
  css: z.string().optional(),
  editeur_css: z.string().optional(),
  update: z.boolean().optional(),
});
export const schemaDetailSkin = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string(),
  version: z.string(),
  author: z.string(),
  license: z.string(),
  darkBase: z.boolean(),
  swatch: z.array(z.string()),
  tokens: schemaJetonsSkin,
  brand: dictionnaire,
  css: z.string(),
  /** Editor sheet tied to the skin, if the folder has one. */
  editeur_css: z.string().optional(),
  assets: z.array(z.string()),
});
export type DetailSkin = z.infer<typeof schemaDetailSkin>;
