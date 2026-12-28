// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/web-preview/wrapper.ts — page of Elpis around a previewed application: keeps its frame on its server, and follows its address, its title and what it stores. */
import { log } from "../../platform/log";
import type { PageMessage } from "./document";

/** Written in the page by the core (apps/core/src/web-preview/index.ts). */
export interface ShownView {
  /** `/webview/<id>` */
  readonly base: string;
  readonly port: number;
  readonly path: string;
  readonly account: number;
  /** Nothing outside the sandbox's network may be opened from the page. */
  readonly isRestricted: boolean;
}

const CHECK_MS = 60_000;
const CHECK_GAP_MS = 5000;
/** Without a page after this time, the one before is shown again. */
const WAIT_MS = 5000;
/** Chrome loads its error page a few milliseconds before it tells of a refusal, or after. */
const LEFT_MS = 200;
/** Characters kept for the application, a little more than its page keeps itself (`storage.ts`). */
const MAX_KEPT = 1_100_000;
/** And for all those of the tab: the chat keeps its unsent messages in the same storage, where a browser accepts 5 million. */
const MAX_KEPT_IN_ALL = 2 * MAX_KEPT;
const KEPT = "elpis.webview.";
/** Views have an end, the history of the tab still leads to them. */
const FORMER_VIEW = /^\/webview\/[\w-]{43}(?=\/)/u;

