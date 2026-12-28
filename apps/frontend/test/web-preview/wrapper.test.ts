// SPDX-License-Identifier: MIT
/** apps/frontend/test/web-preview/wrapper.test.ts — page of Elpis around a previewed application: nothing the application says takes the frame, a tab or the address out of its view. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createTabSession } from "../../src/app/root/tab-session";
import { showView } from "../../src/features/web-preview/wrapper";

const BASE = "/webview/ID";
const VIEW = `${location.origin}${BASE}`;
const listeners: [EventTarget, string, EventListener][] = [];
let frame: {
  location: { href: string; replace: (a: string) => void };
  postMessage: (...o: unknown[]) => void;
};
const answered = vi.fn();
let went: string[];
const opened = vi.fn();
const asked = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  went = [];
  document.title = "Preview";
  Object.defineProperty(window, "opener", { value: window, writable: true, configurable: true });
  document.body.innerHTML =
    "<header hidden><b></b></header><header id=safari hidden></header><iframe></iframe><div id=outside role=alert hidden><a></a><button type=button></button></div>" +
    "<div id=missing role=alert hidden><button type=button></button></div>";
  answered.mockReset();
  frame = {
    postMessage: answered,
    location: {
      replace: (address) => void went.push(address),
      set href(address: string) {
        went.push(`new ${address}`);
      },
    },
  };
  Object.defineProperty(document.querySelector("iframe"), "contentWindow", { value: frame });
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target);
    vi.spyOn(target, "addEventListener").mockImplementation((type: string, f: unknown) => {
      listeners.push([target, type, f as EventListener]);
      add(type, f as EventListener);
    });
  }
  opened.mockReset();
  asked.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("open", opened);
  vi.stubGlobal("fetch", asked);
  sessionStorage.clear();
});
afterEach(() => {
  for (const [target, type, f] of listeners.splice(0)) target.removeEventListener(type, f);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllTimers();
  vi.useRealTimers();
});

const show = (o: { path?: string; isRestricted?: boolean } = {}) =>
  showView({ base: BASE, port: 3000, path: "/", account: 7, isRestricted: false, ...o });
const say = (data: unknown, source: unknown = frame) =>
  window.dispatchEvent(new MessageEvent("message", { data, source: source as Window }));
const refuse = (blockedURI: string, effectiveDirective = "frame-src") =>
  document.dispatchEvent(
    Object.assign(new Event("securitypolicyviolation"), { blockedURI, effectiveDirective }),
  );
const notice = () => {
  const el = document.querySelector<HTMLElement>("#outside")!;
  return el.hidden ? null : document.querySelector("a")!.getAttribute("href");
};
const isMissing = () => !document.querySelector<HTMLElement>("#missing")!.hidden;
const browser = (vendor: string) => vi.spyOn(navigator, "vendor", "get").mockReturnValue(vendor);
/** End of the page in the frame. */
const loaded = () => document.querySelector("iframe")!.dispatchEvent(new Event("load"));

it("opens the page asked for, and gives it what the application had kept in this tab", () => {
  sessionStorage.setItem("elpis.webview.7.3000", "kept");
  show({ path: "/a?b" });
  expect(document.querySelector("iframe")!.getAttribute("src")).toBe(`${VIEW}/a?b`);
  say({ kept: "" });
  expect(answered.mock.calls).toEqual([["kept", "*"]]);
  expect(sessionStorage.getItem("elpis.webview.7.3000")).toBe("kept");
  // The editor it was opened from is out of reach.
  expect(window.opener).toBeNull();
  // Alone in a tab, it says whose page is shown.
  expect(document.querySelector("header")!.textContent).toBe(" localhost:3000");
  expect(document.querySelector("header")!.hidden).toBe(false);
});

it("a path that leaves the view shows the start of the server", () => {
  for (const path of ["/../../api/settings", "/../IDx/"]) {
    show({ path });
    expect(document.querySelector("iframe")!.getAttribute("src")).toBe(`${BASE}/`);
  }
});

