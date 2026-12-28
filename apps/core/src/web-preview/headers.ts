// SPDX-License-Identifier: MIT
/** apps/core/src/web-preview/headers.ts — headers between the browser and a previewed server: the server believes it answers on `localhost:PORT`, its page is isolated from Elpis, and nothing it sends acts on the host name they share. */
import type { ProfilReseau } from "@elpis/sandbox/shared";

import type { IncomingHttpHeaders } from "node:http";

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "upgrade",
]);
/** Added by the front end: they would tell the server it is not on localhost. */
const FRONT_END = /^(?:forwarded|via|x-real-ip|x-forwarded-.+)$/u;
/** What a browser sends to open a page, and what a body needs. */
const FROM_BROWSER =
  /^(?:accept|cache|content|dnt|if|origin|pragma|priority|range|save|sec|transfer|upgrade|user)(?:-|$)/u;
/** Written again by Elpis, or no business of the server. */
const REPLACED_IN_REQUEST = new Set(["cookie", "host", "referer", "sec-fetch-storage-access"]);
/** Act on the whole host name (Elpis included) or on the web server in front of it, ask the person for a password in its name, keep the page from being shown, or load an address outside the view. */
const DROPPED_FROM_REPLY = new Set([
  "accept-ch",
  "activate-storage-access",
  "age",
  "alt-svc",
  "cache-control",
  "clear-site-data",
  "critical-ch",
  "document-isolation-policy",
  "expires",
  "link",
  "nel",
  "origin-agent-cluster",
  "pragma",
  "referrer-policy",
  "refresh",
  "report-to",
  "reporting-endpoints",
  "service-worker-allowed",
  "set-cookie",
  "set-login",
  "speculation-rules",
  "strict-transport-security",
  "transfer-encoding",
  "use-as-dictionary",
  "www-authenticate",
  "x-frame-options",
  "x-sendfile",
]);
/** Rights and policies of another page, sessions and reports the browser would attach to the host name, orders to an nginx in front of Elpis (its streams excepted). */
const DROPPED_FAMILIES =
  /^(?:access-control|attribution-reporting|content-security-policy|cross-origin|public-key-pins|sec|secure-session|x-accel)(?:-|$)(?!buffering$)/u;
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])$/u;
/** A host name a content policy can carry (an IPv6 address cannot be written there). */
const POLICY_HOST = /^[a-z0-9.-]+(?::\d{1,5})?$/iu;

/** Where a view is, seen from the browser. */
export interface ViewAddress {
  /** Host name and port of Elpis, as the browser asks for them. */
  readonly host: string;
  /** `/webview/<id>` */
  readonly base: string;
  readonly port: number;
}

export function* pairs(raw: readonly string[]): Generator<[string, string]> {
  for (let i = 0; i + 1 < raw.length; i += 2) yield [raw[i] ?? "", raw[i + 1] ?? ""];
}

/** Names a front end adds to every request, such as who the person is or the password it asks for: the browser had none of them to open the view. */
export const frontEndNames = (h: IncomingHttpHeaders): ReadonlySet<string> =>
  new Set(Object.keys(h).filter((name) => !FROM_BROWSER.test(name)));

/** Browser → server, as a flat list (order and duplicates kept): what a page of `localhost:PORT` would send. */
export function requestHeaders(
  raw: readonly string[],
  o: {
    port: number;
    cookie: string;
    page: string;
    frontEnd: ReadonlySet<string>;
    isPlain?: boolean;
    isUpgrade?: boolean;
  },
): string[] {
  const local = `http://localhost:${o.port}`;
  const out = ["Host", `localhost:${o.port}`];
  for (const [name, value] of pairs(raw)) {
    const key = name.toLowerCase();
    if (HOP_BY_HOP.has(key) || FRONT_END.test(key) || REPLACED_IN_REQUEST.has(key)) continue;
    if (o.frontEnd.has(key) || (key === "accept-encoding" && o.isPlain)) continue;
    out.push(name, key === "origin" ? local : key === "sec-fetch-site" ? "same-origin" : value);
  }
  out.push("Referer", local + o.page);
  if (o.cookie) out.push("Cookie", o.cookie);
  if (o.isUpgrade) out.push("Connection", "Upgrade", "Upgrade", "websocket");
  return out;
}

