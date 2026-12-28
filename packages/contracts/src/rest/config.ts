// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/config.ts — public configuration of the instance (`/api/public-config`). */
import { z } from "zod";

/** Blocs libres venus de `config.json` (`welcome`, `app_info`, `login_page`) : les clés listées sont celles du défaut. */
export const schemaAccueilPublic = z.looseObject({
  type: z.string(),
  icon: z.string(),
  size: z.number(),
  width: z.number(),
  height: z.number(),
  image_b64: z.string(),
});
export const schemaInfosApplication = z.looseObject({
  name: z.string(),
  version: z.string(),
  team_name: z.string(),
  engine: z.string(),
  description: z.string(),
  icon_type: z.string(),
  icon: z.string(),
  icon_color: z.string(),
  icon_bg: z.string(),
  logo_b64: z.string(),
});
export const schemaPageConnexion = z.looseObject({
  title: z.string(),
  subtitle: z.string(),
  icon_type: z.string(),
  icon: z.string(),
  icon_color: z.string(),
  icon_bg: z.string(),
  logo_b64: z.string(),
  bg_color: z.string(),
  card_color: z.string(),
  text_color: z.string(),
  btn_color: z.string(),
});
export const schemaReponseConfigPublique = z.object({
  welcome: schemaAccueilPublic,
  app_info: schemaInfosApplication,
  /** Logo de l'application et avatar de l'assistant : `/api/app-logo?v=<empreinte>` si l'administrateur en a chargé un, sinon celui d'Elpis. */
  app_logo_url: z.string(),
  login_page: schemaPageConnexion,
  /** Interface language of the instance and whether languages in progress are offered. */
  i18n: z.object({ default_language: z.string(), preview: z.boolean() }),
  admin_url: z.string(),
  main_url: z.string(),
  app_mode: z.enum(["main", "admin"]),
  /** Fournisseurs SSO actifs : identifiant et libellé, rien d'autre ; absent sans fournisseur. */
  login_methods: z.array(z.object({ id: z.string(), label: z.string() })).optional(),
  /** Origine de l'adresse publique réglée, présente seulement quand un fournisseur SSO est actif. */
  auth_origin: z.string().optional(),
  features: z.object({
    agents: z.boolean(),
    office_preview: z.boolean(),
    voice_stt: z.boolean(),
    voice_tts: z.boolean(),
  }),
});
export type ReponseConfigPublique = z.infer<typeof schemaReponseConfigPublique>;
