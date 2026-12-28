// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/web-preview/network.ts — requests of a previewed application, from its page or from a worker, sent to its server whatever address it writes. */
import type { Addresses, PreviewedServer } from "./addresses";

/** Refused to a page without an origin: absent, a library does without them; present, it fails on them. */
const REFUSED = ["indexedDB", "caches", "cookieStore", "navigation", "SharedWorker"];
const REFUSED_BY_NAVIGATOR = ["serviceWorker", "locks", "storage"];

/** Same constructor as the browser's, given other arguments. */
export function built<T extends object, A extends unknown[]>(real: T, change: (...args: A) => unknown[]): T {
  return new Proxy(real, {
    construct: (target, args: A, made) =>
      Reflect.construct(target as unknown as new () => object, change(...args), made) as object,
  });
}

/** Getter of an address, given back as the application knows it. */
export function readAsServer(prototype: object, name: string, { toServer }: Addresses): void {
  const real = Object.getOwnPropertyDescriptor(prototype, name);
  Object.defineProperty(prototype, name, {
    ...real,
    get(this: object): string {
      return toServer(String(real?.get?.call(this)));
    },
  });
}

export function adaptNetwork(scope: typeof globalThis, addresses: Addresses): void {
  const { toView } = addresses;
  for (const name of REFUSED) Reflect.deleteProperty(scope, name);
  const { fetch, Request, XMLHttpRequest, navigator } = scope;
  const shared = Object.getPrototypeOf(navigator) as Navigator;
  for (const name of REFUSED_BY_NAVIGATOR) Reflect.deleteProperty(shared, name);

  // The page is foreign to its own server for the browser, which would refuse it a `same-origin` request.
  function asked(from: RequestInfo | URL, o?: RequestInit): [RequestInfo, RequestInit?] {
    const address = from instanceof Request ? from : toView(String(from));
    if (o?.mode !== "same-origin" && !o?.referrerPolicy) return [address, o];
    const mode = o.mode === "same-origin" ? "cors" : o.mode;
    return [address, { ...o, ...(mode && { mode }), referrerPolicy: "no-referrer" }];
  }
  scope.Request = built(Request, asked);
  scope.fetch = (from, o) => fetch(...asked(from, o));
  readAsServer(scope.Response.prototype, "url", addresses);
  readAsServer(Request.prototype, "url", addresses);
  if (XMLHttpRequest !== undefined) {
    const { open } = XMLHttpRequest.prototype;
    XMLHttpRequest.prototype.open = function (...[method, address, ...rest]: unknown[]) {
      Reflect.apply(open, this, [method, toView(String(address)), ...rest]);
    };
    readAsServer(XMLHttpRequest.prototype, "responseURL", addresses);
  }
  const loaded = (address: unknown, ...rest: unknown[]): unknown[] => [toView(String(address)), ...rest];
  scope.WebSocket = built(scope.WebSocket, loaded);
  if (scope.EventSource !== undefined) scope.EventSource = built(scope.EventSource, loaded);
  if (scope.FontFace !== undefined)
    scope.FontFace = built(scope.FontFace, (family: string, source: unknown, ...rest: unknown[]) => [
      family,
      typeof source === "string" ? addresses.style(source) : source,
      ...rest,
    ]);
  if (scope.Worklet !== undefined) {
    const { addModule } = scope.Worklet.prototype;
    scope.Worklet.prototype.addModule = function (address, o) {
      return addModule.call(this, toView(String(address)), o);
    };
  }
  const beacon = shared.sendBeacon;
  if (beacon !== undefined)
    shared.sendBeacon = function (address, data) {
      return beacon.call(this, toView(String(address)), data);
    };
}

/** Under the view, for the modules of a worker: no import map holds there, so that Elpis writes their addresses itself (apps/core/src/web-preview/page.ts). */
const WORKER_MODULES = "/@elpis-worker/";

/** Text behind an address made by the page, read at once: the application may forget the address as soon as its worker is made. */
function textOf(address: string): string {
  const asked = new XMLHttpRequest();
  asked.open("GET", address, false);
  asked.send();
  return asked.responseText;
}

/** Workers start from an address of the page itself, which adapts them, then load their script: a page without an origin may not load one by its address. */
export function adaptWorkers(source: string, server: PreviewedServer, { toView }: Addresses): void {
  const code = source.slice(0, source.lastIndexOf("\n})(") + 3);
  const asUrl = (text: string): string => `data:text/javascript,${encodeURIComponent(text)}`;
  const start = (address: string, type: WorkerType | undefined): string => {
    const script = new URL(toView(address), document.baseURI).href;
    const adapt = `${code}(${JSON.stringify({ ...server, worker: { script, origin: location.origin } })})`;
    const own = /^(?:blob|data):/u.test(script) ? textOf(script) : undefined;
    if (type !== "module") return asUrl(`${adapt};${own ?? `importScripts(${JSON.stringify(script)})`}`);
    const module = script.replace(`${server.base}/`, server.base + WORKER_MODULES);
    return asUrl(`import ${JSON.stringify(asUrl(adapt))};${own ?? `import ${JSON.stringify(module)}`}`);
  };
  window.Worker = built(Worker, (address: string | URL, o?: WorkerOptions) => [
    start(String(address), o?.type),
    o,
  ]);
}

/** In a worker: its own requests, and the scripts it asks for by their address, often built from the one of its own script. */
export function adaptWorkerScope(scope: typeof globalThis, addresses: Addresses, script: string): void {
  adaptNetwork(scope, addresses);
  Object.defineProperty(scope, "location", { value: new URL(addresses.toServer(script)) });
  const { importScripts } = scope as unknown as { importScripts?: (...addresses: string[]) => void };
  if (importScripts !== undefined)
    Object.assign(scope, {
      importScripts: (...list: string[]) => importScripts(...list.map((a) => addresses.toView(String(a)))),
    });
}
