// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/git-scope.ts — what a Git account applies to, as shown and offered, and whether a Git server is on the local network. */
import { INTERNAL_SUFFIXES } from "@elpis/common/repo-url";

/** What an account applies to, as shown and typed: `host` or `host/path`. */
export function accountTarget(c: { readonly host: string; readonly path: string | null }): string {
  return c.path ? `${c.host}/${c.path}` : c.host;
}

/** Possible scopes for a repository, from the widest to the most precise: `""`, `acme`, `acme/api`. */
export function scopeLevels(path: string | null): string[] {
  if (!path) return [""];
  const segments = path.split("/");
  return ["", ...segments.map((_, i) => segments.slice(0, i + 1).join("/"))];
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u;

/** Host on the local network, as the server judges it (`hostIsPrivate`): `localhost`, an internal suffix, or an IP address that is not public; port and IPv6 brackets removed. */
export function isPrivateHost(host: string): boolean {
  const raw = host.trim().toLowerCase();
  const h = raw.startsWith("[")
    ? raw.slice(1, raw.includes("]") ? raw.indexOf("]") : undefined)
    : (raw.split(":")[0] ?? "");
  if (!h) return false;
  if (h === "localhost" || INTERNAL_SUFFIXES.some((s) => h.endsWith(s))) return true;
  const v4 = IPV4.exec(h);
  if (v4) {
    const [a = 0, b = 0, c = 0] = v4.slice(1).map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  return h.includes(":") && (h === "::1" || h === "::" || /^f[cd]/u.test(h) || /^fe[89ab]/u.test(h));
}
