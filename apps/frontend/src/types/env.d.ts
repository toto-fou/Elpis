// SPDX-License-Identifier: MIT
/** apps/frontend/src/types/env.d.ts — types of modules without a declaration (Vite, SFC, vendor map, the console's field index, DOMPurify 3.1, the French texts of ECharts). */
/// <reference types="vite/client" />

declare module "*.vue" {
  import type { DefineComponent } from "vue";
  const component: DefineComponent;
  export default component;
}

declare module "virtual:elpis-vendor" {
  const map: Readonly<Record<string, string>>;
  export default map;
}

declare module "virtual:admin-fields" {
  import type { AdminField } from "../../admin-fields.mts";
  import type { TextKey } from "../platform/i18n";
  export const ADMIN_FIELDS: readonly Readonly<AdminField<TextKey>>[];
}

declare module "dompurify" {
  interface DOMPurify {
    (root: Window): DOMPurify;
    readonly version: string;
    readonly isSupported: boolean;
    sanitize(
      source: string | Node,
      config: Readonly<Record<string, unknown>> & { RETURN_DOM_FRAGMENT: true },
    ): DocumentFragment | null;
    sanitize(source: string | Node, config?: Readonly<Record<string, unknown>>): string;
    addHook(point: string, callback: (...args: unknown[]) => void): void;
    removeHook(point: string): void;
  }
  const purify: DOMPurify;
  export default purify;
}

declare module "echarts/i18n/langFR-obj.js" {
  import type { registerLocale } from "echarts";
  const locale: Exclude<Parameters<typeof registerLocale>[1], string>;
  export default locale;
}
