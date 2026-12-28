// SPDX-License-Identifier: MIT
/** apps/frontend/src/entries/webview.ts — page around a previewed application (apps/frontend/webview.html). */
import { showView } from "../features/web-preview/wrapper";
import type { ShownView } from "../features/web-preview/wrapper";

showView(JSON.parse(document.body.dataset["view"] ?? "") as ShownView);
