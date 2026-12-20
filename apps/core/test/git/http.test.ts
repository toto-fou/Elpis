// SPDX-License-Identifier: MIT
/** apps/core/test/git/http.test.ts — client `httpJson`: redirects followed or refused, credentials dropped outside the host or towards http, pinned addresses, capped body, address that does not read, unreadable TLS, token never in an error; redirected JSON POST as urllib does it; CPython's urljoin. */
import { createServer } from "node:http";
import { createServer as createTlsServer } from "node:https";
import type { IncomingHttpHeaders, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { setForbiddenAddresses } from "../../src/git/guard";
import { httpJson, BODY_LIMIT, NOT_TLS, NOT_TRUSTED, shouldDropCredentials } from "../../src/git/http";
import { urljoin } from "@elpis/common";
import { creerAutoSigne, effacer, OPENSSL_DISPONIBLE } from "../identity/pki-openssl";

/** Where the fake server sends on (`<port>`: its own). */
const REDIRECTS: Readonly<Record<string, string>> = {
  "/other-host": "http://localhost:<port>/end",
  "/same-host": "/end",
  "/bytes": `/end/${Buffer.from("€é").toString("latin1")}`,
  "/loop": "/loop",
  "/link-local": "https://169.254.169.254/latest",
  "/http": "http://169.254.169.254/latest",
  "/ftp": "ftp://elsewhere/x",
  "/file": "file:///etc/passwd",
};

/** `Link` headers as the forges write them. */
const LINKS: Readonly<Record<string, string>> = {
  "/page-github": '<https://h/repos?page=1>; rel="prev", <https://h/repos?page=3>; rel="next"',
  "/page-bare": "<https://h/repos?page=3>; rel=next",
  "/page-last": '<https://h/repos?page=1>; rel="first", <https://h/next?page=2>; rel="prev"',
};

describe("httpJson against a fake server (loopback allowed here only)", () => {
  let srv: Server;
  let port = 0;
  const seen: IncomingHttpHeaders[] = [];
  let connections = 0;

  beforeAll(async () => {
    setForbiddenAddresses(() => false);
    srv = createServer((req, res) => {
      const url = req.url ?? "";
      const [location, link] = [REDIRECTS[url]?.replace("<port>", String(port)), LINKS[url]];
      if (location !== undefined) res.writeHead(302, { location }).end("moved");
      else if (url === "/nowhere") res.writeHead(307, { uri: "/end" }).end("moved");
      else if (link !== undefined) res.writeHead(200, { link }).end("[]");
      else if (url === "/too-large") res.end(Buffer.alloc(BODY_LIMIT + 1, 0x61));
      else if (url === "/largest") res.end(`{"x":"${"a".repeat(BODY_LIMIT - 8)}"}`);
      else {
        seen.push({ ...req.headers, url });
        res.end('{"ok": 1}');
      }
    });
    srv.on("connection", () => (connections += 1));
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", () => ok()));
    port = (srv.address() as AddressInfo).port;
  });

  afterAll(async () => {
    setForbiddenAddresses(null);
    await new Promise((ok) => srv.close(ok));
  });

  const options = () => ({
    headers: { Authorization: "Bearer secret", "PRIVATE-TOKEN": "glpat", "X-Autre": "garde" },
    ssrfAllowHosts: [`127.0.0.1:${port}`, `localhost:${port}`],
  });

  it("a redirect to another host carries neither Authorization nor PRIVATE-TOKEN", async () => {
    seen.length = 0;
    const r = await httpJson(`http://127.0.0.1:${port}/other-host`, options());
    expect(r["ok"]).toBe(true);
    expect(seen[0]?.authorization).toBeUndefined();
    expect(seen[0]?.["private-token"]).toBeUndefined();
    expect(seen[0]?.["x-autre"]).toBe("garde");
    expect(seen[0]?.["user-agent"]).toBe("elpis-git/1");
  });

  it("on the same host and scheme, the credentials stay; an address that is not in ASCII is read in UTF-8", async () => {
    seen.length = 0;
    for (const path of ["/same-host", "/bytes"]) await httpJson(`http://127.0.0.1:${port}${path}`, options());
    expect(seen.map((r) => [r["url"], r.authorization, r["private-token"]])).toEqual([
      ["/end", "Bearer secret", "glpat"],
      ["/end/%E2%82%AC%C3%A9", "Bearer secret", "glpat"],
    ]);
  });

  it.each([
    ["/loop", 302, "Found - too many redirects"],
    ["/link-local", 302, "SSRF blocked redirect: blocked_ip (169.254.169.254)"],
    ["/http", 302, "SSRF blocked redirect: scheme_not_allowed (http)"],
    ["/ftp", 302, "SSRF blocked redirect: scheme_not_allowed (ftp)"],
    ["/file", 302, "SSRF blocked redirect: no_host"],
    ["/nowhere", 307, "Temporary Redirect"],
  ])("a redirect that is not followed is the reply: %s", async (path, status, said) => {
    const error = `HTTP ${status}: ${said}`;
    const r = await httpJson(`http://127.0.0.1:${port}${path}`, options());
    expect(r).toEqual({ ok: false, status, body: "moved", error });
  });

  it("the connection reuses the validated addresses: one resolution per request, no other", async () => {
    seen.length = 0;
    const resolutions: string[] = [];
    const r = await httpJson(`http://depot-inconnu.test:${port}/same-host`, {
      ...options(),
      ssrfAllowHosts: [`depot-inconnu.test:${port}`],
      resoudre: (h) => {
        resolutions.push(h);
        return Promise.resolve(["127.0.0.1"]);
      },
    });
    expect(r["ok"]).toBe(true);
    expect(resolutions).toEqual(["depot-inconnu.test", "depot-inconnu.test"]);
    expect(seen).toHaveLength(1);
  });

  it("a page that a Link header says is followed by another", async () => {
    const more = async (path: string) =>
      (await httpJson(`http://127.0.0.1:${port}${path}`, options()))["more"];
    expect(await more("/page-github")).toBe(true);
    expect(await more("/page-bare")).toBe(true);
    expect(await more("/page-last")).toBeUndefined();
    expect(await more("/end")).toBeUndefined();
  });

  it("calls that follow share one connection", async () => {
    const before = connections;
    for (let i = 0; i < 3; i++) await httpJson(`http://127.0.0.1:${port}/end`, options());
    expect(connections - before).toBeLessThanOrEqual(1);
  });

  it("a server in http asked in https is said to be so", async () => {
    expect(await httpJson(`https://127.0.0.1:${port}/end`, options())).toEqual({
      ok: false,
      status: 0,
      error: `Network: ${NOT_TLS}`,
    });
  });

  it.skipIf(!OPENSSL_DISPONIBLE)("a certificate this machine does not know is said to be so", async () => {
    const unknown = creerAutoSigne("localhost");
    const tls = createTlsServer({ cert: unknown.cert, key: unknown.cle });
    await new Promise<void>((ok) => tls.listen(0, "127.0.0.1", () => ok()));
    try {
      const host = `localhost:${(tls.address() as AddressInfo).port}`;
      const r = await httpJson(`https://${host}/x`, {
        ssrfAllowHosts: [host],
        resoudre: () => Promise.resolve(["127.0.0.1"]),
      });
      expect(r).toEqual({ ok: false, status: 0, error: expect.stringContaining(`Network: ${NOT_TRUSTED}`) });
    } finally {
      await new Promise((ok) => tls.close(ok));
      effacer(unknown);
    }
  });

  it("body capped at 8 MiB, read as a stream", async () => {
    expect(await httpJson(`http://127.0.0.1:${port}/too-large`, options())).toEqual({
      ok: false,
      status: 0,
      error: "Network: response of more than 8 MiB refused",
    });
    expect((await httpJson(`http://127.0.0.1:${port}/largest`, options()))["ok"]).toBe(true);
  });

  it("a token invalid for a header never appears in the error message", async () => {
    const r = await httpJson(`http://127.0.0.1:${port}/x`, {
      ...options(),
      headers: { Authorization: "Bearer debut\nsecret-tres-prive" },
    });
    expect(r["ok"]).toBe(false);
    expect(JSON.stringify(r)).not.toContain("secret-tres-prive");
  });

  it.each([
    // WHATWG would read it towards another host.
    ["http://depot.lan\\.ailleurs.example/x", "Network: URL refused (ambiguous host)"],
    ["https://h:abc/x", "Invalid URL: Port could not be cast to integer value as 'abc'"],
    ["https://h:99999/x", "Invalid URL: Port out of range 0-65535"],
    ["https://[::1/x", "blocked: malformed_url"],
    // Port 1 is privileged: nothing listens there.
    ["http://127.0.0.1:1/x", "Network: connection refused"],
  ])("no request that reaches a server: %s", async (url, error) => {
    const r = await httpJson(url, {
      ssrfAllowHosts: ["depot.lan\\.ailleurs.example", "127.0.0.1:1"],
      resoudre: () => Promise.resolve(["10.0.0.9"]),
    });
    expect(r).toEqual({ ok: false, status: 0, error });
  });
});

describe("httpJson as POST (urllib redirects)", () => {
  let srv: Server;
  let port = 0;
  const received: { method: string; url: string; auth: string; type: string; body: string }[] = [];

  beforeAll(async () => {
    setForbiddenAddresses(() => false);
    srv = createServer((req, res) => {
      let body = "";
      req.on("data", (m: Buffer) => (body += m.toString("utf-8")));
      req.on("end", () => {
        received.push({
          method: req.method ?? "",
          url: req.url ?? "",
          auth: req.headers.authorization ?? "",
          type: req.headers["content-type"] ?? "",
          body,
        });
        const redirects: Record<string, [number, string]> = {
          "/p302": [302, "/fin"],
          "/p303-autre": [303, `http://localhost:${port}/fin`],
          "/p307": [307, "/fin"],
          "/p308": [308, "/fin"],
        };
        const r = redirects[req.url ?? ""];
        if (r) {
          res.writeHead(r[0], { location: r[1] });
          res.end("redirigé");
          return;
        }
        res.writeHead(req.method === "POST" ? 201 : 200, { "content-type": "application/json" });
        res.end('{"number": 3}');
      });
    });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", () => ok()));
    port = (srv.address() as AddressInfo).port;
  });

  afterAll(async () => {
    setForbiddenAddresses(null);
    await new Promise((ok) => srv.close(ok));
  });

  const post = (path: string) =>
    httpJson(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      body: { title: "é", draft: true },
      headers: { Authorization: "Bearer secret" },
      ssrfAllowHosts: [`127.0.0.1:${port}`, `localhost:${port}`],
    });

  it("body as `json.dumps` (ASCII, `json.dumps` separators), JSON Content-Type by default", async () => {
    received.length = 0;
    expect(await post("/creer")).toEqual({ ok: true, status: 201, body: { number: 3 } });
    expect(received).toEqual([
      {
        method: "POST",
        url: "/creer",
        auth: "Bearer secret",
        type: "application/json",
        body: '{"title":"é","draft":true}',
      },
    ]);
  });

  it("a redirected POST is an HTTP error: nothing is sent again, to this server or another", async () => {
    received.length = 0;
    expect((await post("/p302"))["error"]).toBe(`HTTP 302: Found: moved to http://127.0.0.1:${port}/fin`);
    expect((await post("/p303-autre"))["error"]).toBe(
      `HTTP 303: See Other: moved to http://localhost:${port}/fin`,
    );
    expect(received.map((r) => r.url)).toEqual(["/p302", "/p303-autre"]);
  });

  it("307 and 308 on a POST: HTTP error, nothing is sent again", async () => {
    received.length = 0;
    expect(await post("/p307")).toEqual({
      ok: false,
      status: 307,
      body: "redirigé",
      error: `HTTP 307: Temporary Redirect: moved to http://127.0.0.1:${port}/fin`,
    });
    expect(await post("/p308")).toEqual({
      ok: false,
      status: 308,
      body: "redirigé",
      error: `HTTP 308: Permanent Redirect: moved to http://127.0.0.1:${port}/fin`,
    });
    expect(received.map((r) => r.url)).toEqual(["/p307", "/p308"]);
  });
});

