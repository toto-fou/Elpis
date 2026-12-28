// SPDX-License-Identifier: MIT
/** apps/core/test/web-preview/headers.test.ts — web preview: headers both ways, policy of the page by network profile. */
import { describe, expect, it } from "vitest";

import {
  frontEndNames,
  ISOLATION,
  pageSources,
  replyHeaders,
  replyLocation,
  requestHeaders,
  viewPolicy,
} from "../../src/web-preview/headers";
import type { Body } from "../../src/web-preview/headers";

const view = { host: "elpis.lan", base: "/webview/ID", port: 5173 };
const OPEN = { mode: "bridge" as const, ips: [], domains: [], ports: [] };
const DIRECT = frontEndNames({ host: "elpis.lan", accept: "text/html", cookie: "session=s" });

describe("browser to server", () => {
  const sent = [
    ["Host", "elpis.lan"],
    ["Cookie", "session=s; sid=1"],
    ["Origin", "null"],
    ["Referer", "https://elpis.lan/webview/ID/a"],
    ["Sec-Fetch-Site", "cross-site"],
    ["Accept-Encoding", "gzip"],
    ["Authorization", "Bearer x"],
    ["X-Forwarded-For", "10.0.0.1"],
    ["Connection", "keep-alive"],
  ].flat();

  it("shows a page of localhost: neither Elpis, nor its cookies, nor the front end, nor the id", () => {
    const o = { port: 5173, cookie: "theme=dark", page: "/a?b", frontEnd: DIRECT };
    expect(requestHeaders(sent, o)).toEqual(
      [
        ["Host", "localhost:5173"],
        ["Origin", "http://localhost:5173"],
        ["Sec-Fetch-Site", "same-origin"],
        ["Accept-Encoding", "gzip"],
        ["Authorization", "Bearer x"],
        ["Referer", "http://localhost:5173/a?b"],
        ["Cookie", "theme=dark"],
      ].flat(),
    );
  });

  it("no cookie when the server gave none; a page to adapt is asked for as plain text", () => {
    const o = { port: 5173, cookie: "", page: "/", frontEnd: DIRECT, isPlain: true };
    const out = requestHeaders(sent, o);
    expect(out.filter((x) => /^(?:cookie|accept-encoding)$/iu.test(x))).toEqual([]);
  });

  it("what a front end adds to every request is not for the server, whatever its name", () => {
    const added = {
      authorization: "Basic YTpi",
      "cf-access-jwt-assertion": "e30",
      "remote-user": "alice",
      "x-request-id": "1",
    };
    const frontEnd = frontEndNames({
      ...added,
      "user-agent": "x",
      "sec-fetch-dest": "iframe",
      accept: "*/*",
    });
    const own = {
      accept: "*/*",
      "content-length": "2",
      "content-type": "a/b",
      "user-agent": "x",
      "x-app": "1",
    };
    const out = requestHeaders(Object.entries({ ...added, ...own }).flat(), {
      port: 1,
      cookie: "",
      page: "/",
      frontEnd,
    });
    expect(out.slice(2, -2)).toEqual(Object.entries(own).flat());
  });

  it("an upgrade asks for a WebSocket and nothing else", () => {
    const out = requestHeaders(["Connection", "Upgrade", "Upgrade", "h2c"], {
      port: 1,
      cookie: "",
      page: "/",
      frontEnd: DIRECT,
      isUpgrade: true,
    });
    expect(out.slice(-4)).toEqual(["Connection", "Upgrade", "Upgrade", "websocket"]);
    expect(out).not.toContain("h2c");
  });
});

