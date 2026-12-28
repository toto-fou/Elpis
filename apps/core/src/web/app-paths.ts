// SPDX-License-Identifier: MIT
/** apps/core/src/web/app-paths.ts — addresses of the application, all served by the same document (read by apps/frontend/src/platform/address.ts). */
import { APP_PAGES } from "@elpis/contracts";

export const APP_PATHS: readonly string[] = [
  "/",
  "/chat/:chat_id",
  "/projects/:project_id",
  ...APP_PAGES.map((page) => `/${page}`),
];
