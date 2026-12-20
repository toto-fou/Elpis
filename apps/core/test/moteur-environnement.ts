// SPDX-License-Identifier: MIT
/** apps/core/test/moteur-environnement.ts — to import first: the variables the engine reads when it loads are unset. */
import { realpathSync } from "node:fs";

/** The data folder of the test file. */
export const DOSSIER_MOTEUR = realpathSync(process.env["ELPIS_DATA_DIR"] as string);

export const ENV_MOTEUR = [
  "LLAMA_FORCE_IDLE_SLOT",
  "LLAMA_PIN_SLOT_BY_CHAT",
  "LLAMA_CACHE_PROMPT",
  "LLAMA_CACHE_REUSE_TOKENS",
  "LLAMA_GEN_CAP_CTX_RATIO",
  "LLAMA_TOOL_PARALLELISM",
  "LLAMA_TOOL_SERIAL_PREFIXES",
  "APP_CONTEXT_CONFIG",
] as const;

for (const nom of ENV_MOTEUR) delete process.env[nom];
process.env["APP_LOG_LEVEL"] = "WARNING";
