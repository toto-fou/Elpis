// SPDX-License-Identifier: MIT
/** packages/i18n/src/namespaces.ts — catalogue namespaces, the i18next options shared by the interface and the server, keys typed from the English catalogue. */
import type { FormatterModule, InitOptions, ParseKeys, TFunction } from "i18next";

import type admin from "../locales/en/admin.json";
import type agents from "../locales/en/agents.json";
import type auth from "../locales/en/auth.json";
import type boot from "../locales/en/boot.json";
import type chat from "../locales/en/chat.json";
import type common from "../locales/en/common.json";
import type content from "../locales/en/content.json";
import type editor from "../locales/en/editor.json";
import type images from "../locales/en/images.json";
import type notifications from "../locales/en/notifications.json";
import type pages from "../locales/en/pages.json";
import type projects from "../locales/en/projects.json";
import type routines from "../locales/en/routines.json";
import type secrets from "../locales/en/secrets.json";
import type server from "../locales/en/server.json";
import type settings from "../locales/en/settings.json";
import type shell from "../locales/en/shell.json";
import type skills from "../locales/en/skills.json";
import type studio from "../locales/en/studio.json";
import type terminal from "../locales/en/terminal.json";

import { formatsFor } from "./format";
import { LANGUAGES, REFERENCE_LANGUAGE } from "./languages";

/** One `locales/<code>/<namespace>.json` per area; adding one means adding it here and to `CustomTypeOptions`. */
export const NAMESPACES = [
  "boot",
  "common",
  "shell",
  "auth",
  "chat",
  "editor",
  "terminal",
  "settings",
  "admin",
  "agents",
  "projects",
  "routines",
  "skills",
  "secrets",
  "studio",
  "images",
  "notifications",
  "pages",
  "content",
  "server",
] as const;
export type Namespace = (typeof NAMESPACES)[number];

/** Namespaces a page can load: all but the texts only the server writes (left out of the web build too). */
export const WEB_NAMESPACES: readonly Namespace[] = NAMESPACES.filter((n) => n !== "server" && n !== "pages");

const CHAT_ONLY: readonly Namespace[] = ["editor", "terminal", "projects", "skills", "studio", "images"];
/** Namespaces of the console: without the screens only the chat has. */
export const CONSOLE_NAMESPACES: readonly Namespace[] = WEB_NAMESPACES.filter((n) => !CHAT_ONLY.includes(n));

/** Namespaces of the chat: without the console's own. */
export const APP_NAMESPACES: readonly Namespace[] = WEB_NAMESPACES.filter((n) => n !== "admin");

/** A catalogue key, always with its namespace (`chat:approval.badge`); a plural goes by its base key. */
export type TextKey = ParseKeys<typeof NAMESPACES>;

/** `t` of every namespace, typed from English: an unknown key, a missing parameter or count fails the type check. */
export type Translate = TFunction<typeof NAMESPACES>;

const nothing = (): void => {};
/** Parameters of the texts: one with decimals takes the marks of the language (`3,5` in French), every digit kept; a whole number stays as it is, it may be a port, a code or a year. */
export const PARAMETERS: FormatterModule = {
  type: "formatter",
  init: nothing,
  add: nothing,
  addCached: nothing,
  format: (value: unknown, _format, language) =>
    typeof value === "number" && Number.isFinite(value) && !Number.isInteger(value)
      ? formatsFor(language ?? REFERENCE_LANGUAGE).number(value, { maximumFractionDigits: 20 })
      : (value as string),
};

/** Options shared by every i18next instance: no default namespace, English fallback, plain text (Vue and JSON escape). */
export const I18N_OPTIONS = {
  ns: [...NAMESPACES],
  defaultNS: false,
  fallbackLng: REFERENCE_LANGUAGE,
  supportedLngs: LANGUAGES.map((l) => l.code),
  load: "currentOnly",
  interpolation: { escapeValue: false, alwaysFormat: true },
  returnNull: false,
  returnEmptyString: false,
  initAsync: false,
} satisfies InitOptions;

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: false;
    resources: {
      boot: typeof boot;
      common: typeof common;
      shell: typeof shell;
      auth: typeof auth;
      chat: typeof chat;
      editor: typeof editor;
      terminal: typeof terminal;
      settings: typeof settings;
      admin: typeof admin;
      agents: typeof agents;
      projects: typeof projects;
      routines: typeof routines;
      skills: typeof skills;
      secrets: typeof secrets;
      studio: typeof studio;
      images: typeof images;
      notifications: typeof notifications;
      pages: typeof pages;
      content: typeof content;
      server: typeof server;
    };
  }
}