export function showView({ base, port, path, account, isRestricted }: ShownView): void {
  // The one written in the page: Back would no longer lead to the pages of a frame made here once the tab is loaded again.
  const frame = document.querySelector("iframe")!;
  const bar = document.querySelector("header")!;
  const outside = document.querySelector<HTMLElement>("#outside")!;
  const missing = document.querySelector<HTMLElement>("#missing")!;
  const link = document.querySelector("a")!;
  const title = document.title;
  const storage = `${KEPT}${account}.${port}`;
  const isChrome = navigator.vendor === "Google Inc.";
  let page = path;
  let checked = Date.now();
  let waiting: ReturnType<typeof setTimeout> | undefined;

  /** Address of the view for a page of the server; `null` when it would leave the view. */
  function addressOf(target: string): string | null {
    const address = location.origin + base + target;
    return URL.canParse(address) && new URL(address).pathname.startsWith(`${base}/`) ? address : null;
  }
  const outer = (target: string): string =>
    `/webview?${new URLSearchParams({ port: String(port), path: target })}`;

  /** The frame as it is, with or without a word of Elpis over it. */
  function settle(notice?: HTMLElement): void {
    clearTimeout(waiting);
    frame.style.opacity = "";
    for (const one of [outside, missing]) one.hidden = one !== notice;
  }

  /** Hidden until it comes, but not by `visibility`, which takes the keyboard away; a file, an empty reply or a slow server: Chrome has already left the page before. */
  function show(target: string, isNewEntry = false): void {
    const address = addressOf(target);
    const shown = frame.contentWindow;
    settle();
    if (address === null || shown === null) return;
    frame.style.opacity = "0";
    waiting = setTimeout(() => settle(isChrome ? missing : undefined), WAIT_MS);
    if (isNewEntry) shown.location.href = address;
    else shown.location.replace(address);
  }

  /** The application leads to another site, which is not shown here. */
  function showOutside(address: string): void {
    link.textContent = address;
    if (address && !isRestricted) link.href = address;
    else link.removeAttribute("href");
    settle(outside);
  }

  /** Only for a click: a person may have allowed Elpis to open tabs, not the page. */
  function openTab(address: string): void {
    if (navigator.userActivation?.isActive === false || !URL.canParse(address)) return;
    const u = new URL(address);
    if (u.origin === location.origin) window.open(outer(u.pathname + u.search + u.hash));
    else if (!/^https?:$/u.test(u.protocol)) return;
    else if (isRestricted) showOutside(u.href);
    else window.open(u.href, "_blank", "noopener,noreferrer");
  }

  /** What the application stores, in place of what other servers did when it would be too much. */
  function keep(text: string): void {
    const others = Object.keys(sessionStorage).filter((key) => key.startsWith(KEPT) && key !== storage);
    const size = others.reduce((sum, key) => sum + (sessionStorage.getItem(key)?.length ?? 0), text.length);
    if (size > MAX_KEPT_IN_ALL) for (const key of others) sessionStorage.removeItem(key);
    try {
      sessionStorage.setItem(storage, text);
    } catch (e) {
      log.warnThrottled("preview:storage", "[preview] storage of the application not kept:", e);
    }
  }

  /** A view that has ended is opened again on the same page, once somebody looks at it. */
  async function checkView(): Promise<void> {
    checked = Date.now();
    try {
      const { status } = await fetch(base, { method: "HEAD" });
      if (status === 404 && !document.hidden) location.reload();
    } catch (e) {
      log.debug("[preview] Elpis not reached:", e);
    }
  }

  window.addEventListener("message", (e: MessageEvent<Partial<Record<string, unknown>> | null>) => {
    if (e.source !== frame.contentWindow) return;
    // The page is not trusted: only texts, asked for by their names.
    const told = (name: keyof PageMessage): string | undefined => {
      const text = e.data?.[name];
      return typeof text === "string" ? text : undefined;
    };
    const [shown, named, opened, kept] = [told("page"), told("title"), told("open"), told("kept")];
    if (shown !== undefined && addressOf(shown) !== null) {
      page = shown;
      history.replaceState(null, "", outer(page));
      window.frameElement?.dispatchEvent(new CustomEvent("page", { detail: page }));
    }
    if (named !== undefined) document.title = named || title;
    if (opened !== undefined) openTab(opened);
    if (kept === "") frame.contentWindow?.postMessage(sessionStorage.getItem(storage) ?? "", "*");
    else if (kept !== undefined && kept.length <= MAX_KEPT) keep(kept);
  });

  /** Chrome shows an error page instead of the one it left: its end would take back what comes next. */
  function onceLeft(next: () => void): void {
    if (!isChrome) return next();
    frame.style.opacity = "0";
    const go = (): void => {
      clearTimeout(late);
      frame.removeEventListener("load", go);
      next();
    };
    const late = setTimeout(go, LEFT_MS);
    frame.addEventListener("load", go);
  }

  /** The page may ask for any address: the browser refuses those outside the view, brought back here under it. */
  function bringBack(address: string): void {
    // The address of another application, such as a mail: only Chrome has left the page.
    if (!URL.canParse(address)) return isChrome ? show(page) : undefined;
    const u = new URL(address);
    const isRedirected = u.pathname.startsWith(`${base}/`);
    if (u.origin !== location.origin || isRedirected) return showOutside(isRedirected ? "" : u.href);
    const target = u.pathname.replace(FORMER_VIEW, "") + u.search;
    const isReload = target === page.split("#")[0];
    // A page left by a click stays behind in the history; Chrome has already added the refused one after it.
    const isNewEntry = !isReload && navigator.userActivation?.isActive && !isChrome;
    show(isReload ? page : target, isNewEntry);
  }

  frame.title = title;
  frame.src = addressOf(path) ?? `${base}/`;
  frame.addEventListener("load", () => {
    settle();
    if (Date.now() - checked > CHECK_GAP_MS) void checkView();
  });
  document.addEventListener("securitypolicyviolation", (e) => {
    if (e.effectiveDirective === "frame-src") onceLeft(() => bringBack(e.blockedURI));
  });

  for (const back of document.querySelectorAll("button")) back.addEventListener("click", () => show(page));
  // The way to the server closes with the page, unless the browser keeps it for a way back.
  window.addEventListener("pagehide", ({ persisted }) => {
    if (persisted) return;
    fetch(base, { method: "DELETE", keepalive: true }).catch((e: unknown) =>
      log.debug("[preview] view not closed:", e),
    );
  });
  document.addEventListener("visibilitychange", () => !document.hidden && void checkView());
  setInterval(() => void checkView(), CHECK_MS);

  // It refuses another address to an isolated page, which most routers write: said, rather than an empty page.
  document.querySelector<HTMLElement>("#safari")!.hidden = !navigator.vendor.startsWith("Apple");
  // Opened by the editor with a copy of its storage: the application has no way back to it.
  window.opener = null;
  if (window !== window.top) return;
  // Alone in a tab, under the address of Elpis: the bar says whose page it is.
  bar.append(` localhost:${port}`);
  bar.hidden = false;
  frame.focus();
}
