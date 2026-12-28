// SPDX-License-Identifier: MIT
/** packages/auth/src/csrf.ts — global CSRF guard: a mutating cross-site request that carries the session cookie gets a 403. */
import { isIP } from "node:net";

const SITES_PERMIS = new Set(["same-origin", "none"]);
const CARACTERES_SCHEMA = /^[A-Za-z0-9+\-.]+$/u;
export const METHODES_MUTANTES = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export type Entetes = Readonly<Record<string, string | string[] | undefined>>;

export function entete(e: Entetes, nom: string): string {
  const v = e[nom];
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
}

function hoteCrochets(hote: string): void {
  if (hote.startsWith("v")) {
    if (!/^v[a-fA-F0-9]+\..+$/su.test(hote)) throw new Error("IPvFuture address is invalid");
    return;
  }
  if (isIP(hote) !== 6)
    throw new Error(isIP(hote) === 4 ? "An IPv4 address cannot be in brackets" : "Invalid IPv6 URL");
}

/** Network location of a URL; throws on invalid brackets. */
export function netlocUrl(url: string): string {
  let debut = 0;
  while (debut < url.length && url.charCodeAt(debut) <= 0x20) debut++;
  let reste = url.slice(debut).replace(/[\t\r\n]/gu, "");
  const i = reste.indexOf(":");
  if (i > 0 && /^[A-Za-z]/u.test(reste) && CARACTERES_SCHEMA.test(reste.slice(0, i)))
    reste = reste.slice(i + 1);
  if (!reste.startsWith("//")) return "";
  let fin = reste.length;
  for (const c of "/?#") {
    const j = reste.indexOf(c, 2);
    if (j >= 0) fin = Math.min(fin, j);
  }
  const netloc = reste.slice(2, fin);
  const ouvre = netloc.includes("[");
  const ferme = netloc.includes("]");
  if (ouvre !== ferme) throw new Error("Invalid IPv6 URL");
  if (ouvre) {
    const hotePort = netloc.slice(netloc.lastIndexOf("@") + 1);
    const crochet = hotePort.indexOf("[");
    if (crochet > 0) throw new Error("Invalid IPv6 URL");
    if (crochet === 0) {
      const dedans = hotePort.slice(1);
      const f = dedans.indexOf("]");
      const port = f >= 0 ? dedans.slice(f + 1) : "";
      if (port && !port.startsWith(":")) throw new Error("Invalid IPv6 URL");
      hoteCrochets(f >= 0 ? dedans.slice(0, f) : dedans);
    } else {
      hoteCrochets(hotePort.split(":")[0] ?? "");
    }
  }
  return netloc;
}

/** Sec-Fetch-Site first, else Origin (`null`, or another host than Host); with neither, it is not a browser: tolerated. */
export function estInterSite(e: Entetes, hoteParDefaut = ""): boolean {
  const site = entete(e, "sec-fetch-site").trim().toLowerCase();
  if (site) return !SITES_PERMIS.has(site);
  const origine = entete(e, "origin").trim();
  if (origine.toLowerCase() === "null") return true;
  if (origine) {
    let hoteOrigine: string;
    try {
      hoteOrigine = netlocUrl(origine).toLowerCase();
    } catch {
      hoteOrigine = "";
    }
    const hote = (entete(e, "host") || hoteParDefaut).trim().toLowerCase();
    if (!hoteOrigine || hoteOrigine !== hote) return true;
  }
  return false;
}

/** Paths that other pages may call: signed webhooks, and web previews, whose isolated page is foreign to Elpis and which act with no session. */
export const PREFIXES_EXEMPTES_CSRF: readonly string[] = ["/api/webhooks/", "/webview/"];

/** Routes that open a session: checked even without a cookie (login CSRF). */
const CHEMINS_CSRF_SANS_COOKIE: ReadonlySet<string> = new Set([
  "/api/login-lite",
  "/api/auth/oidc/link-proof",
]);

const DEPART_SSO = /^\/api\/auth\/oidc\/[a-z0-9][a-z0-9-]{0,30}\/start$/u;

/** True for a route that opens a session or starts a sign-in (`login-lite`, start of a provider's SSO). */
export function cheminSansCookie(chemin: string): boolean {
  return CHEMINS_CSRF_SANS_COOKIE.has(chemin) || DEPART_SSO.test(chemin);
}
