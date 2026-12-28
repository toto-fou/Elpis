// SPDX-License-Identifier: MIT
/** packages/i18n/scripts/check.ts — `npm run i18n:check`: each language's catalogues against English, and the keys the code uses (interface, apps, packages). */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { baseKey, checkCatalogues, LANGUAGES, NAMESPACES } from "../src/index";
import type { Catalogues } from "../src/index";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const LOCALES = join(import.meta.dirname, "..", "locales");
const SOURCES = ["apps/frontend/src", "apps/core/src", "apps/toolhost/src", "packages"];
/** Page templates the server fills with catalogue texts (`<!-- @text "ns:key" -->`). */
const PAGES = ["index", "admin", "webview"].map((name) => `apps/frontend/${name}.html`);
const FILE = /\.(?:ts|mts|vue)$/u;
const PATH = `(?:${NAMESPACES.join("|")}):[A-Za-z0-9_.-]+`;
/** A key between quotes in the code (not between backquotes: comments and template strings do not count). */
const QUOTED = new RegExp(`(["'])(${PATH})\\1`, "gu");
/** A key passed to `t()`, or put in a page by the server (`<!-- @text "ns:key" -->`). */
const CALLED = new RegExp(`(?:\\bt\\(\\s*|@text\\s+)(["'])(${PATH})\\1`, "gu");

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (["node_modules", "dist", "test", "locales"].includes(e.name)) return [];
    const path = join(dir, e.name);
    return e.isDirectory() ? files(path) : FILE.test(e.name) ? [path] : [];
  });
}

const catalogues: Record<string, Record<string, unknown>> = {};
for (const l of LANGUAGES) {
  if (l.status === "pseudo") continue;
  const namespaces: Record<string, unknown> = {};
  for (const ns of NAMESPACES) {
    const path = join(LOCALES, l.code, `${ns}.json`);
    if (existsSync(path)) namespaces[ns] = JSON.parse(readFileSync(path, "utf8")) as unknown;
  }
  catalogues[l.code] = namespaces;
}
const quoted = new Set<string>();
const called = new Set<string>();
for (const f of [...SOURCES.flatMap((s) => files(join(ROOT, s))), ...PAGES.map((p) => join(ROOT, p))]) {
  const text = readFileSync(f, "utf8");
  for (const m of text.matchAll(QUOTED)) quoted.add(baseKey(m[2] ?? ""));
  for (const m of text.matchAll(CALLED)) called.add(baseKey(m[2] ?? ""));
}

const { errors, missing } = checkCatalogues(catalogues as Catalogues, LANGUAGES, NAMESPACES, {
  quoted,
  called,
});
for (const l of LANGUAGES.filter((x) => x.status === "preview")) {
  const n = missing.filter((m) => m.startsWith(`${l.code} `)).length;
  if (n) process.stdout.write(`${l.code} (in progress): ${n} text(s) to translate\n`);
}
for (const e of errors) process.stderr.write(`✗ ${e}\n`);
if (errors.length) process.exit(1);
process.stdout.write(`✓ catalogues: ${called.size} key(s) called, ${LANGUAGES.length} language(s)\n`);
