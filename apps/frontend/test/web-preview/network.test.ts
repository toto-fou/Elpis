// SPDX-License-Identifier: MIT
/** apps/frontend/test/web-preview/network.test.ts — requests of a previewed application: sent under the view whatever address it writes, and without what a page without an origin is refused. */
import { expect, it, vi } from "vitest";

import { addressesOf } from "../../src/features/web-preview/addresses";
import { adaptNetwork, adaptWorkers, adaptWorkerScope } from "../../src/features/web-preview/network";

const ELPIS = new URL("http://elpis.lan");
const VIEW = "http://elpis.lan/webview/ID";
const addresses = addressesOf({ base: "/webview/ID", port: 5173 }, ELPIS, () => "http://elpis.lan/a/b");

/** A page, or a worker without the objects of a page. */
function scope() {
  const fetched = vi.fn((..._o: unknown[]) => Promise.resolve());
  class Loader {
    address: string;
    options: unknown[];
    constructor(address: string, ...options: unknown[]) {
      this.address = address;
      this.options = options;
    }
  }
  class Asking {
    address: string;
    options: unknown;
    constructor(address: string | Asking, options?: unknown) {
      this.address = address instanceof Asking ? `copy of ${address.address}` : address;
      this.options = options;
    }
    get url() {
      return this.address;
    }
  }
  class Asked {
    opened: unknown[] = [];
    open(...o: unknown[]) {
      this.opened = o;
    }
    get responseURL() {
      return `${VIEW}/x`;
    }
  }
  class Page {
    beacon: unknown[] = [];
    get serviceWorker() {
      return {};
    }
    sendBeacon(...o: unknown[]) {
      this.beacon = o;
      return true;
    }
  }
  class Reply {
    get url() {
      return `${VIEW}/shop?x`;
    }
  }
  return {
    fetched,
    fetch: fetched,
    Request: Asking,
    Response: Reply,
    XMLHttpRequest: Asked,
    WebSocket: class extends Loader {},
    EventSource: class extends Loader {},
    FontFace: class extends Loader {},
    navigator: new Page(),
    indexedDB: {},
    caches: {},
    SharedWorker: class {},
  };
}
type Scope = ReturnType<typeof scope>;
const asGlobal = (s: Scope) => s as unknown as typeof globalThis;

it("every way to ask goes under the view, and is read back as the application wrote it", async () => {
  const s = scope();
  adaptNetwork(asGlobal(s), addresses);
  await s.fetch("/api", { mode: "same-origin", method: "POST" });
  await s.fetch(new URL("http://localhost:5173/x"));
  await s.fetch("https://example.org/");
  expect(s.fetched.mock.calls).toEqual([
    [`${VIEW}/api`, { mode: "cors", method: "POST", referrerPolicy: "no-referrer" }],
    [`${VIEW}/x`, undefined],
    ["https://example.org/", undefined],
  ]);
  const request = new s.Request("/r", { mode: "same-origin" });
  expect(request).toMatchObject({
    address: `${VIEW}/r`,
    options: { mode: "cors" },
    url: "http://elpis.lan/r",
  });
  expect(new s.Request(request).address).toBe(`copy of ${VIEW}/r`);
  await s.fetch(request as unknown as Request);
  expect(s.fetched.mock.lastCall?.[0]).toBe(request);
  expect(new s.Response().url).toBe("http://elpis.lan/shop?x");
  const asked = new s.XMLHttpRequest();
  asked.open("GET", "c", true);
  expect([asked.opened, asked.responseURL]).toEqual([["GET", `${VIEW}/a/c`, true], "http://elpis.lan/x"]);
  expect(new s.WebSocket("ws://localhost:5173/hmr", "vite-hmr")).toMatchObject({
    address: "ws://elpis.lan/webview/ID/hmr",
    options: ["vite-hmr"],
  });
  expect(new s.EventSource("/events").address).toBe(`${VIEW}/events`);
  expect(new s.FontFace("Own", "url(/own.woff2)").options).toEqual([`url(${VIEW}/own.woff2)`]);
  // The address of the page, which holds the id of the view, is told to nobody.
  await s.fetch("https://example.org/", { referrerPolicy: "unsafe-url" });
  expect(s.fetched.mock.lastCall?.[1]).toEqual({ referrerPolicy: "no-referrer" });
  s.navigator.sendBeacon("/log", "x");
  expect(s.navigator.beacon).toEqual([`${VIEW}/log`, "x"]);
});

it("what the browser would refuse is absent, so that libraries do without it", () => {
  const s = scope();
  adaptNetwork(asGlobal(s), addresses);
  expect(["indexedDB", "caches", "SharedWorker"].filter((name) => name in s)).toEqual([]);
  expect("serviceWorker" in s.navigator).toBe(false);
});

it("a worker loads its other scripts under the view", () => {
  const importScripts = vi.fn();
  const s = { ...scope(), importScripts };
  Reflect.deleteProperty(s, "XMLHttpRequest");
  adaptWorkerScope(asGlobal(s), addresses, `${VIEW}/w/main.js`);
  s.importScripts("/a.js", "b.js");
  expect(importScripts.mock.calls).toEqual([[`${VIEW}/a.js`, `${VIEW}/a/b.js`]]);
  expect(String((s as unknown as { location: URL }).location)).toBe("http://elpis.lan/w/main.js");
});

it("a worker starts with the script of the page, then its own: by its address, or by its text when the page made it", () => {
  const started: string[] = [];
  class Asked {
    responseText = "own()";
    open(_method: string, address: string) {
      expect(address).toBe("blob:null/1");
    }
    send() {}
  }
  vi.stubGlobal("XMLHttpRequest", Asked);
  vi.stubGlobal(
    "Worker",
    class {
      constructor(address: string) {
        started.push(decodeURIComponent(decodeURIComponent(address)));
      }
    },
  );
  adaptWorkers(
    '((ELPIS_VIEW)=>{CODE\n})({"refresh":"5; url=/x(1)"})',
    { base: "/webview/ID", port: 5173 },
    addresses,
  );
  for (const type of ["classic", "module"] as const)
    for (const address of ["/w.js", "blob:null/1"]) new Worker(address, { type });
  vi.unstubAllGlobals();
  const adapted = (script: string) =>
    `((ELPIS_VIEW)=>{CODE\n})(${JSON.stringify({ base: "/webview/ID", port: 5173, worker: { script, origin: location.origin } })})`;
  const own = "data:text/javascript,";
  expect(started).toEqual([
    `${own}${adapted(`${VIEW}/w.js`)};importScripts("${VIEW}/w.js")`,
    `${own}${adapted("blob:null/1")};own()`,
    `${own}import "${own}${adapted(`${VIEW}/w.js`)}";import "${VIEW}/@elpis-worker/w.js"`,
    `${own}import "${own}${adapted("blob:null/1")}";own()`,
  ]);
});
