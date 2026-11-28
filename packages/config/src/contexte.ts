// SPDX-License-Identifier: MIT
/** packages/config/src/contexte.ts — where context_config.json is, and the fallback chars-per-token ratio, shared by the core and the tool host (the file's schema: context-config-schema.ts). */
import { resolveRel } from "./brut";
import { envText } from "./env";
import { bootConfigFile, config } from "./instance";

/** Ratio chars/token du repli, défini ici seulement : le compteur (`apps/core/src/context/tokens.ts`) et le débord du shell de l'hôte le partagent. */
export const CHARS_PER_TOKEN = 3.3;

/** env `APP_CONTEXT_CONFIG` > `app.context_config_path` de config.json > défaut, sous la racine du dépôt. */
export function cheminContextConfig(env: NodeJS.ProcessEnv = process.env): string {
  return resolveRel(
    envText(env, "APP_CONTEXT_CONFIG") ?? bootConfigFile().app.context_config_path,
    config.PROJECT_ROOT,
  );
}
