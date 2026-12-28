// SPDX-License-Identifier: MIT
/** apps/core/test/web-preview/cookies.test.ts — cookies of a previewed application: kept as a browser would, never shown to the page when they are HttpOnly, bounded. */
import { expect, it } from "vitest";

import { CookieJar } from "../../src/web-preview/cookies";

it("path, order and end as in a browser", () => {
  const jar = new CookieJar();
  jar.set("a=1; Path=/", "/", false, 0);
  jar.set("b=x=y; Path=/admin; Max-Age=10", "/", false, 0);
  jar.set("c=3", "/admin/login", false, 0);
  jar.set("d=4; Path=elsewhere; Expires=Thu, 01 Jan 1970 00:00:05 GMT", "/", false, 0);
  expect(jar.get("/", false, 1)).toBe("a=1; d=4");
  expect(jar.get("/admin", false, 1)).toBe("b=x=y; c=3; a=1; d=4");
  expect(jar.get("/administration", false, 6000)).toBe("a=1");
  expect(jar.get("/admin/x", false, 10_001)).toBe("c=3; a=1");
  jar.set("a=; Path=/; Max-Age=0", "/", false, 1);
  expect(jar.get("/", false, 2)).toBe("d=4");
});

it("the page neither reads nor replaces an HttpOnly cookie, nor makes one", () => {
  const jar = new CookieJar();
  jar.set("sid=secret; Path=/; HttpOnly", "/");
  jar.set("sid=mine; Path=/", "/", true);
  jar.set("other=1; HttpOnly", "/", true);
  jar.set("seen=1", "/", true);
  expect(jar.get("/", true)).toBe("seen=1");
  expect(jar.get("/")).toBe("sid=secret; seen=1");
});

it("nothing that a header cannot carry; a bounded size and number, the latest kept", () => {
  const jar = new CookieJar();
  for (const line of ["", "=x", "alone", "a=1\r\nX-Evil: 1", `c=${"x".repeat(4096)}`]) jar.set(line, "/");
  expect(jar.get("/")).toBe("");
  for (let i = 0; i < 8; i++) jar.set(`k${i}=${"x".repeat(4000)}`, "/");
  expect(
    jar
      .get("/")
      .split("; ")
      .map((c) => c.slice(0, 2)),
  ).toEqual(["k5", "k6", "k7"]);
  for (let i = 0; i < 1000; i++) jar.set(`n${i}=`, "/");
  const names = jar.get("/").split("; ");
  expect([names.length, names.at(-1)]).toEqual([180, "n999="]);
});
