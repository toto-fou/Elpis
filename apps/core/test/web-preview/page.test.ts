// SPDX-License-Identifier: MIT
/** apps/core/test/web-preview/page.test.ts — what Elpis writes in a view: start of the pages, charset, addresses of the style sheets, short pages. */
import { Readable } from "node:stream";
import type { Transform } from "node:stream";
import { text } from "node:stream/consumers";

import { expect, it } from "vitest";

import { moduleAddresses, noticePage, pageStart, styleAddresses, toUtf8 } from "../../src/web-preview/page";

const view = { host: "elpis.lan", base: "/webview/ID", port: 5173 };
const through = (chunks: (string | Buffer)[], by: Transform) =>
  text(Readable.from(chunks.map((c) => Buffer.from(c as string))).pipe(by));
/** The same text in parts of a few sizes, wherever they cut it. */
const cut = (whole: string) =>
  [1, 7, 1000].map((size) => {
    const bytes = Buffer.from(whole);
    return Array.from({ length: Math.ceil(bytes.length / size) }, (_, i) =>
      bytes.subarray(i * size, (i + 1) * size),
    );
  });

it("the page comes as text after a script that nothing in it can close", () => {
  const start = pageStart('a("</script><!--")', view, "0; url=/</script>");
  expect(start).toBe(
    '<!doctype html><script>((ELPIS_VIEW)=>{"use strict";a("\\x3c/script>\\x3c!--")\n})' +
      '({"base":"/webview/ID","port":5173,"refresh":"0; url=/\\u003c/script>"})</script><plaintext hidden>',
  );
});

it("charset of the reply, else of the first lines, else UTF-8", async () => {
  const latin = Buffer.from("<meta charset='iso-8859-1'>\xe9", "latin1");
  expect(await through([latin], toUtf8("text/html"))).toContain("é");
  expect(await through(["<!doctype html>", latin, latin], toUtf8("text/html"))).toMatch(/é.*é$/u);
  expect(await through([Buffer.from([0xe9])], toUtf8("text/html; charset=windows-1252"))).toBe("é");
  expect(await through([Buffer.from("é").subarray(0, 1), Buffer.from("é").subarray(1)], toUtf8(""))).toBe(
    "é",
  );
  expect(await through(["<meta charset=unheard-of>é"], toUtf8("text/html"))).toContain("é");
});

it("addresses from the root in a style sheet, even cut between two chunks", async () => {
  const css =
    '@import "/a.css";.é{background:url(/b.png)}.c{src:url( "/c.woff")}.d{x:url(//cdn/x) url(d.png)}';
  const expected =
    '@import "/webview/ID/a.css";.é{background:url(/webview/ID/b.png)}' +
    '.c{src:url( "/webview/ID/c.woff")}.d{x:url(//cdn/x) url(d.png)}';
  for (const chunks of cut(css)) expect(await through(chunks, styleAddresses(view))).toBe(expected);
});

it("modules of a worker: what they import from the root of the server, and no other text", async () => {
  const code = (root: string) =>
    `import é,{b} from "${root}a.js";import"${root}b.js"\nexport * from '${root}c.js';` +
    `const d=import("${root}d.js"),e=import("./e.js"),f="/f";import g from "//cdn.test/g.js"\n` +
    `import h from\n  "${root}h.js"\nimport (\n"${root}i.js")`;
  for (const chunks of cut(code("/")))
    expect(await through(chunks, moduleAddresses(view))).toBe(code("/webview/ID/@elpis-worker/"));
});

it.each([
  ["import", moduleAddresses],
  ["from", moduleAddresses],
  ["import(", moduleAddresses],
  ["url(", styleAddresses],
  ["@import", styleAddresses],
])(
  "a million spaces after `%s` cost no more than their size: the whole of Elpis would wait",
  async (start, by) => {
    const hostile = start + " ".repeat(1_000_000);
    const before = performance.now();
    expect(await through([hostile], by(view))).toBe(hostile);
    expect(performance.now() - before).toBeLessThan(1000);
  },
);

it("a style sheet that never ends a rule goes through without being kept", async () => {
  const by = styleAddresses(view);
  let out = 0;
  by.on("data", (c: Buffer) => (out += c.length));
  for (let i = 0; i < 40; i++) by.write(Buffer.alloc(65_536, "x"));
  await new Promise((done) => setImmediate(done));
  expect(out).toBeGreaterThan(1024 * 1024);
  by.destroy();
});

it("a style sheet sent byte by byte costs no more than its size", async () => {
  const start = performance.now();
  const bytes = Array.from({ length: 300_000 }, () => Buffer.from("x"));
  expect(await through(bytes, styleAddresses(view))).toHaveLength(300_000);
  expect(performance.now() - start).toBeLessThan(5000);
});

it("short pages: texts escaped, asked again only when the server may come", () => {
  expect(noticePage("fr", "<b>", "&")).toMatch(/<html lang="fr">.*<b>&lt;b&gt;<\/b><p>&amp;<\/p>/u);
  expect(noticePage("en", "a", "b")).not.toContain("http-equiv='refresh'");
  expect(noticePage("en", "a", "b", true)).toContain("http-equiv='refresh'");
});
