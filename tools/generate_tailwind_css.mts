#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * tools/generate_tailwind_css.mts — compiles the Tailwind stylesheet ahead of time, on this machine.
 *
 * The interface used to load Tailwind's “Play CDN” script: a compiler that runs in the browser (398 KB, about
 * 1.8 s of CPU on the first render, then an observer that stays active while an answer streams). This script does
 * that work once, offline, and keeps the result. It adds no dependency: the compiler already vendored in
 * ``apps/frontend/vendor/tailwind.js`` runs in the Chromium headless shell of services/browser
 * (``ELPIS_CHROMIUM``: another binary).
 *
 * The compiler only generates the classes it sees in the page: they are read from every source served to the
 * browser (HTML, application code) and shown to it in a page made for that. A class built at run time
 * (``'text-' + color``) is not seen: never compose the name of a utility class.
 *
 * Usage: node tools/generate_tailwind_css.mts, after adding utility classes. It writes
 * ``apps/frontend/css/style.tailwind.css``; ``tests/frontend/tailwind-verify.mjs`` proves that the sheet covers
 * what the compiler gave.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

// playwright is resolved from services/browser/node_modules: minimal types here, no dependency.
// Browser side of the page: the evaluated functions use `document` alone.
declare const document: { querySelectorAll(sel: string): Iterable<{ textContent: string | null }> };
interface TailwindPage {
  goto(url: string, o: { waitUntil: "load"; timeout: number }): Promise<unknown>;
  waitForFunction(f: () => boolean, arg: null, o: { timeout: number }): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
  evaluate(f: () => string): Promise<string>;
}
interface TailwindBrowser {
  newPage(): Promise<TailwindPage>;
  close(): Promise<void>;
}
interface TailwindPlaywright {
  chromium: {
    launch(o: { headless: boolean; executablePath: string | undefined }): Promise<TailwindBrowser>;
  };
}

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const modules = process.env["ELPIS_NODE_MODULES"];
const require = createRequire(
  modules ? modules.replace(/\/?$/, "/") : new URL("../services/browser/node_modules/", import.meta.url),
);
const { chromium } = require("playwright") as TailwindPlaywright;

const OUT = path.join(ROOT, "apps/frontend/css/style.tailwind.css");

// ── 1. Classes read from the sources ───────────────────────────────────────

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name.startsWith(".") || e.name === "vendor" || e.name === "node_modules" || e.name === "dist")
        continue;
      walk(p, out);
    } else if (!e.name.startsWith(".") && /\.(html|js|vue|ts|mts)$/.test(e.name)) {
      out.push(p);
    }
  }
  return out;
}

const CLASS_ATTRS = [/class="([^"]*)"/g, /class='([^']*)'/g, /className\s*=\s*["']([^"']*)["']/g];
// Literals, one pattern per delimiter: a single pattern that accepts the three pairs them up across
// each other (``:class="cond ? 'a b' : 'c'"``) and misses the real lists of classes.
const LITERALS = [/'([^'\n]{1,200})'/g, /`([^`\n]{1,200})`/g, /"([^"\n]{1,200})"/g];

// What looks like a utility. Inside brackets nearly everything is legitimate (arbitrary values such as
// ``w-[min(92vw,540px)]`` or ``animate-[slideUp_0.2s]``); outside, only the name of a utility is: a Vue expression
// (``tab==='chat``) stays out, its quotes, commas and parentheses being outside brackets.
function looksUtility(t: string): boolean {
  if (/[{}<>?$=]/.test(t)) return false;
  if (!/[a-z]/.test(t)) return false;
  const outside = t.replace(/\[[^\]]*\]/g, "");
  if (/[(),'"`]/.test(outside)) return false;
  return /^[a-zA-Z0-9!:./#%@_-]*$/.test(outside);
}

function extractTokens(): string[] {
  const files = walk(path.join(ROOT, "apps", "frontend"));
  const toks = new Set<string>();
  const add = (raw: string): void => {
    // A Vue ``:class`` attribute gives tokens stuck to their quotes (``'bg-blue-500/20``): they are trimmed.
    const t = String(raw).replace(/^[`'"]+|[`'"]+$/g, "");
    if (!t) return;
    if (t.length > 60) return;
    if (!looksUtility(t)) return;
    toks.add(t);
  };
  for (const f of files) {
    const s = fs.readFileSync(f, "utf8");
    for (const re of CLASS_ATTRS) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(s))) (m[1] ?? "").split(/\s+/).forEach(add);
    }
    for (const re of LITERALS) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(s))) (m[1] ?? "").split(/\s+/).forEach(add);
    }
  }
  return [...toks].sort();
}

// ── 2. Compiled by the vendored script, in a local browser ─────────────────

async function compile(tokens: string[]): Promise<string> {
  // The compiler sets itself up while the document loads (added later, it never starts): a temporary page
  // holds it in its <head>, with one element per candidate class, so that an invalid one spoils no other.
  const tmp = path.join(ROOT, "apps", "frontend", ".tw-harvest.html");
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<script src="vendor/tailwind.js"></script>
</head><body>
${tokens.map((t) => `<i class="${t.replace(/"/g, "&quot;")}"></i>`).join("")}
</body></html>`;
  fs.writeFileSync(tmp, html, "utf8");

  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env["ELPIS_CHROMIUM"] || undefined,
  });
  try {
    const page = await browser.newPage();
    await page.goto("file://" + tmp, { waitUntil: "load", timeout: 120000 });
    await page.waitForFunction(
      () => [...document.querySelectorAll("style")].some((s) => /--tw-/.test(s.textContent || "")),
      null,
      { timeout: 120000 },
    );
    await page.waitForTimeout(2000); // lets the next passes settle
    return await page.evaluate(() =>
      [...document.querySelectorAll("style")]
        .map((s) => s.textContent || "")
        .filter((t) => /--tw-/.test(t))
        .join("\n"),
    );
  } finally {
    await browser.close();
    fs.rmSync(tmp, { force: true });
  }
}

// ── 3. Written ─────────────────────────────────────────────────────────────

const tokens = extractTokens();
console.log(`candidate classes extracted: ${tokens.length}`);
const css = await compile(tokens);
if (!css || css.length < 20000) {
  console.error(`suspicious CSS output (${css.length} bytes): not overwritten.`);
  process.exit(1);
}
// REUSE-IgnoreStart
const header =
  "/* SPDX-License-Identifier: MIT */\n/* GENERATED by tools/generate_tailwind_css.mts: DO NOT EDIT " +
  "BY HAND.\n * Generate again after adding utility classes:\n *     node " +
  "tools/generate_tailwind_css.mts\n * Coverage proved by tests/frontend/tailwind-verify.mjs. */\n";
fs.writeFileSync(OUT, header + css, "utf8");
console.log(`written ${path.relative(ROOT, OUT)}: ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB`);
