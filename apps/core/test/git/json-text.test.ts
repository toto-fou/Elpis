// SPDX-License-Identifier: MIT
/** apps/core/test/git/json-text.test.ts — JSON the git API client sends and reads back, per reply form, compared on parsed values. */
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { brancherAdressesInterdites } from "../../src/git/garde";
import { httpJson } from "../../src/git/http";

const BOM = String.fromCodePoint(0xfeff);

describe("git API client JSON (fake server on the loopback, allowed here only)", () => {
  let srv: Server;
  let port = 0;
  const received: string[] = [];
  const replies = new Map<string, Buffer>();
  beforeAll(async () => {
    brancherAdressesInterdites(() => false);
    srv = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        received.push(Buffer.concat(chunks).toString("utf8"));
        res.writeHead(200, { "content-type": "application/json" });
        res.end(replies.get(req.url ?? "") ?? Buffer.alloc(0));
      });
    });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", () => ok()));
    port = (srv.address() as AddressInfo).port;
  });
  afterAll(async () => {
    brancherAdressesInterdites(null);
    await new Promise((ok) => srv.close(ok));
  });
  const call = (path: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> =>
    httpJson(`http://127.0.0.1:${port}${path}`, {
      ...(body === undefined ? {} : { method: "POST", body }),
      ssrfAllowHosts: [`127.0.0.1:${port}`],
    });

  it("reply body: form → value", async () => {
    const forms: [string, string | Buffer, unknown][] = [
      ["empty", "", {}],
      [
        "object",
        '{"number": 12, "html_url": "https://h/pr/12", "title": "Été 日本"}',
        { number: 12, html_url: "https://h/pr/12", title: "Été 日本" },
      ],
      ["whole-number float", '{"score": 1.0}', { score: 1 }],
      ["not JSON", "<html>oops</html>", { _raw: "<html>oops</html>" }],
      [
        "byte order mark",
        Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("{}")]),
        { _raw: `${BOM}{}` },
      ],
    ];
    const got: unknown[] = [];
    for (const [name, reply] of forms) {
      replies.set(`/${name.replace(/ /g, "-")}`, typeof reply === "string" ? Buffer.from(reply) : reply);
      const r = await call(`/${name.replace(/ /g, "-")}`);
      const body = r["body"] as Record<string, unknown>;
      got.push([name, r["ok"], typeof body["score"] === "object" ? { score: Number(body["score"]) } : body]);
    }
    expect(got).toEqual(forms.map(([name, , value]) => [name, true, value]));
  });

  it("an integer beyond 2^53 in a reply reads as the nearest number", async () => {
    replies.set("/big", Buffer.from('{"id": 12345678901234567890}'));
    expect((await call("/big"))["body"]).toEqual({ id: 12345678901234567000 });
  });

  it("request body: compact JSON, non-ASCII as is", async () => {
    received.length = 0;
    const body = { title: "Correctif — été", head: "fix", base: "main", draft: false, body: "日本" };
    await call("/post", body);
    expect(received.map((t) => JSON.parse(t) as unknown)).toEqual([body]);
    expect(received[0]).toBe(
      '{"title":"Correctif — été","head":"fix","base":"main","draft":false,"body":"日本"}',
    );
  });
});
