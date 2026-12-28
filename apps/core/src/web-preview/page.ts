// SPDX-License-Identifier: MIT
/** apps/core/src/web-preview/page.ts — what Elpis writes in a view: the script that makes a page of the server work without an origin of its own, the addresses of its style sheets, and short pages of Elpis. */
import { Transform } from "node:stream";
import { TextDecoder } from "node:util";

import { pageLanguage, serverTexts } from "../language";
import { escapeHtml } from "../web/html";
import { pageSources } from "./headers";
import type { ViewAddress } from "./headers";

/** Start of every page of a view: the page itself follows as text, which the script reads, adapts and shows (apps/frontend/src/features/web-preview/document.ts), with the `Refresh` of its server. */
export function pageStart(script: string, { base, port }: ViewAddress, refresh = ""): string {
  const view = JSON.stringify({ base, port, refresh }).replaceAll("<", "\\u003c");
  const code = script.replace(/<(?=\/script|!--)/giu, "\\x3c");
  return `<!doctype html><script>((ELPIS_VIEW)=>{"use strict";${code}\n})(${view})</script><plaintext hidden>`;
}

const CHARSET = /charset\s*=\s*["']?([\w:.-]+)/iu;
/** Where browsers look for the charset of a page. */
const FIRST_BYTES = 1024;

/** A page read as its server or its first lines say, written in UTF-8. */
export function toUtf8(contentType: string): Transform {
  let first: Buffer | null = Buffer.alloc(0);
  let decoder: TextDecoder | null = null;
  function read(chunk: Buffer, isEnd: boolean): Buffer | string {
    let text = chunk;
    if (first !== null) {
      text = first = Buffer.concat([first, chunk]);
      if (first.length < FIRST_BYTES && !isEnd) return "";
      const label = (CHARSET.exec(contentType) ??
        CHARSET.exec(first.toString("latin1", 0, FIRST_BYTES)))?.[1];
      decoder = label === undefined || /^utf-?8$/iu.test(label) ? null : decoderOf(label);
      first = null;
    }
    return decoder?.decode(text, { stream: !isEnd }) ?? text;
  }
  return new Transform({
    transform: (chunk: Buffer, _encoding, done) => done(null, read(chunk, false)),
    flush: (done) => done(null, read(Buffer.alloc(0), true)),
  });
}

function decoderOf(label: string): TextDecoder | null {
  try {
    return new TextDecoder(label);
  } catch (e) {
    // Unknown to browsers as well, which then read the page as it is.
    if (e instanceof RangeError) return null;
    throw e;
  }
}

/** Of a text without any cut: it does not fill the memory. */
const MAX_KEPT = 1024 * 1024;

/** Text whose addresses from the root of the server, found after `starts`, are brought under `root`; read in parts, each ending with `cut`. The text is not trusted: `starts` never reads the same spaces twice. */
function rooted(starts: RegExp, cut: string, root: string): Transform {
  let kept = "";
  const adapt = (text: string): Buffer =>
    Buffer.from(
      text.replace(starts, (start) => start.slice(0, -1) + root),
      "latin1",
    );
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      const text = chunk.toString("latin1");
      const last = text.lastIndexOf(cut) + 1;
      kept += text;
      const end = last > 0 ? kept.length - text.length + last : kept.length > MAX_KEPT ? kept.length : 0;
      done(null, adapt(kept.slice(0, end)));
      kept = kept.slice(end);
    },
    flush: (done) => done(null, adapt(kept)),
  });
}

export const styleAddresses = ({ base }: ViewAddress): Transform =>
  rooted(/(?:\burl\(\s*["']?|@import\s*["'])\/(?!\/)/giu, "}", `${base}/`);

/** Under the view, for the modules of a worker: no import map holds there (apps/frontend/src/features/web-preview/network.ts). */
export const WORKER_MODULES = "/@elpis-worker/";

export const moduleAddresses = ({ base }: ViewAddress): Transform =>
  rooted(/(?:\bfrom|\bimport(?:\s*\()?)\s*["']\/(?!\/)/gu, ";", base + WORKER_MODULES);

/** Policy of the page around a view: its frame goes nowhere else than the view, whatever the page inside asks. */
export function wrapperPolicy(v: ViewAddress): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'unsafe-inline'",
    "connect-src 'self'",
    `frame-src ${pageSources(v)}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
  ].join("; ");
}

/** Policy of a page of Elpis in place of the server's: no script; `allow-scripts` lets it load again by itself. */
export const NOTICE_POLICY = "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'";

/** Short page of Elpis; `isRetried`: it asks again until the server answers. */
export function noticePage(language: string, title: string, text: string, isRetried = false): string {
  return (
    `<!doctype html><html lang="${escapeHtml(language)}"><meta charset='utf-8'>` +
    (isRetried ? "<meta http-equiv='refresh' content='2'>" : "") +
    `<title>${escapeHtml(title)}</title><style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;` +
    "display:grid;place-content:center;font:14px/1.6 system-ui,sans-serif;text-align:center}" +
    "div{max-width:420px;padding:24px}p{margin:6px 0 0;opacity:.7}</style>" +
    `<div><b>${escapeHtml(title)}</b><p>${escapeHtml(text)}</p></div>`
  );
}

/** Said of a view that is over or somebody else's; in the language of the cookie, as a refusal comes before that of the request is set. */
export function expired(cookie: string | undefined): [string, string, string] {
  const language = pageLanguage(cookie);
  const t = serverTexts(language);
  return [language, t("pages:preview.expired.title"), t("pages:preview.expired.text")];
}