/** Address of a redirect: under the view for the server itself, whatever name it uses; `null` when unreadable. */
export function replyLocation(value: string, path: string, v: ViewAddress): string | null {
  const local = `http://localhost:${v.port}`;
  if (!URL.canParse(value, local + path)) return null;
  const u = new URL(value, local + path);
  const isServer =
    u.host.toLowerCase() === v.host.toLowerCase() ||
    (LOCAL_HOST.test(u.hostname) && Number(u.port || 80) === v.port);
  return isServer ? v.base + u.pathname + u.search + u.hash : u.href;
}

/** Lets the isolated page, which has no origin, read a reply; nothing here depends on the cookies of the browser. */
export function pageAccess(origin: string | undefined, names: readonly string[] = []): string[] {
  if (origin !== "null") return [];
  const out = ["Access-Control-Allow-Origin", "null", "Access-Control-Allow-Credentials", "true"];
  return names.length > 0 ? [...out, "Access-Control-Expose-Headers", names.join(", ")] : out;
}

/** Never kept by the browser, never named to another site, isolated even when opened alone. */
export const viewHeaders = (policy: string): string[] => [
  "Cache-Control",
  "no-store",
  "Referrer-Policy",
  "no-referrer",
  "Content-Security-Policy",
  policy,
];

/** What the relay does with a body: passed on as it is, or adapted to the view. */
export type Body = "as-is" | "module" | "page" | "style";

/** Server → browser, for a request to `path`. */
export function replyHeaders(
  raw: readonly string[],
  v: ViewAddress,
  o: { path: string; origin: string | undefined; policy: string; body: Body },
): string[] {
  const out: string[] = [];
  for (const [name, value] of pairs(raw)) {
    const key = name.toLowerCase();
    if (HOP_BY_HOP.has(key) || DROPPED_FROM_REPLY.has(key) || DROPPED_FAMILIES.test(key)) continue;
    if (o.body !== "as-is" && (key === "content-length" || key === "etag")) continue;
    if (key === "location") {
      const location = replyLocation(value, o.path, v);
      if (location !== null) out.push(name, location);
    } else if (o.body === "page" && key === "content-type") out.push(name, "text/html; charset=utf-8");
    else out.push(name, value);
  }
  const names = [...new Set([...pairs(out)].map(([name]) => name))];
  return [...out, ...viewHeaders(o.policy), ...pageAccess(o.origin, names)];
}

/** Addresses of a view in a content policy, or all of Elpis when its host name cannot be written there; under both schemes, since a policy takes one for the other on the default ports only. */
function sources({ host, base }: ViewAddress, scheme: "http" | "ws", end = "/"): string[] {
  if (!POLICY_HOST.test(host)) return ["'self'"];
  return [scheme, `${scheme}s`].map((s) => `${s}://${host}${base}${end}`);
}

/** The pages of a view, for the frame that shows them. */
export const pageSources = (v: ViewAddress): string => sources(v, "http").join(" ");

/** All that the page of a view may ask of Elpis: its server and its cookies. */
const viewSources = (v: ViewAddress): string[] => [
  ...new Set([...sources(v, "http"), ...sources(v, "http", ""), ...sources(v, "ws")]),
];

/** Network profile of the sandbox, as far as the page is concerned. */
export type PageNetwork = Pick<ProfilReseau, "mode" | "ips" | "domains" | "ports">;

/** Isolation of a view, never with `allow-same-origin`: its page would act as the account. */
export const ISOLATION = "sandbox allow-scripts allow-forms allow-modals allow-downloads";

/** Policy of a view; under a filtered network profile, its page loads nothing from hosts the sandbox could not reach. */
export function viewPolicy(network: PageNetwork, v: ViewAddress): string {
  if (network.mode === "bridge") return ISOLATION;
  const hosts =
    network.mode === "none"
      ? []
      : [...network.domains, ...network.ips].filter((h) => /^(?:\*\.)?[a-z0-9.-]+$/iu.test(h));
  // A host alone stands for 80 and 443, as a profile without ports does.
  const ports = network.ports.length > 0 ? network.ports.map((p) => `:${p}`) : [""];
  const allowed = [...viewSources(v), ...hosts.flatMap((h) => ports.map((p) => h + p))].join(" ");
  return `default-src ${allowed} data: blob: 'unsafe-inline' 'unsafe-eval'; form-action ${allowed}; ${ISOLATION}`;
}