describe("what the application says", () => {
  it("its page, its title and its storage are followed", () => {
    const replaced = vi.spyOn(history, "replaceState").mockImplementation(() => undefined);
    show();
    say({ page: "/shop?x=1#top", title: "Shop", kept: "{}" });
    expect(replaced.mock.calls).toEqual([[null, "", "/webview?port=3000&path=%2Fshop%3Fx%3D1%23top"]]);
    expect([document.title, sessionStorage.getItem("elpis.webview.7.3000")]).toEqual(["Shop", "{}"]);
    say({ title: "" });
    expect(document.title).toBe("Preview");
  });

  it("nothing is taken from another window, nor from a message that is not one", () => {
    const replaced = vi.spyOn(history, "replaceState").mockImplementation(() => undefined);
    show();
    say({ page: "/x", title: "Other", open: "https://example.org/" }, window);
    for (const data of [
      null,
      5,
      "x",
      { page: {} },
      { page: "x" },
      { page: "/../../api/settings" },
      { open: "x" },
    ])
      say(data);
    say({ kept: "x".repeat(1_100_001) });
    expect([replaced.mock.calls, opened.mock.calls, document.title, sessionStorage.length]).toEqual([
      [],
      [],
      "Preview",
      0,
    ]);
  });

  it("another tab: a page of the server in its own preview, another site without a way back", () => {
    show();
    say({ open: `${location.origin}/api/settings?a#b` });
    say({ open: "https://example.org/x" });
    say({ open: "javascript:alert(1)" });
    say({ open: "data:text/html,x" });
    expect(opened.mock.calls).toEqual([
      ["/webview?port=3000&path=%2Fapi%2Fsettings%3Fa%23b"],
      ["https://example.org/x", "_blank", "noopener,noreferrer"],
    ]);
  });

  it("no tab without a click, whatever the browser allows to Elpis", () => {
    vi.stubGlobal("navigator", { vendor: "", userActivation: { isActive: false } });
    show();
    say({ open: "https://example.org/x" });
    expect(opened).not.toHaveBeenCalled();
  });

  it("on a restricted network, no address outside can be opened", () => {
    show({ isRestricted: true });
    say({ open: "https://example.org/?data" });
    expect([opened.mock.calls, notice()]).toEqual([[], null]);
    expect(document.querySelector("a")!.textContent).toBe("https://example.org/?data");
    expect(document.querySelector<HTMLElement>("#outside")!.hidden).toBe(false);
  });
});

describe("addresses the browser refused to the frame", () => {
  it("an address of the server as it writes it: shown under the view, even from a view that has ended", () => {
    show();
    refuse(`${location.origin}/api/settings?x`);
    refuse(`${location.origin}/webview/${"a-_".repeat(14)}z/b`);
    refuse(`${location.origin}/`);
    expect(went).toEqual([`${VIEW}/api/settings?x`, `${VIEW}/b`, `${VIEW}/`]);
  });

  it("after a click, the page left stays behind in the history", () => {
    vi.stubGlobal("navigator", { vendor: "", userActivation: { isActive: true } });
    show();
    refuse(`${location.origin}/b`);
    expect(went).toEqual([`new ${VIEW}/b`]);
  });

  it("the address of another application: Chrome has left the page, which comes back", () => {
    show({ path: "/a" });
    refuse("mailto");
    expect(went).toEqual([]);
    browser("Google Inc.");
    show({ path: "/a" });
    refuse("mailto");
    loaded();
    expect(went).toEqual([`${VIEW}/a`]);
  });

  it.each(["before", "after"])(
    "the error page of Chrome, %s its refusal, takes no word of Elpis away",
    (order) => {
      browser("Google Inc.");
      show();
      if (order === "before") loaded();
      refuse("https://example.org/x");
      expect([document.querySelector("iframe")!.style.opacity, notice()]).toEqual(["0", null]);
      if (order === "after") loaded();
      vi.advanceTimersByTime(order === "after" ? 0 : 200);
      expect(notice()).toBe("https://example.org/x");
      // Said once: the page shown next is not covered.
      document.querySelector("button")!.click();
      loaded();
      vi.advanceTimersByTime(200);
      expect(notice()).toBeNull();
    },
  );

  it("a page that does not come, such as a file to save: the one before, which Chrome has lost", () => {
    const style = document.querySelector("iframe")!.style;
    show({ path: "/a" });
    refuse(`${location.origin}/export.csv`);
    expect(style.opacity).toBe("0");
    vi.advanceTimersByTime(5000);
    expect([style.opacity, isMissing()]).toEqual(["", false]);
    browser("Google Inc.");
    show({ path: "/a" });
    went.length = 0;
    refuse(`${location.origin}/export.csv`);
    loaded();
    vi.advanceTimersByTime(5000);
    expect([style.opacity, isMissing()]).toEqual(["", true]);
    document.querySelector<HTMLElement>("#missing button")!.click();
    expect([went.at(-1), isMissing()]).toEqual([`${VIEW}/a`, false]);
    vi.advanceTimersByTime(5000);
    expect(isMissing()).toBe(true);
    loaded();
    expect(isMissing()).toBe(false);
  });

  it("another site is said, with a link and a way back", () => {
    show({ path: "/a" });
    refuse("https://example.org/x");
    expect(notice()).toBe("https://example.org/x");
    document.querySelector("button")!.click();
    expect([went, notice()]).toEqual([[`${VIEW}/a`], null]);
  });

  it("redirected by the server: the browser does not say where to", () => {
    show();
    refuse(`${VIEW}/out`);
    expect([went, document.querySelector("a")!.hasAttribute("href")]).toEqual([[], false]);
    expect(document.querySelector<HTMLElement>("#outside")!.hidden).toBe(false);
  });

  it("refusals of anything else are none of its business", () => {
    show();
    refuse("https://example.org/x.js", "script-src-elem");
    refuse("inline");
    expect(went).toEqual([]);
    expect(document.querySelector<HTMLElement>("#outside")!.hidden).toBe(true);
  });
});

