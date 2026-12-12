// SPDX-License-Identifier: MIT
/** vitest.data-folders.mts — instance data of each test file (base, file history, relay authority, tool category cache, sandboxes, skills) in its own folder of the run, never in the repository nor shared with another file. */
import { mkdtempSync } from "node:fs";
import path from "node:path";

const run = process.env["VITEST_ELPIS_TMP"];
if (run === undefined) throw new Error("VITEST_ELPIS_TMP is not set: vitest.mise-en-place.mts did not run");
const own = mkdtempSync(path.join(run, "file-"));
process.env["APP_DB_PATH"] = path.join(own, "user_db", "app.db");
process.env["APP_FILE_HISTORY_DIR"] = path.join(own, "user_db", "file_history");
process.env["ELPIS_BROWSER_CA_DIR"] = path.join(own, "user_db", "browser-relay-ca");
process.env["TOOL_CATEGORIES_CACHE_PATH"] = path.join(own, "user_db", ".tool_categories_cache.json");
process.env["APP_SANDBOX_DIR"] = path.join(own, "user_sandboxes");
process.env["APP_USER_SKILLS_DIR"] = path.join(own, "user_skills");