describe("httpJson, strict policy", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("loopback and link-local refused even for a registered host, without a connection", async () => {
    expect(await httpJson("http://127.0.0.1:9/x", { ssrfAllowHosts: ["127.0.0.1:9"] })).toEqual({
      ok: false,
      status: 0,
      error: "blocked: blocked_ip (127.0.0.1)",
    });
    expect(
      await httpJson("http://depot.lan/x", {
        ssrfAllowHosts: ["depot.lan"],
        resoudre: () => Promise.resolve(["169.254.169.254"]),
      }),
    ).toEqual({ ok: false, status: 0, error: "blocked: resolves_to_blocked (169.254.169.254)" });
  });

  it("an unreadable CA gives a failure reply, never an exception", async () => {
    vi.stubEnv("SSL_CERT_FILE", join(tmpdir(), "elpis-ca-absente.pem"));
    vi.resetModules();
    const { httpJson: fresh } = await import("../../src/git/http");
    const r = await fresh("http://10.255.255.1/x", { ssrfAllowHosts: ["10.255.255.1"] });
    expect(r["ok"]).toBe(false);
    expect(r["status"]).toBe(0);
    expect(String(r["error"])).toContain("ENOENT");
  });
});

describe("pure rules", () => {
  it("credentials dropped if the host or the port changes, or if https goes to http", () => {
    expect(shouldDropCredentials("https://h/a", "http://h/b")).toBe(true);
    expect(shouldDropCredentials("https://h/a", "https://autre/b")).toBe(true);
    expect(shouldDropCredentials("https://h/a", "https://h:8443/b")).toBe(true);
    expect(shouldDropCredentials("http://h:3000/a", "http://h:3001/b")).toBe(true);
    expect(shouldDropCredentials("http://h:3000/a", "https://h/b")).toBe(true);
    expect(shouldDropCredentials("http://h/a", "https://h/b")).toBe(false);
    expect(shouldDropCredentials("https://h/a", "https://h:443/b")).toBe(false);
    expect(shouldDropCredentials("https://h/a", "https://h/b")).toBe(false);
  });

  it("CPython 3.13's urljoin", () => {
    expect(urljoin("http://h/a/b/c", "../d")).toBe("http://h/a/d");
    expect(urljoin("http://h/a/b/c", "//x/y")).toBe("http://x/y");
    expect(urljoin("http://h/a/b", "?q")).toBe("http://h/a/b?q");
    expect(urljoin("http://h/a/b", "../../../z/.")).toBe("http://h/z/");
    expect(urljoin("http://h/a", "ftp://x/y")).toBe("ftp://x/y");
  });
});
