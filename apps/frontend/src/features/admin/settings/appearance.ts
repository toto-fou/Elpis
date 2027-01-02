// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/settings/appearance.ts — settings of the Appearance pages: identity, home screen, sign-in page, skins, language. */
import { LANGUAGES } from "@elpis/i18n";

import type { TextKey } from "../../../platform/i18n";
import { PRODUCT_VERSION } from "../../../platform/version";
import { LOGIN_COLOR_KEYS } from "../../common/login-colors";
import type { Field, Read, Setting } from "./setting";
import { PIXELS } from "./setting";

/** A part of one, written in percent. */
const SHARE = { text: "admin:units.percent", scale: 0.01 } as const;

export const identity: readonly Setting[] = [
  {
    field: "config:app_info.name",
    label: "admin:settings.identity.name",
    hint: "admin:settings.identity.name_help",
    kind: "text",
    prose: true,
    example: "Elpis",
  },
  {
    field: "config:app_info.logo_b64",
    label: "admin:settings.logo",
    hint: "admin:settings.logo_help",
    kind: "image",
    crop: true,
    along: { "config:app_info.use_welcome_image": () => false },
  },
  {
    field: "config:app_info.team_name",
    label: "admin:settings.identity.team",
    hint: "admin:settings.in_about",
    advanced: true,
    kind: "text",
    prose: true,
    placeholder: "admin:settings.optional",
  },
  {
    field: "config:app_info.description",
    label: "admin:settings.identity.description",
    hint: "admin:settings.in_about",
    advanced: true,
    kind: "text",
    prose: true,
    placeholder: "admin:settings.optional",
  },
  {
    field: "config:app_info.version",
    label: "admin:settings.identity.version",
    hint: "admin:settings.in_about",
    advanced: true,
    kind: "text",
    prose: true,
    example: PRODUCT_VERSION,
  },
  {
    field: "config:app_info.engine",
    label: "admin:settings.identity.engine",
    hint: "admin:settings.in_about",
    advanced: true,
    kind: "text",
    prose: true,
    example: "llama.cpp",
  },
];

const pictured = (read: Read): boolean => read("config:welcome.type") === "image";
const mascots = (read: Read): boolean => read("config:welcome.scene.mascottes_on") === true;
export const welcome: readonly Setting[] = [
  {
    field: "config:welcome.type",
    label: "admin:settings.welcome.visual",
    kind: "choice",
    options: [
      { value: "icon", label: "admin:settings.welcome.pictogram" },
      { value: "image", label: "admin:settings.welcome.picture" },
    ],
  },
  {
    field: "config:welcome.image_b64",
    label: "admin:settings.welcome.picture",
    hint: "admin:settings.logo_help",
    when: pictured,
    kind: "image",
  },
  {
    field: "config:welcome.icon",
    label: "admin:settings.welcome.pictogram",
    when: (read) => !pictured(read),
    kind: "icon",
  },
  {
    field: "config:welcome.scene.mascottes_on",
    label: "admin:settings.welcome.mascots",
    hint: "admin:settings.welcome.mascots_help",
    kind: "switch",
  },
  {
    field: "config:welcome.scene.mascottes_actives",
    label: "admin:settings.welcome.offered",
    when: mascots,
    kind: "chips",
    least: true,
    options: (_read, lists) => lists.mascots,
  },
  {
    field: "config:welcome.scene.mascotte_defaut",
    label: "admin:settings.welcome.first_mascot",
    hint: "admin:settings.welcome.first_mascot_help",
    advanced: true,
    when: mascots,
    kind: "choice",
    options: (read, lists) => {
      const offered = read("config:welcome.scene.mascottes_actives") as readonly unknown[];
      return lists.mascots.filter((m) => offered.includes(m.value));
    },
  },
  {
    field: "config:welcome.scene.word_scale",
    label: "admin:settings.welcome.word_size",
    advanced: true,
    when: mascots,
    kind: "number",
    min: 0.6,
    max: 1.4,
    step: 0.01,
    unit: SHARE,
  },
  {
    field: "config:welcome.scene.mascot_scale",
    label: "admin:settings.welcome.mascot_size",
    hint: "admin:settings.welcome.mascot_size_help",
    advanced: true,
    when: mascots,
    kind: "number",
    min: 0.4,
    max: 1.2,
    step: 0.01,
    unit: SHARE,
  },
  {
    field: "config:welcome.scene.motif",
    label: "admin:settings.welcome.lettering",
    advanced: true,
    when: mascots,
    kind: "choice",
    options: [
      { value: "or", label: "admin:settings.welcome.lettering_gold" },
      { value: "bloc", label: "admin:settings.welcome.lettering_block" },
      { value: "arrondi", label: "admin:settings.welcome.lettering_rounded" },
      { value: "pochoir", label: "admin:settings.welcome.lettering_stencil" },
      { value: "neon_or", label: "admin:settings.welcome.lettering_neon_gold" },
      { value: "neon", label: "admin:settings.welcome.lettering_neon" },
      { value: "fin_or", label: "admin:settings.welcome.lettering_thin_gold" },
      { value: "fin", label: "admin:settings.welcome.lettering_thin" },
      { value: "epigraphe", label: "admin:settings.welcome.lettering_epigraph" },
      { value: "grec", label: "admin:settings.welcome.lettering_greek" },
    ],
  },
  {
    field: "config:welcome.width",
    label: "admin:settings.welcome.width",
    advanced: true,
    kind: "number",
    min: 16,
    max: 2000,
    unit: PIXELS,
  },
  {
    field: "config:welcome.height",
    label: "admin:settings.welcome.height",
    advanced: true,
    when: pictured,
    kind: "number",
    min: 16,
    max: 2000,
    unit: PIXELS,
  },
];

