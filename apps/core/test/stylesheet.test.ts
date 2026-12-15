// SPDX-License-Identifier: MIT
/** apps/core/test/stylesheet.test.ts — `css/style.css` is served as one file, byte for byte as before the split, at its parts' fingerprint and cached as immutable. */
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";

import { Pages } from "../src/web/pages";
import { servirStatique } from "../src/web/statiques";
import { ExpandedStylesheet, expandedStylesheet, parseImports } from "../src/web/stylesheet";
import { appTest } from "./aides";

import type { compresser as compresserReel } from "../src/web/compression";
import { serverTexts } from "../src/web/page-language";
const failure = vi.hoisted(() => ({ next: false }));
vi.mock("../src/web/compression", async (importOriginal) => {
  const original = await importOriginal<{ compresser: typeof compresserReel }>();
  return {
    ...original,
    compresser: (...args: Parameters<typeof compresserReel>) => {
      if (!failure.next) return original.compresser(...args);
      failure.next = false;
      return Promise.reject(new Error("compression failed"));
    },
  };
});

const REAL = new URL("../../frontend", import.meta.url).pathname;
/** SHA-256 of the parts of `apps/frontend/css/style.css` concatenated in import order (byte-identical to the unsplit sheet when lot 2.8 split it). */
const SHA_BEFORE_SPLIT = createHash("sha256")
  .update(
    Buffer.concat(
      parseImports(readFileSync(join(REAL, "css/style.css"), "utf8")).map((part) =>
        readFileSync(join(REAL, part)),
      ),
    ),
  )
  .digest("hex");
const IMMUTABLE = "public, max-age=31536000, immutable";

async function appFor(frontend: string): Promise<FastifyInstance> {
  return appTest({
    familles: [
      {
        nom: "statiques",
        routes: [
          {
            methode: ["GET", "HEAD"],
            chemin: "/static/*",
            processus: ["main"],
            acces: "public",
            traiter: servirStatique(frontend),
          },
        ],
      },
    ],
  });
}

describe("real main stylesheet", () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await appFor(REAL);
  });
  afterAll(async () => {
    await app.close();
  });

  it("the served body is the former style.css, byte for byte, immutable at its fingerprint", async () => {
    const v = expandedStylesheet(REAL).current().version;
    const r = await app.inject({ method: "GET", url: `/static/css/style.css?v=${v}` });
    expect([r.statusCode, r.headers["content-type"], r.headers["cache-control"]]).toEqual([
      200,
      "text/css; charset=utf-8",
      IMMUTABLE,
    ]);
    expect(createHash("sha256").update(r.rawPayload).digest("hex")).toBe(SHA_BEFORE_SPLIT);
  });

  it("brotli: same content; ETag: 304; other version: revalidated", async () => {
    const v = expandedStylesheet(REAL).current().version;
    const br = await app.inject({
      method: "GET",
      url: `/static/css/style.css?v=${v}`,
      headers: { "accept-encoding": "br" },
    });
    expect(br.headers["content-encoding"]).toBe("br");
    expect(createHash("sha256").update(brotliDecompressSync(br.rawPayload)).digest("hex")).toBe(
      SHA_BEFORE_SPLIT,
    );
    const r304 = await app.inject({
      method: "GET",
      url: `/static/css/style.css?v=${v}`,
      headers: { "accept-encoding": "br", "if-none-match": String(br.headers["etag"]) },
    });
    expect(r304.statusCode).toBe(304);
    for (const header of [`"x", ${String(br.headers["etag"])}`, "*"]) {
      const listed = await app.inject({
        method: "GET",
        url: `/static/css/style.css?v=${v}`,
        headers: { "accept-encoding": "br", "if-none-match": header },
      });
      expect(listed.statusCode, header).toBe(304);
    }
    const other = await app.inject({ method: "GET", url: "/static/css/style.css?v=0" });
    expect(other.headers["cache-control"]).toBe("no-cache, must-revalidate");
  });

  it("the version is the hash of the expanded bytes", () => {
    const { version, body } = expandedStylesheet(REAL).current();
    expect(createHash("sha256").update(body).digest("hex")).toBe(SHA_BEFORE_SPLIT);
    expect(version).toBe(SHA_BEFORE_SPLIT.slice(0, 10));
  });

  it("the page links style.css at the parts' version, the one served as immutable", () => {
    const html = new Pages(REAL, "B1", serverTexts).rendre("index.html", "fr");
    const v = /static\/css\/style\.css\?v=([^"]+)"/.exec(html)?.[1];
    expect(v).toBe(expandedStylesheet(REAL).current().version);
  });
});

