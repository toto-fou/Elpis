// SPDX-License-Identifier: MIT
/** packages/auth/src/dict.ts — a configuration value read by its dotted path, for `oauth.ts` (frozen zone). */

/** `live_config_value("a.b.c", défaut)` sur un dict donné : défaut si un maillon manque ou si la valeur vaut None. */
export function valeur(config: unknown, chemin: string, defaut: unknown): unknown {
  let v: unknown = config;
  for (const cle of chemin.split(".")) {
    if (v === null || typeof v !== "object" || Array.isArray(v) || !Object.hasOwn(v, cle)) return defaut;
    v = (v as Record<string, unknown>)[cle];
  }
  return v === null || v === undefined ? defaut : v;
}