/** The sign-in page has colours of its own. */
export const ownColors = (read: Read): boolean =>
  LOGIN_COLOR_KEYS.some((key) => read(`config:login_page.${key}`));
/** One of the colours of the sign-in page, once they are no longer those of the skin. */
const pageColor = (field: Field, label: TextKey): Setting => ({
  field,
  label,
  when: ownColors,
  kind: "color",
});
export const loginPage: readonly Setting[] = [
  {
    field: "config:login_page.title",
    label: "admin:settings.login.title",
    kind: "text",
    prose: true,
    placeholder: "admin:settings.login.title_default",
  },
  {
    field: "config:login_page.subtitle",
    label: "admin:settings.login.subtitle",
    kind: "text",
    prose: true,
    placeholder: "admin:settings.login.subtitle_example",
  },
  {
    field: "config:login_page.logo_b64",
    label: "admin:settings.logo",
    hint: "admin:settings.logo_help",
    kind: "image",
    along: { "config:login_page.icon_type": (logo) => (logo ? "image" : "phosphor") },
  },
  {
    field: "config:login_page",
    label: "admin:settings.login.colors",
    hint: "admin:settings.login.colors_help",
    kind: "own",
    part: "colors",
  },
  pageColor("config:login_page.bg_color", "admin:settings.login.page_color"),
  pageColor("config:login_page.card_color", "admin:settings.login.card_color"),
  pageColor("config:login_page.text_color", "admin:settings.login.text_color"),
  pageColor("config:login_page.btn_color", "admin:settings.login.button_color"),
];

export const skins: readonly Setting[] = [
  {
    field: "config:skins.user_custom",
    label: "admin:settings.skins.personal",
    hint: "admin:settings.skins.personal_help",
    advanced: true,
    kind: "switch",
  },
  {
    field: "config:skins.user_max",
    label: "admin:settings.skins.per_account",
    advanced: true,
    when: (read) => read("config:skins.user_custom") === true,
    kind: "number",
    min: 0,
    max: 100,
  },
];

const OFFERED = LANGUAGES.filter((l) => l.status !== "pseudo").map((l) => ({ value: l.code, name: l.name }));
export const language: readonly Setting[] = [
  {
    field: "config:i18n.default_language",
    label: "admin:settings.language.default",
    hint: "admin:settings.language.default_help",
    kind: "choice",
    options: OFFERED,
  },
  {
    field: "config:i18n.preview",
    label: "admin:settings.language.preview",
    hint: "admin:settings.language.preview_help",
    advanced: true,
    when: () => LANGUAGES.some((l) => l.status === "preview"),
    kind: "switch",
  },
];
