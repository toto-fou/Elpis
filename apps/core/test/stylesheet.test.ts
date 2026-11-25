// SPDX-License-Identifier: MIT
/** apps/core/test/stylesheet.test.ts — `css/style.css` is served as one file, byte for byte as before the split, at its parts' fingerprint and cached as immutable. */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";

import { servedStat } from "../src/interface/stylesheet";
import { Pages } from "../src/interface/pages";
import { empreinteFichier, servirStatique } from "../src/interface/statiques";
import { appTest } from "./aides";

/** SHA-256 of `frontend/css/style.css` before the split into parts. */
const SHA_BEFORE_SPLIT = "6a425d4cc01171d6beb1392a3b14c85be70010db65ebe3fef728e23a60468f37";
const REAL = new URL("../../../frontend", import.meta.url).pathname;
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
            montage: true,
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
    const v = empreinteFichier(servedStat(REAL, "css/style.css"));
    const r = await app.inject({ method: "GET", url: `/static/css/style.css?v=${v}` });
    expect([r.statusCode, r.headers["content-type"], r.headers["cache-control"]]).toEqual([
      200,
      "text/css; charset=utf-8",
      IMMUTABLE,
    ]);
    expect(createHash("sha256").update(r.rawPayload).digest("hex")).toBe(SHA_BEFORE_SPLIT);
  });

  it("brotli: same content; ETag: 304; other version: revalidated", async () => {
    const v = empreinteFichier(servedStat(REAL, "css/style.css"));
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
    const other = await app.inject({ method: "GET", url: "/static/css/style.css?v=0" });
    expect(other.headers["cache-control"]).toBe("no-cache, must-revalidate");
  });

  it("the page links style.css at the parts' version, the one served as immutable", () => {
    const html = new Pages(REAL, "B1").rendre("index.html");
    const v = /static\/css\/style\.css\?v=([^"]+)"/.exec(html)?.[1];
    expect(v).toBe(empreinteFichier(servedStat(REAL, "css/style.css")));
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
    const v1 = empreinteFichier(servedStat(root, "css/style.css"));
    const before = await app.inject({ method: "GET", url: `/static/css/style.css?v=${v1}` });
    expect([before.body, before.headers["cache-control"]]).toEqual([
      ".a{color:red}\n.b{color:blue}\n",
      IMMUTABLE,
    ]);
    writeFileSync(join(root, "css/b.css"), ".b{color:green;margin:0}\n");
    const v2 = empreinteFichier(servedStat(root, "css/style.css"));
    expect(v2).not.toBe(v1);
    const stale = await app.inject({ method: "GET", url: `/static/css/style.css?v=${v1}` });
    expect(stale.headers["cache-control"]).toBe("no-cache, must-revalidate");
    const fresh = await app.inject({ method: "GET", url: `/static/css/style.css?v=${v2}` });
    expect([fresh.body, fresh.headers["cache-control"]]).toEqual([
      ".a{color:red}\n.b{color:green;margin:0}\n",
      IMMUTABLE,
    ]);
  });
});
