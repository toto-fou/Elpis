// SPDX-License-Identifier: MIT
/** services/browser/src/own_code.ts — whether code of the agent runs in the pages (a script it gave, a page served by the sandbox, a simulated response): the host relay then takes what they ask for as its doing, not as the content of a site. */
import type { Browser, BrowserContext, JSHandle, Page } from "playwright";

import { isExpectedBrowserError, noteFailure, tolerated } from "./best-effort.ts";
import type { Verifier } from "./proxy_guard.ts";
import { checkSandbox, hostOf, isLoopback } from "./url_guard.ts";

/** A page the sandbox has just served is not shown yet (ms). */
const SHOWING_MS = 1000;
/** A page that does not answer by then still runs its script (ms). */
const SILENCE_MS = 500;

/** Documents given to a script of the agent: it goes on for as long as its document is there. */
const scripted = new WeakMap<Page, Promise<JSHandle<Document>>>();
/** Sites a tab shares with code of the agent in another one, which can then write in it for as long as it stays there. */
const shared = new WeakMap<Page, ReadonlySet<string | null>>();
const simulated = new WeakSet<BrowserContext>();
/** Answers of the sandbox to the pages: those under way, and when the last one ended. */
let answering = 0;
let answered = -Infinity;

async function scriptRuns(page: Page): Promise<boolean> {
  const given = scripted.get(page);
  if (given === undefined) return false;
  const there = given
    .then((d) => d.evaluate(() => true))
    .catch((e: unknown) => {
      noteFailure("own_code.document", e);
      // Gone with its page; any other failure does not say so.
      return !isExpectedBrowserError(e);
    });
  const silence = new Promise<boolean>((done) => setTimeout(done, SILENCE_MS, true).unref());
  const runs = await Promise.race([there, silence]);
  if (!runs && scripted.get(page) === given) scripted.delete(page);
  return runs;
}

/** Site of a page, as its browser separates them; null outside the web. */
function originOf(page: Page): string | null {
  const u = URL.parse(page.url());
  return u !== null && /^https?:$/.test(u.protocol) ? u.origin : null;
}

/** The document of the page, for a script of the agent: what it asks for is its doing from now on. */
export async function scriptedDocument(page: Page): Promise<JSHandle<Document>> {
  if (!(await scriptRuns(page)))
    scripted.set(
      page,
      page.evaluateHandle(() => document),
    );
  const site = originOf(page);
  if (site !== null)
    for (const p of page.context().pages())
      if (p !== page && originOf(p) === site) shared.set(p, new Set([...(shared.get(p) ?? []), site]));
  return scripted.get(page)!;
}

/** The responses these pages get may be those of the agent. */
export const simulates = (context: BrowserContext): unknown => simulated.add(context);

const servedHere = (from: { url(): string }): boolean => isLoopback(hostOf(from.url()));
/** Written by the agent, or within reach of what it wrote. */
const withinReach = (page: Page): boolean =>
  page.frames().some(servedHere) || shared.get(page)?.has(originOf(page)) === true;

/** A tab opened next to code of the agent is its to write: blank, or on the same site. */
export function watchTabs(context: BrowserContext): void {
  context.on("page", (page) => {
    const own = context.pages().filter((p) => p !== page && (scripted.has(p) || withinReach(p)));
    if (own.length === 0) return;
    shared.set(page, new Set(own.map(originOf).filter((site) => site !== null)));
    if (originOf(page) === null) scriptedDocument(page).catch(tolerated("own_code.newTab"));
  });
}

/** Judge of the local relay: it sees a page of the sandbox before the browser shows it. */
export const checkAndNote: Verifier = async (host, port) => {
  const v = await checkSandbox(host, port);
  if (v.upstream) return v;
  answering++;
  const over = (): void => {
    answering--;
    answered = performance.now();
  };
  return { ...v, over };
};

/** True when a site is open in `browser` and nothing of the agent runs in its pages. */
export async function onlySites(browser: Browser | null): Promise<boolean> {
  if (answering > 0 || performance.now() - answered < SHOWING_MS) return false;
  const contexts = browser?.contexts() ?? [];
  if (contexts.some((c) => simulated.has(c) || c.serviceWorkers().some(servedHere))) return false;
  const pages = contexts.flatMap((c) => c.pages());
  if (pages.every((p) => originOf(p) === null)) return false;
  return !pages.some(withinReach) && !(await Promise.all(pages.map(scriptRuns))).includes(true);
}
