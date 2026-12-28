// SPDX-License-Identifier: MIT
/** apps/core/src/web-preview/cookies.ts — cookies of a previewed application, kept by Elpis instead of the browser: there they would share the host name of Elpis. */
import { parseCookie } from "undici";

interface Cookie {
  readonly name: string;
  readonly value: string;
  readonly path: string;
  readonly expires: number;
  readonly httpOnly: boolean;
}

/** Servers refuse headers a little larger. */
const MAX_TOTAL = 12 * 1024;
/** What browsers keep for a site. */
const MAX_COOKIES = 180;

const isUnder = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(folder.endsWith("/") ? folder : `${folder}/`);

export class CookieJar {
  private readonly cookies = new Map<string, Cookie>();

  /** A `Set-Cookie` of the server, or `document.cookie = …` of the page, which cannot touch an `HttpOnly` cookie. */
  set(line: string, path: string, fromPage = false, now = Date.now()): void {
    const asked = parseCookie(line);
    if (!asked?.name) return;
    const { name, value, maxAge, httpOnly = false } = asked;
    const folder = asked.path ?? (path.slice(0, path.lastIndexOf("/")) || "/");
    const key = `${name};${folder}`;
    if (fromPage && (httpOnly || this.cookies.get(key)?.httpOnly)) return;
    this.cookies.delete(key);
    const date = maxAge === undefined ? Number(asked.expires) : now + maxAge * 1000;
    const expires = Number.isNaN(date) ? Infinity : date;
    if (expires <= now) return;
    this.cookies.set(key, { name, value, path: folder, expires, httpOnly });
    let total = 0;
    for (const [i, [k, c]] of [...this.cookies].reverse().entries()) {
      total += c.name.length + c.value.length + 3;
      if (total > MAX_TOTAL || i >= MAX_COOKIES) this.cookies.delete(k);
    }
  }

  /** `a=1; b=2` for a path, the closest folder first; `""` when there is none. */
  get(path: string, fromPage = false, now = Date.now()): string {
    return [...this.cookies.values()]
      .filter((c) => c.expires > now && isUnder(path, c.path) && !(fromPage && c.httpOnly))
      .sort((a, b) => b.path.length - a.path.length)
      .map((c) => `${c.name}=${c.value}`)
      .join("; ");
  }
}
