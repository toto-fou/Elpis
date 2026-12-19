// SPDX-License-Identifier: MIT
/** packages/mcp/test/environnement.ts — à importer en premier : config.json, base, jeton et dossiers du singleton dans un temporaire supprimé en fin de fichier (et de run : il vit sous VITEST_ELPIS_TMP). */
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll } from "vitest";

export const DOSSIER_TEST = realpathSync(
  mkdtempSync(path.join(process.env["VITEST_ELPIS_TMP"] || tmpdir(), "elpis-mcp-test-")),
);
afterAll(() => rmSync(DOSSIER_TEST, { recursive: true, force: true }));

for (const nom of Object.keys(process.env)) {
  if (/^(APP_|LLAMA_|MCP_|LOCAL_MCP_|ELPIS_)/.test(nom)) delete process.env[nom];
}
writeFileSync(path.join(DOSSIER_TEST, "config.json"), "{}");
process.env["APP_CONFIG_PATH"] = path.join(DOSSIER_TEST, "config.json");
process.env["ELPIS_DATA_DIR"] = DOSSIER_TEST;
process.env["APP_MCP_MANIFEST"] = path.join(DOSSIER_TEST, "absent", "mcp.json");