describe("server to browser", () => {
  const reply = (raw: string[], body: Body = "as-is", origin?: string) =>
    replyHeaders(raw, view, { path: "/a/b", origin, policy: "POLICY", body });
  const always = [
    "Cache-Control",
    "no-store",
    "Referrer-Policy",
    "no-referrer",
    "Content-Security-Policy",
    "POLICY",
  ];

  it("nothing that acts on the host name, on the server in front of Elpis or on the isolation", () => {
    const names =
      "Set-Cookie Clear-Site-Data Strict-Transport-Security Alt-Svc WWW-Authenticate X-Frame-Options " +
      "Service-Worker-Allowed Link Cache-Control Expires Referrer-Policy Content-Security-Policy " +
      "Cross-Origin-Opener-Policy Report-To NEL Speculation-Rules Access-Control-Allow-Origin " +
      "Sec-Session-Registration X-Accel-Redirect X-Sendfile Keep-Alive Transfer-Encoding Refresh";
    expect(reply(names.split(" ").flatMap((name) => [name, "x"]))).toEqual(always);
    expect(reply(["X-Accel-Buffering", "no", "X-Total", "3"]).slice(0, 4)).toEqual([
      "X-Accel-Buffering",
      "no",
      "X-Total",
      "3",
    ]);
  });

  it("read by the isolated page alone, with the names of its headers", () => {
    expect(reply(["X-Total", "3"], "as-is", "null").slice(8)).toEqual([
      "Access-Control-Allow-Origin",
      "null",
      "Access-Control-Allow-Credentials",
      "true",
      "Access-Control-Expose-Headers",
      "X-Total",
    ]);
    expect(reply([], "as-is", "https://elpis.lan")).toEqual(always);
  });

  it("a page that is adapted changes length, version and charset", () => {
    const raw = ["Content-Type", "text/html; charset=latin1", "Content-Length", "9", "ETag", "x"];
    expect(reply(raw, "page")).toEqual(["Content-Type", "text/html; charset=utf-8", ...always]);
    expect(reply(raw, "style")).toEqual(["Content-Type", "text/html; charset=latin1", ...always]);
    expect(reply(raw)).toEqual([...raw, ...always]);
  });

  it.each([
    ["/a?b#c", "/webview/ID/a?b#c"],
    ["next", "/webview/ID/a/next"],
    ["http://localhost:5173/x", "/webview/ID/x"],
    ["http://127.0.0.1:5173/x", "/webview/ID/x"],
    ["//elpis.lan/x", "/webview/ID/x"],
    ["https://elpis.lan/api/settings", "/webview/ID/api/settings"],
    ["/../../api/settings", "/webview/ID/api/settings"],
    ["http://localhost:3000/", "http://localhost:3000/"],
    ["https://example.org/x", "https://example.org/x"],
    ["http://[", null],
  ])("redirect to %s", (value, expected) => {
    expect(replyLocation(value, "/a/b", view)).toBe(expected);
  });
});

describe("policy of the page", () => {
  it("always without an origin", () => {
    expect(ISOLATION).toMatch(/^sandbox /u);
    for (const mode of ["bridge", "none", "allowlist_ip"] as const) {
      const policy = viewPolicy({ ...OPEN, mode }, view);
      expect(policy).toContain(ISOLATION);
      expect(policy).not.toMatch(/allow-(?:same-origin|popups|top-navigation)/u);
    }
  });

  it("isolated: the view alone, and none of the rest of Elpis", () => {
    const [sources = ""] = viewPolicy({ ...OPEN, mode: "none", domains: ["pypi.org"] }, view).split(";");
    expect(sources.split(" ").sort()).toEqual(
      [
        "default-src",
        "http://elpis.lan/webview/ID/",
        "https://elpis.lan/webview/ID/",
        "http://elpis.lan/webview/ID",
        "https://elpis.lan/webview/ID",
        "ws://elpis.lan/webview/ID/",
        "wss://elpis.lan/webview/ID/",
        "data:",
        "blob:",
        "'unsafe-inline'",
        "'unsafe-eval'",
      ].sort(),
    );
  });

  it("filtered: the allowed hosts and ports as well, never a text that would add a rule", () => {
    const policy = viewPolicy(
      {
        mode: "allowlist_ip",
        ips: ["10.0.0.1", "10.0.0.0/8"],
        domains: ["pypi.org", "x; script-src *"],
        ports: [443],
      },
      view,
    );
    expect(policy).toContain(" pypi.org:443 10.0.0.1:443 data:");
    expect(policy).not.toContain("script-src");
    expect(policy).not.toContain("/8");
  });

  it("a host name that a policy cannot carry gives all of Elpis, never a rule of its own", () => {
    for (const host of ["[::1]:8001", "x; script-src *", ""])
      expect(pageSources({ ...view, host })).toBe("'self'");
  });
});
