// SPDX-License-Identifier: MIT
/** apps/core/test/web-preview/access.test.ts — web preview in the real core: who opens a view, who reaches it, and what a foreign page gets from the rest of Elpis. */
import { afterAll, beforeAll, expect, it } from "vitest";

import { ISOLATION } from "../../src/web-preview/headers";
import { creerCompte, demarrerCore } from "../contracts/aides";
import type { CoreDeTest } from "../contracts/aides";

let core: CoreDeTest;
let alice = "";
let bob = "";

beforeAll(async () => {
  core = await demarrerCore();
  for (const name of ["alice", "bob"]) await creerCompte(core.base, name, `password-of-${name}`);
  alice = await core.connecter("alice", "password-of-alice");
  bob = await core.connecter("bob", "password-of-bob");
});
afterAll(() => core.fermer());

const get = (url: string, headers: Record<string, string> = {}) =>
  core.app.inject({ method: "GET", url, headers });

async function openView(cookie: string): Promise<{ base: string; account: number }> {
  const r = await get("/webview?port=3000&path=/a%3Fb", { cookie, "sec-fetch-site": "none" });
  expect(r.statusCode).toBe(200);
  const view = /data-view="([^"]+)"/u.exec(r.body)?.[1]?.replaceAll("&quot;", '"') ?? "";
  return JSON.parse(view) as { base: string; account: number };
}

it("a view is opened by the person alone: with a session, never from another site", async () => {
  const view = await openView(alice);
  expect(view).toMatchObject({ port: 3000, path: "/a?b", isRestricted: true });
  expect(view.base).toMatch(/^\/webview\/[\w-]{43}$/u);
  expect((await openView(alice)).base).not.toBe(view.base);
  // Refused before the language of the request is set: read from its cookie all the same.
  const left = await get("/webview?port=3000", { cookie: "elpis_lang=en" });
  expect([left.statusCode, left.headers["content-type"]]).toEqual([401, "text/html; charset=utf-8"]);
  expect(left.body).toContain('<html lang="en">');
  const elsewhere = { cookie: alice, "sec-fetch-site": "cross-site" };
  const refused = async (dest: string) =>
    (await get("/webview?port=3000", { ...elsewhere, "sec-fetch-dest": dest })).statusCode;
  expect([await refused("document"), await refused("iframe")]).toEqual([403, 401]);
  for (const port of ["0", "65536", "x"])
    expect((await get(`/webview?port=${port}`, { cookie: alice })).statusCode).toBe(422);
});

it("the page around it frames this view alone, and is never kept nor framed by another site", async () => {
  const r = await get("/webview?port=3000", { cookie: alice, host: "elpis.lan" });
  const base = /webview\/[\w-]{43}/u.exec(r.body)?.[0] ?? "";
  expect(r.headers).toMatchObject({ "cache-control": "no-store", "referrer-policy": "no-referrer" });
  const policy = String(r.headers["content-security-policy"]);
  expect(policy).toContain(`frame-src http://elpis.lan/${base}/ https://elpis.lan/${base}/;`);
  expect(policy).toContain("default-src 'none'; script-src 'self';");
  expect(policy).toContain("frame-ancestors 'self'");
  // The same rights as the reply of the server, written once more in the page.
  expect(r.body).toContain(`<iframe ${ISOLATION.replace("sandbox ", 'sandbox="')}"`);
});

it("a session that Elpis refuses ends its view as soon as the frame around it asks", async () => {
  const check = async (base: string, cookie: string) => {
    const headers = { cookie, "sec-fetch-site": "same-origin" };
    return (await core.app.inject({ method: "HEAD", url: base, headers })).statusCode;
  };
  const mine = await core.connecter("alice", "password-of-alice");
  const { base } = await openView(mine);
  expect([await check(base, mine), await check(base, bob), await check(base, mine)]).toEqual([204, 404, 204]);
  await core.app.inject({ method: "POST", url: "/api/logout-lite", headers: { cookie: mine } });
  expect([await check(base, mine), (await get(`${base}/`)).statusCode]).toEqual([404, 404]);
});

it("a view ends when the page around it is left: for its own session only", async () => {
  const { base } = await openView(alice);
  const leave = async (headers: Record<string, string>) =>
    (await core.app.inject({ method: "DELETE", url: base, headers })).statusCode;
  // As browsers say it for the frame around the view, and for the isolated page.
  expect(await leave({ cookie: bob, origin: "http://localhost" })).toBe(404);
  expect(await leave({ origin: "null", "sec-fetch-site": "cross-site" })).toBe(404);
  expect(await leave({ cookie: alice, origin: "http://localhost" })).toBe(204);
  expect(await leave({ cookie: alice, origin: "http://localhost" })).toBe(404);
});

it("the view of an account is nothing for another one", async () => {
  const { base } = await openView(alice);
  const frame = { "sec-fetch-dest": "iframe", "sec-fetch-site": "same-origin" };
  // The owner gets as far as the sandbox, which this test does not have.
  expect((await get(`${base}/`, { ...frame, cookie: alice })).statusCode).toBe(502);
  expect((await get(`${base}/`, { ...frame, cookie: bob })).statusCode).toBe(404);
  const tab = { "sec-fetch-dest": "document", "sec-fetch-site": "none" };
  expect((await get(`${base}/`, { ...tab, cookie: bob })).statusCode).toBe(404);
  expect((await get(`${base}/`, tab)).statusCode).toBe(404);
  expect((await get(`${base}/`, { ...tab, cookie: alice })).headers.location).toBe(
    "/webview?port=3000&path=%2F",
  );
});

it("a frame shows nothing of Elpis but what Elpis frames itself", async () => {
  const isShown = async (url: string, dest: string) =>
    !(await get(url, { cookie: alice, "sec-fetch-dest": dest })).body.includes("not shown in a frame");
  for (const dest of ["iframe", "frame", "embed", "object"])
    for (const url of ["/", "/api/settings", "/webviewer", "/static/x.js"])
      expect(await isShown(url, dest), url).toBe(false);
  for (const url of [
    "/webview?port=3000",
    "/apercu-code",
    "/api/sandbox/pv/x/index.html",
    "/api/sandbox/office/pdf/k/a.pdf",
  ])
    expect(await isShown(url, "iframe"), url).toBe(true);
  expect((await get("/api/settings", { cookie: alice, "sec-fetch-dest": "empty" })).statusCode).toBe(200);
});