it("says what Safari does not let an application do, and nothing in the other browsers", () => {
  const said = () => !document.querySelector<HTMLElement>("#safari")!.hidden;
  browser("Google Inc.");
  show();
  expect(said()).toBe(false);
  browser("Apple Computer, Inc.");
  show();
  expect(said()).toBe(true);
});

it("what the applications keep is forgotten with the account", () => {
  show();
  say({ kept: "x" });
  sessionStorage.setItem("other", "y");
  createTabSession({} as Parameters<typeof createTabSession>[0]).purgeSession({ id: 7 });
  expect(Object.keys(sessionStorage)).toEqual(["other"]);
});

it("the applications of a tab leave room for what the chat keeps there", () => {
  const kept = () => Object.keys(sessionStorage).sort();
  sessionStorage.setItem("elpis.pending", "unsent");
  for (const port of [3001, 3002]) sessionStorage.setItem(`elpis.webview.7.${port}`, "x".repeat(1_000_000));
  show();
  say({ kept: "x".repeat(200_000) });
  expect(kept()).toHaveLength(4);
  say({ kept: "x".repeat(200_001) });
  expect(kept()).toEqual(["elpis.pending", "elpis.webview.7.3000"]);
});

it("the view closes with its page, unless the browser keeps the page for a way back", () => {
  show();
  const leave = (persisted: boolean) =>
    window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted }));
  leave(true);
  expect(asked).not.toHaveBeenCalled();
  leave(false);
  expect(asked.mock.calls).toEqual([[BASE, { method: "DELETE", keepalive: true }]]);
});

it("a view that has ended is opened again, one that Elpis cannot tell about is left", async () => {
  const reloaded = vi.spyOn(location, "reload").mockImplementation(() => undefined);
  show();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(asked.mock.calls).toEqual([[BASE, { method: "HEAD" }]]);
  asked.mockRejectedValueOnce(new TypeError("network"));
  await vi.advanceTimersByTimeAsync(60_000);
  asked.mockResolvedValueOnce(new Response(null, { status: 502 }));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(reloaded).not.toHaveBeenCalled();
  // Nobody looks at it: only once somebody does.
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  asked.mockResolvedValueOnce(new Response(null, { status: 404 }));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(reloaded).not.toHaveBeenCalled();
  hidden.mockReturnValue(false);
  asked.mockResolvedValueOnce(new Response(null, { status: 404 }));
  document.querySelector("iframe")!.dispatchEvent(new Event("load"));
  await vi.advanceTimersByTimeAsync(6000);
  document.querySelector("iframe")!.dispatchEvent(new Event("load"));
  await vi.advanceTimersByTimeAsync(0);
  expect(reloaded).toHaveBeenCalledTimes(1);
});
