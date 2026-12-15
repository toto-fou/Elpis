// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/loader.ts — Monaco loaded on demand (separate chunk), shared by the editor and the Studio, in the interface language of its first load. */
import { findLanguage } from "@elpis/i18n";

import { activeLanguage } from "../../platform/i18n";
import { log } from "../../platform/log";
import type { Monaco } from "./monaco";

/** Monaco's language packs: one runs before Monaco, which reads its messages when its modules evaluate. */
export const MONACO_PACKS = import.meta.glob(
  "../../../../../node_modules/monaco-editor/esm/vs/nls/lang/*.js",
);

let pending: Promise<Monaco> | null = null;

/** The pack of the interface language, if Monaco has one (English otherwise); a missing pack leaves English. */
async function loadPack(): Promise<void> {
  const code = findLanguage(activeLanguage.value)?.monaco;
  if (!code) return;
  const load = Object.entries(MONACO_PACKS).find(([path]) => path.endsWith(`/lang/${code}.js`))?.[1];
  try {
    if (!load) throw new Error(`no Monaco pack for "${code}"`);
    await load();
  } catch (e) {
    log.warn("[editor] Monaco language pack not loaded: the editor stays in English", e);
  }
}

/** Imports the Monaco chunk once; a failure clears the memo so a later call tries again. */
export function loadMonaco(): Promise<Monaco> {
  pending ??= loadPack()
    .then(() => import("./monaco"))
    .then((m) => m.installMonaco())
    .catch((err: unknown) => {
      pending = null;
      throw err;
    });
  return pending;
}
