// SPDX-License-Identifier: MIT
/** vitest.data-folders.mts — instance data of each test file (`ELPIS_DATA_DIR`) in its own folder of the run, never in the repository nor shared with another file. */
import { mkdtempSync } from "node:fs";
import path from "node:path";

const run = process.env["VITEST_ELPIS_TMP"];
if (run === undefined) throw new Error("VITEST_ELPIS_TMP is not set: vitest.mise-en-place.mts did not run");
const own = mkdtempSync(path.join(run, "file-"));
process.env["ELPIS_DATA_DIR"] = own;
