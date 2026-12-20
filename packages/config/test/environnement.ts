// SPDX-License-Identifier: MIT
/** packages/config/test/environnement.ts — to import first: no variable of an instance, the config.json of the singleton in the data folder of the test file. */
import { realpathSync } from "node:fs";
import path from "node:path";

export const DOSSIER_TEST = realpathSync(process.env["ELPIS_DATA_DIR"] as string);

for (const nom of Object.keys(process.env)) {
  if (/^(APP_|LLAMA_|MCP_|LOCAL_MCP_|ELPIS_)/.test(nom)) delete process.env[nom];
}
process.env["APP_CONFIG_PATH"] = path.join(DOSSIER_TEST, "config.json");
process.env["ELPIS_DATA_DIR"] = DOSSIER_TEST;
