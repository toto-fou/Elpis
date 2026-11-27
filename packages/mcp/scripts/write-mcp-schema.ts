// SPDX-License-Identifier: MIT
/** packages/mcp/scripts/write-mcp-schema.ts — writes docs/schemas/mcp.schema.json from the manifest schemas. */
import { writeFileSync } from "node:fs";

import { manifestJsonSchema } from "../src/manifest-schema";

writeFileSync(
  new URL("../../../docs/schemas/mcp.schema.json", import.meta.url),
  `${JSON.stringify(manifestJsonSchema(), null, 2)}\n`,
);
