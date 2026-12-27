// SPDX-License-Identifier: MIT
/** apps/core/src/web-preview/headers.ts — headers between the browser and a previewed server: the server believes it answers on `localhost:PORT`, and nothing it sends acts on Elpis, which shares the host name. */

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
/** Act on the whole host name (Elpis included), keep the page from being framed, or let a file outlive its server. */
const DROPPED_FROM_REPLY = new Set([
  "age",
  "alt-svc",
  "cache-control",
  "clear-site-data",
  "expires",
  "nel",
  "pragma",
  "public-key-pins",
  "public-key-pins-report-only",
  "report-to",
  "reporting-endpoints",
  "service-worker-allowed",
  "set-login",
  "strict-transport-security",
  "x-frame-options",
]);
const CSP = /^content-security-policy(?:-report-only)?$/u;
const LOCAL_URL = /^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::([0-9]+))?(?=[/?#]|$)/iu;

/** What both directions need to know about the previewed server. */
export interface HeaderContext {
  readonly port: number;
  /** Origin of the preview as the browser sees it. */
  readonly origin: string;
  /** Cookies of Elpis itself: neither shown to the server nor set by it. */
  readonly isReserved: (cookie: string) => boolean;
}

function* pairs(raw: readonly string[]): Generator<[string, string]> {
  for (let i = 0; i + 1 < raw.length; i += 2) yield [raw[i] ?? "", raw[i + 1] ?? ""];
}

const cookieName = (cookie: string): string => (cookie.split("=", 1)[0] ?? "").trim();

/** Browser → server, as a flat list (order and duplicates kept). */
export function requestHeaders(raw: readonly string[], c: HeaderContext, upgrade = false): string[] {
  const local = `http://localhost:${c.port}`;
  const out = ["Host", `localhost:${c.port}`];
  for (const [name, value] of pairs(raw)) {
    const key = name.toLowerCase();
    if (key === "host" || HOP_BY_HOP.has(key) || FRONT_END.test(key)) continue;
    if (key === "cookie") {
      const kept = value.split(";").filter((x) => !c.isReserved(cookieName(x)));
      if (kept.length > 0) out.push(name, kept.join(";").trim());
    } else if ((key === "origin" || key === "referer") && value.startsWith(c.origin))
      out.push(name, local + value.slice(c.origin.length));
    else out.push(name, value);
  }
  if (upgrade) out.push("Connection", "Upgrade", "Upgrade", "websocket");
  return out;
}

/** A policy without `frame-ancestors`, which Elpis decides. */
function withoutAncestors(policy: string): string {
  return policy
    .split(";")
    .filter((d) => !/^\s*frame-ancestors(?:\s|$)/iu.test(d))
    .join(";")
    .trim();
}

/** Attributes that make the browser drop a cookie over plain HTTP. */
const HTTPS_ONLY = /^\s*(?:secure|partitioned|samesite\s*=\s*none)\s*$/iu;

/** `null` for a cookie of Elpis or without a name (its value could pass for one); never for other hosts (`Domain`). */
function replyCookie(value: string, c: HeaderContext): string | null {
  if (/^\s*=/u.test(value) || c.isReserved(cookieName(value))) return null;
  const [pair = "", ...attributes] = value.split(";");
  const secure = c.origin.startsWith("https:");
  return [
    pair,
    ...attributes.filter((a) => !/^\s*domain\s*=/iu.test(a) && (secure || !HTTPS_ONLY.test(a))),
  ].join(";");
}

/** Redirect to the server itself, whichever local name it uses, brought back to the preview's origin. */
function replyLocation(value: string, c: HeaderContext): string {
  const m = LOCAL_URL.exec(value);
  return m !== null && Number(m[1] ?? 80) === c.port ? c.origin + value.slice(m[0].length) : value;
}

/** Server → browser, `policy` added. Nothing is cached: two previewed servers share the origin, and the browser would run a file of one in the page of the other. */
export function replyHeaders(raw: readonly string[], c: HeaderContext, policy: string): string[] {
  const out: string[] = [];
  for (const [name, value] of pairs(raw)) {
    const key = name.toLowerCase();
    if (HOP_BY_HOP.has(key) || DROPPED_FROM_REPLY.has(key)) continue;
    if (key === "set-cookie") {
      const cookie = replyCookie(value, c);
      if (cookie !== null) out.push(name, cookie);
    } else if (key === "location") out.push(name, replyLocation(value, c));
    else if (CSP.test(key)) {
      const kept = withoutAncestors(value);
      if (kept) out.push(name, kept);
    } else out.push(name, value);
  }
  out.push("Cache-Control", "no-store", "Content-Security-Policy", policy);
  return out;
}

/** Network profile of the sandbox, as far as the page is concerned. */
export interface PageNetwork {
  readonly mode: string;
  readonly ips: readonly string[];
  readonly domains: readonly string[];
  readonly ports: readonly number[];
}

const NO_POPUPS = "sandbox allow-scripts allow-same-origin allow-forms allow-modals allow-downloads";

/** Policy of a previewed page: framed by Elpis only; under a filtered network profile, the page loads nothing from hosts the sandbox could not reach. */
export function pagePolicy(embedder: string, network: PageNetwork): string {
  const ancestors = `frame-ancestors ${embedder}`;
  if (network.mode === "bridge") return ancestors;
  const hosts =
    network.mode === "none"
      ? []
      : [...network.domains, ...network.ips].filter((h) => /^(?:\*\.)?[a-z0-9.-]+$/iu.test(h));
  const ports = network.ports.length > 0 ? network.ports : [80, 443];
  const allowed = hosts.flatMap((h) => ports.map((p) => `${h}:${p}`));
  const sources = ["'self'", "data:", "blob:", ...allowed].join(" ");
  return `default-src ${sources} 'unsafe-inline' 'unsafe-eval'; form-action ${sources}; ${NO_POPUPS}; ${ancestors}`;
}
