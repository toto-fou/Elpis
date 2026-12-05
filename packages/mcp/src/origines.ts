// SPDX-License-Identifier: MIT
/** packages/mcp/src/origines.ts — contrôle de l'en-tête `Origin` des requêtes MCP (anti DNS rebinding), règle commune au relais et au service d'outils. */
import { trimEndChars } from "@elpis/common";
import { configFile, namedOrigins } from "@elpis/config";

const ORIGINE_LONGUEUR_MAX = 2048;
const PORT_DIGITS = /^\d+$/;

function normaliser(origin: string): string {
  return trimEndChars(origin.trim(), "/").toLowerCase();
}

/** Origines autorisées : `mcp.allowed_origins` et `app.cors_origins` (relus à chaud) + `LOCAL_MCP_ALLOWED_ORIGINS`. */
export function allowedOrigins(): Set<string> {
  const file = configFile();
  const fromEnv = (process.env["LOCAL_MCP_ALLOWED_ORIGINS"] ?? "").split(",");
  const out = new Set<string>();
  for (const o of [...file.mcp.allowed_origins, ...namedOrigins(file.app.cors_origins), ...fromEnv])
    out.add(normaliser(o));
  out.delete("");
  out.delete("null");
  return out;
}

function correspond(origin: string, motifs: Set<string>): boolean {
  if (motifs.has(origin)) return true;
  for (const p of motifs) {
    if (!p.endsWith(":*")) continue;
    const base = p.slice(0, -2);
    if (origin.startsWith(base + ":") && PORT_DIGITS.test(origin.slice(base.length + 1))) return true;
  }
  return false;
}

/** `true` si la requête peut passer au vu de son `Origin` : absent = client natif accepté ; `null` jamais autorisé. */
export function originAllowed(origin: string | null | undefined): boolean {
  if (origin === null || origin === undefined || origin.trim() === "") return true;
  if (origin.length > ORIGINE_LONGUEUR_MAX) return false;
  const o = normaliser(origin);
  if (o === "null" || !o.includes("://")) return false;
  return correspond(o, allowedOrigins());
}
