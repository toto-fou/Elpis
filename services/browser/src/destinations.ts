// SPDX-License-Identifier: MIT
/** services/browser/src/destinations.ts — checks of an address before a requested navigation (its shape only, the relay judges the destinations) and guard of a new context. */
import type { Response } from "express";
import type { BrowserContext, Page } from "playwright";

import { refusalMessage } from "./url_guard.ts";
import { noteFailure, tolerated } from "./best-effort.ts";
import { watchTabs } from "./own_code.ts";

/** The 403 of a direct navigation that is refused. */
export function replyRefusal(res: Response, url: unknown, reason: string): Response {
  return res.status(403).json({ error: refusalMessage(url, reason), code: "url_blocked" });
}

// Schemes a page must never show, even reached by its own script: it is brought back to a blank page.
const _FORBIDDEN_SCHEMES =
  /^(file|view-source|chrome|chrome-extension|devtools|filesystem|resource|moz-extension):/i;

function pageGuard(page: Page): void {
  page.on("framenavigated", (frame) => {
    try {
      if (frame !== page.mainFrame()) return;
      if (_FORBIDDEN_SCHEMES.test(frame.url()))
        page.goto("about:blank").catch(tolerated("destinations.goto"));
    } catch (e) {
      noteFailure("destinations.gardePage", e);
      /* page closed */
    }
  });
}

/** Guard of a new context: forbidden schemes brought back to a blank page, tabs opened by code of the agent told apart (the network goes through the relay). */
export async function installGuard(context: BrowserContext): Promise<void> {
  context.on("page", pageGuard);
  watchTabs(context);
}

// A desktop Chrome: the headless shell would announce itself as "HeadlessChrome".
export const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36";
