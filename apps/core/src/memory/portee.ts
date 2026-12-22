// SPDX-License-Identifier: MIT
/** apps/core/src/memory/portee.ts — portées et chemins du magasin par compte (USER.md par compte, MEMORY.md par portée), port de llm_core/memory/_scope.py. */
import { createHash } from "node:crypto";
import path from "node:path";

import { trimKeyText } from "@elpis/common";

import { exigerUtf8, MarkdownStore } from "./magasin";

export const DEFAULT_MEMORY_LIMIT = 2200;
export const DEFAULT_USER_LIMIT = 1375;
/** Sous-dossier du magasin sous `{sandbox}/{compte}/`, créé par l'hôte (l'ancien `.memory` appartenait au conteneur). */
export const MEMORY_SUBDIR = "memory";
export const LEGACY_MEMORY_SUBDIR = ".memory";
const PORTEES_RACINE: ReadonlySet<string> = new Set(["", "user", "chat", "default"]);

/** Nom de dossier sûr, même règle que le bac à sable : hors `[A-Za-z0-9_-]` retiré, « guest » si vide. */
export function safeUsername(username: string | null | undefined): string {
  if (!username) return "guest";
  return username.replace(/[^A-Za-z0-9_-]/gu, "") || "guest";
}

export function scopeHash(scopeKey: string): string {
  exigerUtf8(scopeKey);
  return createHash("sha1").update(scopeKey, "utf8").digest("hex").slice(0, 12);
}

/** `[MEMORY.md, USER.md]` de ce compte et de cette portée (racine pour le chat, `scopes/<sha1[:12]>/` sinon). */
export function resolvePaths(
  username: string | null | undefined,
  scopeKey: string | null | undefined,
  sandboxDir: string,
): [string, string] {
  const base = path.posix.join(sandboxDir, safeUsername(username), MEMORY_SUBDIR);
  // `trimKeyText`: the stored scope folder name (`scopes/<sha1[:12]>`) depends on it.
  const portee = trimKeyText(scopeKey || "");
  return [path.posix.join(scopeFolder(base, portee), "MEMORY.md"), path.posix.join(base, "USER.md")];
}

/** Scope of a project's memory. */
export function projectScope(projectId: number): string {
  return `project:${projectId}`;
}

/** Folder of a scope under the memory folder of an account: its MEMORY.md, write log and audit. */
export function scopeFolder(memoryDir: string, scopeKey: string): string {
  return PORTEES_RACINE.has(scopeKey) ? memoryDir : path.posix.join(memoryDir, "scopes", scopeHash(scopeKey));
}

export interface Limites {
  memoryLimit?: number;
  userLimit?: number;
}

/** Room of a project's notes: only a budget of them is shown at once (`fournisseur.ts`), nothing has to be shortened. */
export const PROJECT_MEMORY_LIMIT = 60_000;

/** The memory folder is that of a project, not of the account. */
export function isProjectFolder(folder: string): boolean {
  return path.posix.basename(path.posix.dirname(folder)) === "scopes";
}

/** USER.md or MEMORY.md of a memory folder (the account's, or a project's). */
export function storeIn(folder: string, kind: string, limits: Limites = {}): MarkdownStore {
  const [label, limit]: [string, number] =
    kind === "user"
      ? ["USER.md", limits.userLimit ?? DEFAULT_USER_LIMIT]
      : [
          "MEMORY.md",
          isProjectFolder(folder) ? PROJECT_MEMORY_LIMIT : (limits.memoryLimit ?? DEFAULT_MEMORY_LIMIT),
        ];
  return new MarkdownStore(path.posix.join(folder, label), limit, { label });
}

/** Store of an account: `user` (common) or `memory` (of the scope). */
export function storeFor(
  kind: string,
  username: string | null | undefined,
  scopeKey: string | null | undefined,
  sandboxDir: string,
  limites: Limites = {},
): MarkdownStore {
  const [memoire, utilisateur] = resolvePaths(username, scopeKey, sandboxDir);
  return storeIn(path.posix.dirname(kind === "user" ? utilisateur : memoire), kind, limites);
}
