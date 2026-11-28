// SPDX-License-Identifier: MIT
/** apps/core/test/introuvable-natif.test.ts — native router (D5): unknown method or path 404 `{"detail":"Not Found"}` before any body read (no 405, no 307, no trailing-slash alias), empty parameter 404, origin-form 404, WS 403, CORS preflight kept. */
import { connect } from "node:net";
import type { AddressInfo } from "node:net";

import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";

import type { DefinitionRoute, Famille } from "../src/routes";
import { appTest } from "./aides";

const route = (methode: DefinitionRoute["methode"], chemin: string): DefinitionRoute => ({
  methode,
  chemin,
  processus: ["main"],
  acces: "public",
  traiter: () => ({ ok: chemin }),
});

const FAMILLE: Famille = {
  nom: "natif",
  routes: [route(["GET", "HEAD"], "/x"), route("GET", "/q/:id"), route("GET", "/s/*"), route("POST", "/w")],
};

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

function brute(port: number, tete: string): Promise<string> {
  return new Promise((fin, echec) => {
    const s = connect(port, "127.0.0.1");
    let recu = "";
    s.on("data", (d) => (recu += d.toString("latin1")));
    s.on("error", echec);
    s.on("close", () => fin(recu));
    s.write(`${tete}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  });
}

describe("router: behaviours kept under the native matcher", () => {
  it("unknown path: 404 JSON, never a 413 for a big body", async () => {
    app = await appTest({ familles: [FAMILLE], limiteCorps: 16 });
    const r = await app.inject({ method: "POST", url: "/inconnu", payload: "x".repeat(4096) });
    expect([r.statusCode, r.headers["content-type"], r.json()]).toEqual([
      404,
      "application/json; charset=utf-8",
      { detail: "Not Found" },
    ]);
    const g = await app.inject({ method: "GET", url: `/a${"/".repeat(60_000)}b/` });
    expect([g.statusCode, g.json()]).toEqual([404, { detail: "Not Found" }]);
  });

  it("empty named parameter: 404 JSON; wildcard may be empty; known route served", async () => {
    app = await appTest({ familles: [FAMILLE] });
    const q = await app.inject({ method: "GET", url: "/q//" });
    expect([q.statusCode, q.json()]).toEqual([404, { detail: "Not Found" }]);
    expect((await app.inject({ method: "GET", url: "/q/1" })).json()).toEqual({ ok: "/q/:id" });
    expect((await app.inject({ method: "GET", url: "/s/" })).json()).toEqual({ ok: "/s/*" });
    expect((await app.inject({ method: "GET", url: "/x?a=1" })).json()).toEqual({ ok: "/x" });
  });

  it("HEAD on an unknown path: 404 with its content-length and no body", async () => {
    app = await appTest({ familles: [FAMILLE] });
    const r = await app.inject({ method: "HEAD", url: "/inconnu" });
    expect([r.statusCode, r.headers["content-length"], r.body]).toEqual([404, "22", ""]);
  });

  it("target not in origin form: 404, no Location", async () => {
    app = await appTest({ familles: [FAMILLE] });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const port = (app.server.address() as AddressInfo).port;
    for (const tete of ["OPTIONS * HTTP/1.1\r\nHost: t", "GET http://t HTTP/1.1\r\nHost: t"]) {
      const r = await brute(port, tete);
      expect([tete, r.split("\r\n")[0], r.toLowerCase().includes("location:")]).toEqual([
        tete,
        "HTTP/1.1 404 Not Found",
        false,
      ]);
    }
  });

  it("WebSocket upgrade on a path without a socket route: 403", async () => {
    app = await appTest({ familles: [FAMILLE] });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const port = (app.server.address() as AddressInfo).port;
    const r = await brute(
      port,
      "GET /inconnu HTTP/1.1\r\nHost: t\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13",
    );
    expect(r.split("\r\n")[0]).toBe("HTTP/1.1 403 Forbidden");
  });
  it("known path, other method or trailing slash: 404 JSON, no Allow, no Location, even with a big body", async () => {
    app = await appTest({ familles: [FAMILLE], limiteCorps: 16, corsOrigines: ["http://a"] });
    const gros = "x".repeat(4096);
    const cas: [string, string][] = [
      ["DELETE", "/x"],
      ["POST", "/x"],
      ["GET", "/x/"],
      ["POST", "/x/"],
      ["GET", "/w"],
      ["PUT", "/w"],
      ["OPTIONS", "/x"],
      ["GET", "/q/1/"],
    ];
    for (const [method, url] of cas) {
      const r = await app.inject({ method: method as "GET", url, payload: gros, headers: { host: "h" } });
      expect([method, url, r.statusCode, r.json(), r.headers.allow, r.headers.location]).toEqual([
        method,
        url,
        404,
        { detail: "Not Found" },
        undefined,
        undefined,
      ]);
    }
    const h = await app.inject({ method: "HEAD", url: "/x/" });
    expect([h.statusCode, h.headers["content-length"], h.body]).toEqual([404, "22", ""]);
    const preflight = await app.inject({
      method: "OPTIONS",
      url: "/x",
      headers: { origin: "http://a", "access-control-request-method": "GET" },
    });
    expect([preflight.statusCode, preflight.headers["access-control-allow-origin"]]).toEqual([
      200,
      "http://a",
    ]);
  });

  it("absolute-form target with a trailing slash: 404, never a redirect", async () => {
    app = await appTest({ familles: [FAMILLE] });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const r = await brute(
      (app.server.address() as AddressInfo).port,
      "GET http://autre/x/ HTTP/1.1\r\nHost: t",
    );
    expect([r.split("\r\n")[0], r.toLowerCase().includes("location:")]).toEqual([
      "HTTP/1.1 404 Not Found",
      false,
    ]);
  });

  it("an optional parameter pattern now mounts (native router)", async () => {
    app = await appTest({ familles: [{ nom: "f", routes: [route("GET", "/o/:x?")] }] });
    expect((await app.inject({ method: "GET", url: "/o" })).statusCode).toBe(200);
  });
});
