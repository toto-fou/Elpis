// SPDX-License-Identifier: MIT
/** services/browser/test/url_guard.test.ts — shape of the addresses of the browser in the sandbox: schemes, blank page, sandbox loopback reached directly, the rest by the host relay. */
import { test } from "node:test";
import assert from "node:assert/strict";

import { refusalMessage, urlRefusal, checkSandbox } from "../src/url_guard.ts";

test("refusUrl: http, https, ws, wss and the blank page only", () => {
  for (const url of [
    "about:blank",
    "https://93.184.216.34/",
    "HTTPS://Example.ORG/a",
    "wss://example.org/ws",
    "http://localhost:8080/",
    "http://[::1]:3000/",
  ])
    assert.equal(urlRefusal(url), null, url);
  for (const url of [
    "file:///etc/passwd",
    "ftp://example.org/",
    "chrome://settings",
    "view-source:https://example.org",
    "javascript:alert(1)",
    "data:text/html,x",
  ])
    assert.match(urlRefusal(url) ?? "", /^scheme not allowed/, url);
  assert.equal(urlRefusal(""), "empty address");
  assert.equal(urlRefusal("not an address"), "malformed address");
});

test("verifierBac: 127/8, ::1 (an IPv4 address written in IPv6 included) and localhost directly, the rest by the host relay", async () => {
  for (const host of ["127.0.0.1", "127.8.9.10", "::1", "::ffff:127.0.0.1", "0:0:0:0:0:ffff:7f00:1"])
    assert.deepEqual(await checkSandbox(host, 80), { ok: true, adresse: host }, host);
  for (const host of ["localhost", "LOCALHOST", "app.localhost"])
    assert.deepEqual(await checkSandbox(host, 80), { ok: true, adresse: "127.0.0.1" }, host);
  for (const host of [
    "10.0.0.1",
    "::ffff:10.0.0.1",
    "2001:db8::1",
    "example.org",
    "localhost.example.org",
    "notlocalhost",
  ])
    assert.deepEqual(await checkSandbox(host, 443), { ok: true, upstream: true }, host);
});

test("messageRefus: the reason and the address", () => {
  assert.match(refusalMessage("http://x/", "reason"), /browser policy: reason\. URL: http:\/\/x\//);
});
