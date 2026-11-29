// SPDX-License-Identifier: MIT
/** apps/frontend/test/css/sheet.ts — reads a stylesheet with its `@import "x.css";` lines expanded in place, as the browser applies them. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const IMPORT = /^@import "([^"]+\.css)";\n/gm;

/** The file's text, each local `@import` replaced by the text of the imported file (recursively). */
export function readSheet(path: string): string {
  return readFileSync(path, "utf8").replace(IMPORT, (_all, part: string) =>
    readSheet(join(dirname(path), part)),
  );
}
