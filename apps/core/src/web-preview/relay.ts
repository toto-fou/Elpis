// SPDX-License-Identifier: MIT
/** apps/core/src/web-preview/relay.ts — requests to `/webview/<id>/…`: HTTP and WebSocket passed to a server of the account's sandbox, for the page Elpis frames and for that page alone. */
import { request as httpRequest } from "node:http";
import type { IncomingHttpHeaders, IncomingMessage, RequestOptions, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { buffer } from "node:stream/consumers";

import { warnThrottled } from "@elpis/common";

import { serverTexts } from "../language";
import { pageAccess, pairs, replyHeaders, requestHeaders, viewHeaders, viewPolicy } from "./headers";
import type { Body, PageNetwork, ViewAddress } from "./headers";
import {
  expired,
  moduleAddresses,
  NOTICE_POLICY,
  noticePage,
  pageStart,
  styleAddresses,
  toUtf8,
  WORKER_MODULES,
} from "./page";
import { NoServer, openTunnel, TunnelAgent, Turns } from "./tunnel";
import type { TunnelHost } from "./tunnel";
import type { Asker, View, Views } from "./views";

export const WEB_VIEW = "/webview";
const VIEW_PATH = /^\/webview\/([\w-]{43})(\/[^?]*)?(\?.*)?$/su;
export const FRAMES: ReadonlySet<string> = new Set(["document", "embed", "frame", "iframe", "object"]);
const LAST_FRAMES_MS = 10_000;
const COOKIE_LINE_MAX = 8192;
/** Per account, whatever its ports: a sandbox accepts 96 tunnels, those kept a few seconds for the next requests included. */
const MAX_REQUESTS = 32;
const MAX_WEBSOCKETS = 32;
const HANDSHAKE_MS = 15_000;
/** A request that moves nothing from one check to the next gives its place to one that waits. */
const SILENCE_CHECK_MS = 15_000;

interface RelayDeps {
  readonly views: Views;
  /** Throws when the account has no host or is suspended. */
  readonly host: (uid: number) => Promise<TunnelHost>;
  readonly network: (uid: number) => Promise<PageNetwork>;
  /** Script put at the start of the pages. */
  readonly script: () => string;
}

/** What the address of a request says, as the browser wrote it. */
interface ViewPath {
  readonly id: string;
  /** Path and query for the server; `""` for the view itself. */
  readonly path: string;
  /** Page that asks for its cookies, after the `?` of the view itself. */
  readonly page: string;
}

/** A request, and what Elpis knows of the browser behind it. */
export interface ViewRequest extends ViewPath {
  readonly host: string;
  readonly asker: Asker | null;
}

/** A request relayed to a server. */
interface Target extends ViewAddress {
  readonly path: string;
  /** Asked for by a worker that loads modules. */
  readonly isInWorker: boolean;
  readonly policy: string;
}

export function readViewPath(url: string): ViewPath | null {
  const m = VIEW_PATH.exec(url);
  if (m === null) return null;
  const [, id = "", path, query = ""] = m;
  return path === undefined ? { id, path: "", page: query.slice(1) } : { id, path: path + query, page: "" };
}

/** Answered as a page: over plain HTTP the browser only says it by asking for secure pages. */
const isPageRequest = (h: IncomingHttpHeaders): boolean =>
  h["sec-fetch-dest"] === undefined
    ? h["upgrade-insecure-requests"] === "1"
    : FRAMES.has(String(h["sec-fetch-dest"]));

/** The isolated page has no origin, and the frame around it asks for pages only: any other request comes from somewhere else. */
function isExpected({ headers: h, method }: IncomingMessage, o: ViewRequest): boolean {
  // The page around the view, as it is left.
  if (o.path === "" && method === "DELETE") return o.asker !== null;
  if (h.origin !== undefined && h.origin !== "null") return false;
  if (h["service-worker"] !== undefined) return false;
  if (h["sec-fetch-dest"] === "document") return o.asker !== null;
  const site = h["sec-fetch-site"];
  if (site === undefined) return h.referer === undefined;
  // `none`: the browser itself, as Firefox says of the redirect that follows a form.
  const isFrame = o.path === "" ? method === "HEAD" : isPageRequest(h);
  return site === "cross-site" || (isFrame && site !== "same-site");
}

/** Pages, style sheets and modules of workers are adapted to the view when their text is there to read. */
function bodyOf(req: IncomingMessage, r: IncomingMessage, type: string, at: Target): Body {
  const isText =
    req.method !== "HEAD" &&
    ![204, 205, 206, 304].includes(r.statusCode ?? 0) &&
    (r.headers["content-encoding"] ?? "identity") === "identity" &&
    !/^\s*attachment/iu.test(r.headers["content-disposition"] ?? "");
  if (isText && type.startsWith("text/css")) return "style";
  if (isText && at.isInWorker && type.includes("javascript")) return "module";
  return isText && type.startsWith("text/html") && isPageRequest(req.headers) ? "page" : "as-is";
}

const pathOnly = (path: string): string => path.split("?", 1)[0] ?? "";

/** Refusal of an upgrade: the socket is closed even when the client keeps its side open. */
function refuseUpgrade(socket: Duplex, status: string): void {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`, () => socket.destroy());
}

export interface Relay {
  readonly answer: (req: IncomingMessage, res: ServerResponse, o: ViewRequest) => Promise<void>;
  readonly upgrade: (req: IncomingMessage, o: ViewRequest) => Promise<void>;
  /** To call regularly: views and connections nobody uses any more. */
  readonly sweep: () => void;
  readonly close: () => void;
}

export function createRelay(deps: RelayDeps): Relay {
  const { views } = deps;
  const tunnels = new TunnelAgent(async (uid, port) => openTunnel(await deps.host(uid), port));
  /** For a request that must not be sent twice, as a kept connection may close under it. */
  const own: RequestOptions = { createConnection: (o, done) => tunnels.createConnection(o, done) };
  const turns = new Turns(MAX_REQUESTS);
  const webSockets = new Map<number, number>();
  const networks = new Map<number, { value: Promise<PageNetwork>; until: number }>();

  /** Network profile of the account, read again every 10 s. */
  function networkOf(uid: number): Promise<PageNetwork> {
    const known = networks.get(uid);
    if (known !== undefined && known.until > Date.now()) return known.value;
    const value = deps.network(uid);
    networks.set(uid, { value, until: Date.now() + 10_000 });
    value.catch(() => networks.delete(uid));
    return value;
  }

  function notice(
    req: IncomingMessage,
    res: ServerResponse,
    status: number,
    page: Parameters<typeof noticePage>,
  ): void {
    if (res.headersSent) return void res.destroy();
    const isPage = isPageRequest(req.headers);
    const type = ["Content-Type", isPage ? "text/html; charset=utf-8" : "text/plain; charset=utf-8"];
    res.writeHead(status, [...type, ...viewHeaders(NOTICE_POLICY), ...pageAccess(req.headers.origin)]);
    res.end(isPage ? noticePage(...page) : page[1]);
  }

  function fail(req: IncomingMessage, res: ServerResponse, v: View, e: unknown): void {
    const { language, port } = v.target;
    const t = serverTexts(language);
    if (e instanceof NoServer)
      return notice(req, res, 502, [
        language,
        t("pages:preview.no_server.title", { port }),
        t("pages:preview.no_server.text"),
        req.method === "GET",
      ]);
    warnThrottled("[preview] server of the sandbox not reached", e);
    notice(req, res, 502, [
      language,
      t("pages:preview.unreachable.title"),
      t("pages:preview.unreachable.text"),
    ]);
  }

  /** Reply of the server, with what a page and a style sheet need to work under the view. */
  function pass(req: IncomingMessage, res: ServerResponse, r: IncomingMessage, v: View, at: Target): void {
    for (const line of r.headers["set-cookie"] ?? []) v.cookies.set(line, pathOnly(at.path));
    const type = (r.headers["content-type"] ?? "").toLowerCase();
    const body = bodyOf(req, r, type, at);
    const { origin } = req.headers;
    // Without the text of the status, which Node refuses only after having kept it.
    res.writeHead(r.statusCode ?? 502, replyHeaders(r.rawHeaders, at, { ...at, origin, body }));
    r.once("error", () => res.destroy());
    if (body === "page") {
      v.page = at.path;
      res.write(pageStart(deps.script(), at, r.headers["refresh"]?.toString()));
      r.pipe(toUtf8(type)).pipe(res);
    } else if (body === "as-is") r.pipe(res);
    else r.pipe((body === "style" ? styleAddresses : moduleAddresses)(at)).pipe(res);
  }

  /** The request of the browser, as a page of `localhost` would send it. */
  function ask(
    req: IncomingMessage,
    v: View,
    path: string,
    by: RequestOptions,
    o: { isPlain?: boolean; isUpgrade?: boolean },
  ) {
    const { uid, port, frontEnd } = v.target;
    const cookie = v.cookies.get(pathOnly(path));
    return httpRequest({
      ...by,
      host: String(uid),
      port,
      method: req.method,
      path,
      headers: requestHeaders(req.rawHeaders, { port, cookie, page: v.page, frontEnd, ...o }),
      setDefaultHeaders: false,
    });
  }

  function relay(req: IncomingMessage, res: ServerResponse, v: View, at: Target, again = true): void {
    const repeatable = req.method === "GET" || req.method === "HEAD";
    const isPlain =
      at.isInWorker ||
      isPageRequest(req.headers) ||
      req.headers["sec-fetch-dest"] === "style" ||
      (req.headers.accept ?? "").startsWith("text/css");
    // A second try gets its own connection too: the others kept have closed with the first.
    const upstream = ask(req, v, at.path, repeatable && again ? { agent: tunnels } : own, { isPlain });
    let settled = false;
    res.once("close", () => upstream.destroy());
    upstream.once("response", (r) => {
      settled = true;
      try {
        pass(req, res, r, v, at);
      } catch (e) {
        r.destroy();
        fail(req, res, v, e);
      }
    });
    upstream.on("error", (e) => {
      if (settled || res.destroyed) return;
      settled = true;
      if (repeatable && upstream.reusedSocket) relay(req, res, v, at, false);
      else fail(req, res, v, e);
    });
    // Nothing usable came, such as an upgrade nobody asked for.
    upstream.once("close", () => {
      if (!settled && !res.destroyed) fail(req, res, v, new Error("no reply"));
    });
    req.pipe(upstream);
  }

  /** Relays in its turn, unless the browser left meanwhile. */
  function enter(req: IncomingMessage, res: ServerResponse, v: View, at: Target): void {
    const { uid } = v.target;
    const { socket } = req;
    const forget = v.onEnd(() => res.destroy());
    if (res.destroyed) return forget();
    let watch: NodeJS.Timeout | undefined;
    const leave = turns.take(uid, () => {
      let moved = 0;
      // The front end does not tell that the browser has left a stream while its server says nothing.
      watch = setInterval(() => {
        const now = socket.bytesRead + socket.bytesWritten;
        if (now === moved && turns.isWaited(uid)) res.destroy();
        moved = now;
      }, SILENCE_CHECK_MS);
      try {
        relay(req, res, v, at);
      } catch (e) {
        fail(req, res, v, e);
      }
    });
    res.once("close", () => {
      clearInterval(watch);
      forget();
      leave();
    });
  }

  /** The view itself, without a path: the cookies a page may read and write; the frame around it only asks whether the view is still there. */
  async function cookies(req: IncomingMessage, res: ServerResponse, v: View, page: string): Promise<void> {
    const headers = [...viewHeaders(NOTICE_POLICY), ...pageAccess(req.headers.origin)];
    if (req.method === "GET") {
      res.writeHead(200, ["Content-Type", "text/plain; charset=utf-8", ...headers]);
      return void res.end(Buffer.from(v.cookies.get(page, true), "latin1"));
    }
    if (req.method === "POST") {
      if (!(Number(req.headers["content-length"]) <= COOKIE_LINE_MAX))
        return void res.writeHead(413, headers).end();
      v.cookies.set((await buffer(req)).toString("latin1"), page, true);
    }
    res.writeHead(204, headers).end();
  }

  async function answer(req: IncomingMessage, res: ServerResponse, o: ViewRequest): Promise<void> {
    const h = req.headers;
    const v = isExpected(req, o) ? await views.find(o.id, o.asker) : null;
    if (v === null) {
      res.setHeader("connection", "close");
      return notice(req, res, 404, expired(h.cookie));
    }
    // Asked for before its requests by the browser, which finds them foreign; the server only knows its own page.
    if (req.method === "OPTIONS" && h["access-control-request-method"] !== undefined)
      return void res
        .writeHead(204, [
          ...pageAccess(h.origin),
          "Access-Control-Allow-Methods",
          h["access-control-request-method"],
          "Access-Control-Allow-Headers",
          h["access-control-request-headers"] ?? "",
          "Access-Control-Max-Age",
          "600",
        ])
        .end();
    if (o.path === "" && req.method === "DELETE") views.end(o.id);
    if (o.path === "") return cookies(req, res, v, o.page);
    const { port, uid } = v.target;
    // Alone in a tab, the page would lose the frame that keeps it on its server.
    if (h["sec-fetch-dest"] === "document") {
      const query = new URLSearchParams({ port: String(port), path: o.path });
      return void res.writeHead(302, { location: `${WEB_VIEW}?${query}`, "cache-control": "no-store" }).end();
    }
    const address = { host: o.host, base: `${WEB_VIEW}/${o.id}`, port };
    const policy = viewPolicy(await networkOf(uid), address);
    const isInWorker = o.path.startsWith(WORKER_MODULES);
    const path = isInWorker ? o.path.slice(WORKER_MODULES.length - 1) : o.path;
    enter(req, res, v, { ...address, path, policy, isInWorker });
  }

  async function upgrade(req: IncomingMessage, o: ViewRequest): Promise<void> {
    const { socket } = req;
    const v = isExpected(req, o) ? await views.find(o.id, o.asker) : null;
    // A WebSocket ignores the access rights of pages: only one without an origin may open it.
    if (v === null || o.path === "" || req.headers.origin !== "null")
      return refuseUpgrade(socket, "404 Not Found");
    const { uid } = v.target;
    const open = webSockets.get(uid) ?? 0;
    if (open >= MAX_WEBSOCKETS) return refuseUpgrade(socket, "503 Service Unavailable");
    webSockets.set(uid, open + 1);
    const upstream = ask(req, v, o.path, own, { isUpgrade: true });
    const forget = v.onEnd(() => socket.destroy());
    const closed = (): void => {
      forget();
      upstream.destroy();
      const left = (webSockets.get(uid) ?? 1) - 1;
      if (left > 0) webSockets.set(uid, left);
      else webSockets.delete(uid);
    };
    if (socket.destroyed) closed();
    else socket.once("close", closed);
    // Some servers say nothing at all to a WebSocket that is not theirs.
    upstream.setTimeout(HANDSHAKE_MS, () => upstream.destroy(new Error("no answer to the handshake")));
    const refuse = (): void => refuseUpgrade(socket, "502 Bad Gateway");
    upstream.once("error", refuse);
    upstream.once("response", (r) => {
      r.destroy();
      refuse();
    });
    upstream.once("upgrade", (r, remote, first) => {
      let lines = "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n";
      for (const [name, value] of pairs(r.rawHeaders))
        if (/^sec-websocket-/iu.test(name)) lines += `${name}: ${value}\r\n`;
      socket.write(`${lines}\r\n`, "latin1");
      if (first.length > 0) socket.write(first);
      remote.on("error", () => remote.destroy());
      // Ended normally: the last frames still have to reach the browser.
      remote.once("close", () => {
        if (remote.readableEnded) socket.setTimeout(LAST_FRAMES_MS, () => socket.destroy());
        else socket.destroy();
      });
      socket.once("close", () => remote.destroy());
      remote.pipe(socket).pipe(remote);
    });
    upstream.end();
  }

  function sweep(): void {
    views.sweep().catch((e: unknown) => warnThrottled("[preview] sessions not checked", e));
    for (const [uid, n] of networks) if (n.until < Date.now()) networks.delete(uid);
  }

  function close(): void {
    views.close();
    tunnels.destroy();
  }

  return { answer, upgrade, sweep, close };
}
