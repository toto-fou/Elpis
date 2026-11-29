// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/version.ts — product version, injected at build time from the root package.json (vite.config.mts). */
declare const __PRODUCT_VERSION__: string;

export const PRODUCT_VERSION: string = __PRODUCT_VERSION__;
