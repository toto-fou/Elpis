// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/web-preview/addresses.ts — addresses of a previewed application: as it writes them, from the root of its server, and as the browser must ask for them, under the path of the view. */

/** Written by the core at the start of each page (apps/core/src/web-preview/page.ts). */
export interface PreviewedServer {
  /** `/webview/<id>` */
  readonly base: string;
  readonly port: number;
  /** `Refresh` of the reply, which browsers forget here. */
  readonly refresh?: string;
  /** In a worker: address of its script and origin of Elpis, which `location` does not give. */
  readonly worker?: { readonly script: string; readonly origin: string };
}

const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])$/u;
const WEB = /^(?:http|ws)s?:$/u;

export interface Addresses {
  /** Address to ask for, whole; anything that is not of the server is left as it is. */
  readonly toView: (address: string, from?: string) => string;
  /** The same address as the application knows it. */
  readonly toServer: (address: string) => string;
  /** Style sheet whose addresses are brought under the view. */
  readonly style: (css: string, from?: string) => string;
  readonly srcset: (value: string, from?: string) => string;
}

export function addressesOf(
  { base, port }: PreviewedServer,
  elpis: { origin: string; host: string; hostname: string },
  current: () => string,
): Addresses {
  const root = `${elpis.origin}${base}/`;
  const isUnderView = (path: string): boolean => path === base || path.startsWith(`${base}/`);

  function toView(address: string, from = current()): string {
    if (!URL.canParse(address, from)) return address;
    const u = new URL(address, from);
    // Also under the name of Elpis: an application adds the port of its server to `location.hostname`.
    const isOwnPort = Number(u.port || 80) === port;
    const isServer =
      u.host === elpis.host || (isOwnPort && (LOCAL_HOST.test(u.hostname) || u.hostname === elpis.hostname));
    if (!WEB.test(u.protocol) || !isServer) return address;
    if (u.host === elpis.host && isUnderView(u.pathname)) return u.href;
    const scheme = u.protocol.startsWith("ws") ? elpis.origin.replace(/^http/u, "ws") : elpis.origin;
    return scheme + base + u.pathname + u.search + u.hash;
  }

  return {
    toView,
    toServer: (address) => address.replaceAll(root, `${elpis.origin}/`),
    style: (css, from) =>
      css.replace(/(\burl\(\s*["']?|@import\s*["'])([^"')\s]+)/giu, (all, start: string, address: string) =>
        /^(?:#|data:|blob:)/iu.test(address) ? all : start + toView(address, from),
      ),
    // An address may hold commas: it ends at a space, or at the comma before one.
    srcset: (value, from) =>
      value.replace(/(^\s*|,\s*)([^\s,]\S*?)(?=,*(?:\s|$))/gu, (_all, start: string, address: string) => {
        return start + toView(address, from);
      }),
  };
}
