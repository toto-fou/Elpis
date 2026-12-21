// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/instance.ts — the page's single Markdown engine and sanitiser, wired to `marked` and DOMPurify. */
import DOMPurify from "dompurify";
import * as marked from "marked";

import { installCodeDelegation } from "./code-blocks.ts";
import { configureParser, createMarkdownEngine } from "./markdown.ts";
import type { Parser, MarkdownEngine } from "./markdown.ts";
import { createPurifier } from "./sanitizing.ts";
import type { Purifier } from "./sanitizing.ts";
import { sanitizeSvg } from "./svg.ts";
import type { PurifySvg } from "./svg.ts";

let engine: MarkdownEngine | null = null;
let purifierCache: Purifier | null = null;

/** HTML sanitiser of the page (position hook installed once). */
export function purifier(): Purifier {
  purifierCache ??= createPurifier(DOMPurify);
  return purifierCache;
}

/** The page's engine; the first request configures `marked` (render and sanitising of all output). */
export function markdownEngine(): MarkdownEngine {
  if (engine) return engine;
  const parser = marked as unknown as Parser;
  const m = createMarkdownEngine({ parser, purifier: purifier() });
  configureParser(parser, purifier());
  installCodeDelegation();
  engine = m;
  return m;
}

/** Sanitised SVG, or null (the code is then shown, never uncleaned SVG). */
export function purifySvg(src: unknown): string | null {
  return sanitizeSvg(src, DOMPurify as unknown as PurifySvg);
}
