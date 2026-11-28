// SPDX-License-Identifier: MIT
/** apps/core/test/git/http-location-bytes.test.ts — a redirect whose Location header holds non-ASCII bytes is followed with the bytes percent-encoded; a header can never carry a character the encoder refuses. */
import { createServer } from "node:http";
import type { IncomingMessage, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { brancherAdressesInterdites } from "../../src/git/garde";
import { httpJson } from "../../src/git/http";

let srv: Server;
let port = 0;
const urls: string[] = [];

beforeAll(async () => {
  brancherAdressesInterdites(() => false);
  srv = createServer((req: IncomingMessage, res) => {
    urls.push(req.url ?? "");
    if (req.url === "/depart") {
      res.writeHead(302, { location: `/fin/${Buffer.from("€é").toString("latin1")}` });
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end('{"ok": 1}');
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", () => ok()));
  port = (srv.address() as AddressInfo).port;
});

afterAll(async () => {
  brancherAdressesInterdites(null);
  await new Promise<void>((ok) => srv.close(() => ok()));
});

describe("redirect with non-ASCII bytes in Location", () => {
  it("is followed, each byte percent-encoded, and answers the final reply", async () => {
    const r = await httpJson(`http://127.0.0.1:${port}/depart`, { ssrfAllowHosts: [`127.0.0.1:${port}`] });
    expect(r).toMatchObject({ ok: true, status: 200 });
    expect(urls).toEqual(["/depart", "/fin/%E2%82%AC%C3%A9"]);
  });
});
