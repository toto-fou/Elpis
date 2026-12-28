// SPDX-License-Identifier: MIT
/** apps/frontend/test/build/web-preview-script.test.ts — script of the previewed pages: written inside each of them, it stands alone in one small file. */
import fs from "node:fs";
import path from "node:path";

import { expect, it } from "vitest";

const DIST = path.resolve(import.meta.dirname, "../../dist");
const MANIFEST = path.join(DIST, ".vite/manifest.json");

it.skipIf(!fs.existsSync(MANIFEST))("one small file, without any import", () => {
  const entries = JSON.parse(fs.readFileSync(MANIFEST, "utf8")) as Record<
    string,
    { file: string; imports?: string[]; dynamicImports?: string[]; css?: string[] }
  >;
  const entry = entries["src/entries/webview-page.ts"]!;
  expect([entry.imports, entry.dynamicImports, entry.css]).toEqual([undefined, undefined, undefined]);
  const code = fs.readFileSync(path.join(DIST, entry.file), "utf8");
  expect(code).not.toMatch(/\b(?:import|export)\b\s*[{*"'(]/u);
  expect(code).toContain("ELPIS_VIEW");
  expect(code.length).toBeLessThan(16_000);
});
