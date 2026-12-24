// SPDX-License-Identifier: MIT
import { noteFailure, tolerated } from "./best-effort.ts";
/** services/browser/src/gesture_util.ts — navigation started by a gesture (click, Enter): followed to its landing page, within a bound. */

/** Request that the follow-up reads (Playwright's Request). */
interface TrackedRequest {
  isNavigationRequest(): boolean;
  frame(): unknown;
}

/** Response that the follow-up reads (Playwright's Response). */
interface TrackedResponse {
  request(): TrackedRequest;
}

/** Listener of a page event, parameters compared both ways (as methods are), so that Playwright's Page is accepted. */
type Listener = { ecouter(...args: unknown[]): void }["ecouter"];

/** What the follow-up reads of a page (Playwright's Page). */
interface TrackedPage {
  mainFrame(): unknown;
  url(): string;
  on(event: string, listener: Listener): unknown;
  off(event: string, listener: Listener): unknown;
  waitForLoadState(state: "domcontentloaded", options: { timeout: number }): Promise<unknown>;
}

/** Followed navigation: addresses before and after, `loading` when the page still loads. */
interface GestureNav {
  url_before: string;
  url: string;
  loading?: true;
}

/** Wait for the navigation of a gesture, and its cancellation. */
type NavigationTracking = ((options?: { limite?: number }) => Promise<GestureNav | null>) & {
  cancel: () => void;
};

interface NavigationFields {
  url?: string;
  url_before?: string;
  navigated?: true;
  nav_warning?: string;
}

/** Gestures of /action and /chain that can follow a link or submit a form. */
export const NAVIGATING_GESTURES: ReadonlySet<unknown> = new Set([
  "click",
  "smart_click",
  "dblclick",
  "double_click",
  "press",
]);

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// Armed BEFORE the gesture; the returned function waits for the navigation (started within `graceMs`, arrived within `maxMs` and before `limite`): `{ url_before, url }` when the address changed, `loading: true` when the page still loads, else `null`.
export function followNavigation(
  page: TrackedPage,
  { graceMs = 250, maxMs = 10000 }: { graceMs?: number; maxMs?: number } = {},
): NavigationTracking {
  let main: unknown, before: string;
  try {
    main = page.mainFrame();
    before = page.url();
  } catch (e) {
    noteFailure("geste_util.suivreNavigation", e);
    return Object.assign(async (): Promise<GestureNav | null> => null, {
      cancel: () => {
        /* nothing to remove */
      },
    });
  }
  let part = false,
    arrival = false,
    failure = false,
    answered = 0;
  const estNavigation = (r: TrackedRequest): boolean => {
    try {
      return r.isNavigationRequest() && r.frame() === main;
    } catch (e) {
      noteFailure("geste_util.estNavigation", e);
      return false;
    }
  };
  const onRequest = (r: TrackedRequest): void => {
    if (estNavigation(r)) part = true;
  };
  const onResponse = (r: TrackedResponse): void => {
    if (estNavigation(r.request())) answered = Date.now();
  };
  const onFailure = (r: TrackedRequest): void => {
    if (estNavigation(r)) failure = true;
  };
  const onNavigation = (f: unknown): void => {
    if (f === main) arrival = true;
  };
  const onEnd = (): void => {
    failure = true;
  };
  const subscriptions: [string, Listener][] = [
    ["request", onRequest],
    ["response", onResponse],
    ["requestfailed", onFailure],
    ["framenavigated", onNavigation],
    ["download", onEnd],
    ["close", onEnd],
  ];
  for (const [ev, f] of subscriptions) page.on(ev, f);
  const cancel = (): void => {
    for (const [ev, f] of subscriptions) page.off(ev, f);
  };
  const wait = async ({ limite = Infinity }: { limite?: number } = {}): Promise<GestureNav | null> => {
    const t0 = Date.now();
    const fin = Math.max(t0 + Math.min(graceMs, maxMs), Math.min(t0 + maxMs, limite));
    let inProgress = false;
    try {
      while (!arrival && !failure) {
        if (Date.now() >= fin) {
          inProgress = part;
          break;
        }
        if (!part && Date.now() - t0 >= graceMs) break;
        if (answered && Date.now() - answered > 1000) break;
        await sleep(25);
      }
      if (arrival) {
        const rest = fin - Date.now();
        inProgress = !(
          rest > 0 &&
          (await page
            .waitForLoadState("domcontentloaded", { timeout: rest })
            .then(() => true, tolerated("geste_util.waitForLoadState", false)))
        );
      }
    } finally {
      cancel();
    }
    let after: string;
    try {
      after = page.url();
    } catch {
      after = before;
    }
    if (after === before && !inProgress) return null;
    return { url_before: before, url: after, ...(inProgress ? { loading: true } : {}) };
  };
  return Object.assign(wait, { cancel });
}

/** Reply fields of a gesture that navigated: `url`, `url_before`, `navigated` when the address changed, `nav_warning` when the page still loads. */
export function navigationFields(nav: GestureNav | null | undefined): NavigationFields {
  if (!nav) return {};
  const out: NavigationFields = { url: nav.url, url_before: nav.url_before };
  if (nav.url !== nav.url_before) out.navigated = true;
  if (nav.loading)
    out.nav_warning =
      `navigation still loading: ${
        out.navigated
          ? `${nav.url} is not fully loaded yet`
          : "the next page has not arrived yet, the tab still shows the page before"
      }; look at it with ` + "pw_page(action='inspect') before relying on its content.";
  return out;
}
