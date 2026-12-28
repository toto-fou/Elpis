// SPDX-License-Identifier: MIT
/** apps/frontend/test/web-preview/addresses.test.ts — addresses of a previewed application: every way to name its own server goes under the view, everything else is left as it is. */
import { describe, expect, it } from "vitest";

import { addressesOf } from "../../src/features/web-preview/addresses";

const ELPIS = new URL("https://elpis.lan");
const VIEW = "https://elpis.lan/webview/ID";
const a = addressesOf({ base: "/webview/ID", port: 5173 }, ELPIS, () => "https://elpis.lan/shop/cart?a=1");

describe("to the view", () => {
  it.each([
    ["/api/x?y#z", `${VIEW}/api/x?y#z`],
    ["item", `${VIEW}/shop/item`],
    ["../up", `${VIEW}/up`],
    ["?b=2", `${VIEW}/shop/cart?b=2`],
    ["https://elpis.lan/api/settings", `${VIEW}/api/settings`],
    ["//elpis.lan/x", `${VIEW}/x`],
    ["http://localhost:5173/x", `${VIEW}/x`],
    ["http://127.0.0.1:5173/x", `${VIEW}/x`],
    ["ws://localhost:5173/hmr", "wss://elpis.lan/webview/ID/hmr"],
    ["wss://elpis.lan/hmr", "wss://elpis.lan/webview/ID/hmr"],
    // Nothing gets out of the view by going up.
    ["/webview/ID/../../api/settings", `${VIEW}/api/settings`],
    ["/webview/IDx/a", `${VIEW}/webview/IDx/a`],
  ])("%s", (address, expected) => expect(a.toView(address)).toBe(expected));

  it("an address already under the view stays there", () => {
    expect(a.toView(`${VIEW}/x`)).toBe(`${VIEW}/x`);
    expect(a.toView("next", `${VIEW}/shop/`)).toBe(`${VIEW}/shop/next`);
  });

  it.each([
    "http://localhost:3000/",
    "https://example.org/x",
    "data:text/plain,x",
    "blob:https://elpis.lan/1",
    "mailto:a@b.c",
    "javascript:void 0",
    "http://[",
  ])("left as it is: %s", (address) => expect(a.toView(address)).toBe(address));
});

it("back to what the application wrote", () => {
  expect(a.toServer(`${VIEW}/shop?x`)).toBe("https://elpis.lan/shop?x");
  expect(a.toServer("https://example.org/webview/ID/")).toBe("https://example.org/webview/ID/");
});

it("style sheets and image lists", () => {
  const css = `@import "/a.css";b{x:url(/b.png) url("c.png") url('data:x,/y') url(#d) url(https://cdn.test/e)}`;
  expect(a.style(css)).toBe(
    `@import "${VIEW}/a.css";b{x:url(${VIEW}/b.png) url("${VIEW}/shop/c.png") url('data:x,/y') url(#d) url(https://cdn.test/e)}`,
  );
  expect(a.srcset("/a.png 1x, /img?w=1,2 2x,https://cdn.test/b.png 3x")).toBe(
    `${VIEW}/a.png 1x, ${VIEW}/img?w=1,2 2x,https://cdn.test/b.png 3x`,
  );
});

it("a server on the port 80, a worker told where its script is", () => {
  const plain = new URL("http://10.0.0.2:8001");
  const b = addressesOf(
    { base: "/webview/ID", port: 80 },
    plain,
    () => "http://10.0.0.2:8001/webview/ID/w/a.js",
  );
  expect(b.toView("http://localhost/x")).toBe("http://10.0.0.2:8001/webview/ID/x");
  expect(b.toView("./b.js")).toBe("http://10.0.0.2:8001/webview/ID/w/b.js");
  expect(b.toView("ws://localhost/x")).toBe("ws://10.0.0.2:8001/webview/ID/x");
  // The port of the server after the name the page is seen under.
  expect(b.toView("http://10.0.0.2/x")).toBe("http://10.0.0.2:8001/webview/ID/x");
  expect(b.toView("http://10.0.0.2:3000/x")).toBe("http://10.0.0.2:3000/x");
});
