// SPDX-License-Identifier: MIT
/** apps/frontend/src/types/env.d.ts — types des modules sans déclaration (Vite, SFC, carte vendor, index des champs de la console, DOMPurify 3.1). */
/// <reference types="vite/client" />

declare module "*.vue" {
  import type { DefineComponent } from "vue";
  const composant: DefineComponent;
  export default composant;
}

declare module "virtual:elpis-vendor" {
  const carte: Readonly<Record<string, string>>;
  export default carte;
}

declare module "virtual:admin-fields" {
  import type { ChampAdmin } from "../../champs-admin.mts";
  export const CHAMPS_ADMIN: readonly Readonly<ChampAdmin>[];
}

declare module "dompurify" {
  interface DOMPurify {
    (racine: Window): DOMPurify;
    readonly version: string;
    readonly isSupported: boolean;
    sanitize(source: string | Node, config?: Readonly<Record<string, unknown>>): string;
    addHook(point: string, rappel: (...args: unknown[]) => void): void;
    removeHook(point: string): void;
  }
  const purify: DOMPurify;
  export default purify;
}
