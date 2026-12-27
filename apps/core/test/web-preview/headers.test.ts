// SPDX-License-Identifier: MIT
/** apps/core/test/web-preview/headers.test.ts — web preview: headers both ways, policy of the page by network profile, origin of the preview. */
import { describe, expect, it } from "vitest";

import { pagePolicy, replyHeaders, requestHeaders } from "../../src/web-preview/headers";
import { previewOrigin, requestOrigin } from "../../src/web-preview/origin";

const context = {
  port: 5173,
  origin: "https://elpis.lan:8444",
  isReserved: (c: string) => c === "session" || c === "__Host-elpis_preview",
};
const OPEN = { mode: "bridge", ips: [], domains: [], ports: [] };

describe("browser to server", () => {
  it("shows localhost, hides the cookies of Elpis and the front end", () => {
    const sent = [
      ["Host", "elpis.lan:8444"],
      ["Cookie", "session=s; sid=1; __Host-elpis_preview=g; theme=a=b"],
      ["Origin", "https://elpis.lan:8444"],
      ["Referer", "https://elpis.lan:8444/a?b"],
      ["Authorization", "Bearer x"],
      ["X-Forwarded-For", "10.0.0.1"],
      ["Connection", "keep-alive"],
    ].flat();
    expect(requestHeaders(sent, context)).toEqual(
      [
        ["Host", "localhost:5173"],
        ["Cookie", "sid=1; theme=a=b"],
        ["Origin", "http://localhost:5173"],
        ["Referer", "http://localhost:5173/a?b"],
        ["Authorization", "Bearer x"],
      ].flat(),
    );
  });

  it("no Cookie header when only those of Elpis were sent", () => {
    expect(requestHeaders(["Cookie", "session=s"], context)).toEqual(["Host", "localhost:5173"]);
  });
});

describe("server to browser", () => {
  const reply = (...raw: string[]) => replyHeaders(raw, context, "POLICY").slice(0, -4);

  it("cookies: never one of Elpis, never for another host", () => {
    expect(
      reply("Set-Cookie", "session=stolen; Path=/", "Set-Cookie", "sid=1; Domain=lan; Path=/; Secure"),
    ).toEqual(["Set-Cookie", "sid=1; Path=/; Secure"]);
    const http = { ...context, origin: "http://elpis.lan:8003" };
    expect(
      replyHeaders(["Set-Cookie", "sid=1; Secure; SameSite=None; Partitioned; HttpOnly"], http, "P")[1],
    ).toBe("sid=1; HttpOnly");
  });

  it("nothing that acts on the whole host name", () => {
    expect(
      reply(
        "Strict-Transport-Security",
        "max-age=1",
        "Clear-Site-Data",
        "*",
        "Alt-Svc",
        "x",
        "X-Frame-Options",
        "DENY",
      ),
    ).toEqual([]);
  });

  it("redirects to itself come back to the preview, the others stay", () => {
    expect(reply("Location", "http://127.0.0.1:5173/a?b")).toEqual([
      "Location",
      "https://elpis.lan:8444/a?b",
    ]);
    for (const other of ["/a", "http://localhost:3000/", "https://example.org/"])
      expect(reply("Location", other)).toEqual(["Location", other]);
  });

  it("its own policy is kept, except who may frame it", () => {
    expect(reply("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'")).toEqual([
      "Content-Security-Policy",
      "default-src 'self'",
    ]);
    expect(replyHeaders(["Cache-Control", "immutable"], context, "POLICY")).toEqual([
      "Cache-Control",
      "no-store",
      "Content-Security-Policy",
      "POLICY",
    ]);
  });
});

describe("policy of the page", () => {
  it("open network: framing only; isolated: nothing outside; filtered: the allowed hosts and ports", () => {
    expect(pagePolicy("https://elpis.lan", OPEN)).toBe("frame-ancestors https://elpis.lan");
    const isolated = pagePolicy("https://elpis.lan", { ...OPEN, mode: "none", domains: ["pypi.org"] });
    expect(isolated).toContain("default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval';");
    expect(isolated).not.toContain("allow-popups");
    const filtered = {
      mode: "allowlist",
      ips: ["10.0.0.0/8"],
      domains: ["pypi.org", "x; script-src *"],
      ports: [443],
    };
    expect(pagePolicy("https://elpis.lan", filtered)).toContain("blob: pypi.org:443 'unsafe-inline'");
  });
});

describe("origin", () => {
  const address = { url: "", https: true, httpsPort: 8444, directPort: 8003 };

  it("host name of the page, on the port of the preview, unless an address is set", () => {
    expect(previewOrigin("https://elpis.lan", address)).toBe("https://elpis.lan:8444");
    expect(previewOrigin("http://10.0.0.2:8001", { ...address, https: false })).toBe("http://10.0.0.2:8003");
    expect(previewOrigin("https://elpis.lan", { ...address, url: "https://view.lan/x" })).toBe(
      "https://view.lan",
    );
    for (const url of ["view.lan", "javascript:alert(1)"])
      expect(previewOrigin("https://elpis.lan", { ...address, url })).toBe("");
    expect(previewOrigin("", address)).toBe("");
  });

  it("host of the request, a malformed one refused", () => {
    const of = (headers: Record<string, string>) => requestOrigin({ headers, protocol: "http" });
    expect(
      of({ host: "127.0.0.1:8001", "x-forwarded-host": "elpis.lan", "x-forwarded-proto": "https" }),
    ).toBe("https://elpis.lan");
    expect(of({ host: "elpis.lan; script-src *" })).toBe("");
  });
});

it("a cookie without a name, which could pass for one of Elpis, is dropped", () => {
  const c = { port: 1, origin: "https://p", isReserved: () => false };
  expect(
    replyHeaders(["Set-Cookie", "=session=x", "Set-Cookie", " =y", "Set-Cookie", "a=1"], c, "P"),
  ).toEqual(expect.arrayContaining(["a=1"]));
  expect(replyHeaders(["Set-Cookie", "=session=x"], c, "P").join()).not.toContain("session");
});