describe("editing a part", () => {
  const root = mkdtempSync(join(tmpdir(), "elpis-stylesheet-"));
  let app: FastifyInstance;
  beforeAll(async () => {
    mkdirSync(join(root, "css"), { recursive: true });
    writeFileSync(join(root, "css/style.css"), '/* header */\n@import "a.css";\n@import "b.css";\n');
    writeFileSync(join(root, "css/a.css"), ".a{color:red}\n");
    writeFileSync(join(root, "css/b.css"), ".b{color:blue}\n");
    app = await appFor(root);
  });
  afterAll(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("the old URL is no longer immutable and the new content goes with the new fingerprint", async () => {
    const v1 = expandedStylesheet(root).current().version;
    const before = await app.inject({ method: "GET", url: `/static/css/style.css?v=${v1}` });
    expect([before.body, before.headers["cache-control"]]).toEqual([
      ".a{color:red}\n.b{color:blue}\n",
      IMMUTABLE,
    ]);
    writeFileSync(join(root, "css/b.css"), ".b{color:green;margin:0}\n");
    const v2 = expandedStylesheet(root).current().version;
    expect(v2).not.toBe(v1);
    const stale = await app.inject({ method: "GET", url: `/static/css/style.css?v=${v1}` });
    expect(stale.headers["cache-control"]).toBe("no-cache, must-revalidate");
    const fresh = await app.inject({ method: "GET", url: `/static/css/style.css?v=${v2}` });
    expect([fresh.body, fresh.headers["cache-control"]]).toEqual([
      ".a{color:red}\n.b{color:green;margin:0}\n",
      IMMUTABLE,
    ]);
  });

  it("a same-size edit with an older mtime still changes the version", async () => {
    const v1 = expandedStylesheet(root).current().version;
    writeFileSync(join(root, "css/b.css"), ".b{color:green;margin:0}\n");
    const same = ".b{color:red  ;margin:0}\n";
    expect(same.length).toBe(".b{color:green;margin:0}\n".length);
    writeFileSync(join(root, "css/b.css"), same);
    utimesSync(join(root, "css/b.css"), 1000, 1000);
    const v2 = expandedStylesheet(root).current().version;
    expect(v2).not.toBe(v1);
    const stale = await app.inject({ method: "GET", url: `/static/css/style.css?v=${v1}` });
    expect(stale.headers["cache-control"]).toBe("no-cache, must-revalidate");
    const fresh = await app.inject({ method: "GET", url: `/static/css/style.css?v=${v2}` });
    expect([fresh.body, fresh.headers["cache-control"]]).toEqual([`.a{color:red}\n${same}`, IMMUTABLE]);
  });
});

describe("malformed import list", () => {
  it.each([
    ["CRLF", '@import "a.css";\r\n'],
    ["url()", '@import url("a.css");\n'],
    ["layer()", '@import "a.css" layer(x);\n'],
    ["a rule", '@import "a.css";\nbody{color:red}\n'],
    ["a path", '@import "../a.css";\n'],
    ["no import", "/* nothing */\n"],
  ])("%s throws", (_name, text) => {
    expect(() => parseImports(text)).toThrow(/style\.css/);
  });

  it("accepts comments, blank lines and valid imports", () => {
    expect(parseImports('/* x */\n\n@import "a.css";\n@import "b-c.css";\n')).toEqual([
      "css/a.css",
      "css/b-c.css",
    ]);
  });

  it("the route answers 500 instead of serving a raw or partial list", async () => {
    const dir = mkdtempSync(join(tmpdir(), "elpis-stylesheet-bad-"));
    mkdirSync(join(dir, "css"));
    writeFileSync(join(dir, "css/style.css"), 'body{color:red}\n@import "a.css";\n');
    writeFileSync(join(dir, "css/a.css"), ".a{}\n");
    const bad = await appFor(dir);
    try {
      expect((await bad.inject({ method: "GET", url: "/static/css/style.css" })).statusCode).toBe(500);
    } finally {
      await bad.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a part that leaves apps/frontend/ through a link is refused", () => {
    const dir = mkdtempSync(join(tmpdir(), "elpis-stylesheet-link-"));
    const outside = mkdtempSync(join(tmpdir(), "elpis-stylesheet-out-"));
    try {
      mkdirSync(join(dir, "css"));
      writeFileSync(join(outside, "a.css"), ".a{}\n");
      symlinkSync(join(outside, "a.css"), join(dir, "css/a.css"));
      writeFileSync(join(dir, "css/style.css"), '@import "a.css";\n');
      expect(() => new ExpandedStylesheet(dir).current()).toThrow(/outside apps\/frontend\//);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe("compressed variants", () => {
  it("a failed compression is not kept: the next request compresses again", async () => {
    const dir = mkdtempSync(join(tmpdir(), "elpis-stylesheet-variant-"));
    try {
      mkdirSync(join(dir, "css"));
      writeFileSync(join(dir, "css/style.css"), '@import "a.css";\n');
      writeFileSync(join(dir, "css/a.css"), ".a{color:red}\n");
      const sheet = new ExpandedStylesheet(dir);
      const snap = sheet.current();
      failure.next = true;
      await expect(sheet.variant(snap, "br")).rejects.toThrow("compression failed");
      expect((await sheet.variant(snap, "br")).length).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
