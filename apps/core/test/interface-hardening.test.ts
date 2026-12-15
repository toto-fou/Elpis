// SPDX-License-Identifier: MIT
/** apps/core/test/interface-hardening.test.ts — outbound links, types, normalised cache, encoded redirect, vendor bundles loaded on demand. */
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";

import { creerApp } from "../src/app";
import { Pages } from "../src/web/pages";
import { servirStatique, typeStatique } from "../src/web/statiques";
import { VENDOR_NPM } from "@elpis/web/test";
import { appTest, journalMuet } from "./aides";
import { serverTexts } from "../src/web/page-language";

/** Sources and tooling of `@elpis/web` (folders, and the .ts/.mts/.json files of its root), refused by servirStatique. */
const UNSERVED_WEB = new Set(["src", "test", "node_modules"]);
const root = mkdtempSync(join(tmpdir(), "elpis-hardening-"));
const frontend = join(root, "frontend");
let app: FastifyInstance;

beforeAll(async () => {
  mkdirSync(join(frontend, "vendor"), { recursive: true });
  mkdirSync(join(frontend, "js"), { recursive: true });
  writeFileSync(join(root, "secret.txt"), "SECRET");
  writeFileSync(join(frontend, "js", "app.js"), "a");
  symlinkSync(join(root, "secret.txt"), join(frontend, "outbound-link.txt"));
  symlinkSync("../secret.txt", join(frontend, "relative-link.txt"));
  symlinkSync(join(root, "secret.txt"), join(frontend, "vendor", "link.js"));
  symlinkSync(join(frontend, "js", "app.js"), join(frontend, "inner-link.js"));
  app = await appTest({
    familles: [
      {
        nom: "s",
        routes: [
          {
            methode: "GET",
            chemin: "/static/*",
            processus: ["main"],
            acces: "public",
            traiter: servirStatique(frontend),
          },
        ],
      },
    ],
  });
});

afterAll(async () => {
  await app.close();
  rmSync(root, { recursive: true, force: true });
});

describe("static files", () => {
  it("a link that leaves apps/frontend/ is refused, an inner link is served", async () => {
    for (const url of [
      "/static/outbound-link.txt",
      "/static/relative-link.txt",
      "/static/vendor/link.js?v=1",
    ]) {
      const r = await app.inject({ method: "GET", url });
      expect(r.statusCode, url).toBe(404);
      expect(r.body, url).not.toContain("SECRET");
    }
    expect((await app.inject({ method: "GET", url: "/static/inner-link.js" })).statusCode).toBe(200);
  });

  it("a too long name or a null byte resolves to 404, not a server error", async () => {
    for (const url of [`/static/${"a".repeat(300)}.js`, "/static/x%00.js"]) {
      expect((await app.inject({ method: "GET", url })).statusCode, url).toBe(404);
    }
  });

  it("cache rule on the normalised path", async () => {
    const r = await app.inject({ method: "GET", url: "/static/vendor/../js/app.js?v=1" });
    expect(r.headers["cache-control"]).toBe("no-cache, must-revalidate");
  });

  it("types: inner extension of compressed files (the build's .br and .gz variants included), complete table for apps/frontend/", () => {
    expect(typeStatique("x.js.gz")).toBe("application/javascript; charset=utf-8");
    expect(typeStatique("x.avif")).toBe("image/avif");
    const actual = join(process.cwd(), "apps", "frontend");
    const extensions = new Set<string>();
    const walk = (d: string): void => {
      for (const name of readdirSync(d)) {
        if (d === actual && (UNSERVED_WEB.has(name) || /\.(?:ts|mts|json)$/.test(name))) continue;
        const p = join(d, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (extname(name)) extensions.add(extname(name.replace(/\.(?:br|gz)$/u, "")).toLowerCase());
      }
    };
    walk(actual);
    const unknown = [...extensions].filter(
      (e) => typeStatique(`f${e}`) === "text/plain; charset=utf-8" && e !== ".txt" && e !== ".map",
    );
    expect(unknown).toEqual([]);
  });
});

describe("pages", () => {
  it("a safe BUILD_ID is taken literally; CRLF is read as \\n", () => {
    writeFileSync(join(frontend, "p.html"), '<head></head>\r\n<script src="static/x.js?v=1"></script>\r');
    const html = new Pages(frontend, "B-1.2_x", serverTexts).rendre("p.html", "fr");
    expect(html).toContain('x.js?v=B-1.2_x"');
    expect(html).not.toContain("\r");
  });

  it("a BUILD_ID outside the safe form is never injected: a fresh identifier", () => {
    mkdirSync(join(frontend, "worse"), { recursive: true });
    writeFileSync(
      join(frontend, "worse", "p.html"),
      '<head></head><script src="static/x.js?v=1"></script><link href="static/vendor/absent.css">',
    );
    for (const bad of ['1"><script>alert(1)</script>', "B$$'", "\\g<0>", "a b", "é"]) {
      const html = new Pages(frontend, bad, serverTexts).rendre("worse/p.html", "fr");
      expect(html, bad).toMatch(/x\.js\?v=\d+-[0-9a-f]{6}"/);
      expect(html, bad).toMatch(/absent\.css\?v=\d+-[0-9a-f]{6}"/);
      expect(html, bad).not.toContain(bad);
      expect(html.match(/<script/g)?.length, bad).toBe(1);
    }
  });

  it("bundles loaded on demand: exactly the groups of apps/frontend/src/platform/vendor.ts", () => {
    const ts = readFileSync(join(process.cwd(), "apps", "frontend", "src", "platform", "vendor.ts"), "utf-8");
    const start = ts.indexOf("const GROUPS");
    const end = ts.indexOf("const pending", start);
    const inTs = new Set([...ts.slice(start, end).matchAll(/"(vendor\/[^"]+)"/g)].map((m) => m[1]));
    expect(inTs).toEqual(new Set(Object.keys(VENDOR_NPM)));
  });
});

describe("redirect from main to the console", () => {
  it("URL encoded as RedirectResponse (quote)", async () => {
    const before = process.env["ADMIN_PUBLIC_URL"];
    process.env["ADMIN_PUBLIC_URL"] = "http://elpis.lan:8002/админ é";
    try {
      const main = await creerApp({ mode: "main", journal: journalMuet });
      const r = await main.inject({ method: "GET", url: "/admin" });
      expect(r.statusCode).toBe(302);
      expect(r.headers["location"]).toBe("http://elpis.lan:8002/%D0%B0%D0%B4%D0%BC%D0%B8%D0%BD%20%C3%A9");
      await main.close();
    } finally {
      if (before === undefined) delete process.env["ADMIN_PUBLIC_URL"];
      else process.env["ADMIN_PUBLIC_URL"] = before;
    }
  });
});
