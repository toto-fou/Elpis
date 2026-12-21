// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/git-scope.ts — what a Git account applies to, as shown and offered. */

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
