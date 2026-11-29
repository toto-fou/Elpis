// SPDX-License-Identifier: MIT
/** apps/core/src/version.ts — product version, read once from the root package.json. */
import pkg from "../../../package.json" with { type: "json" };

export const PRODUCT_VERSION: string = pkg.version;
