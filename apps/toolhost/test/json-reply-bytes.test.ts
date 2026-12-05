// SPDX-License-Identifier: MIT
/** apps/toolhost/test/json-reply-bytes.test.ts — the bytes of the host's JSON replies: compact, non-ASCII as is, a bigint as its digits, NaN and ±Infinity as `null`. */
import { DecimalJson } from "@elpis/common";
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";

import { reponseJson } from "../src/socle";

const app = Fastify();
app.get("/reply", (_requete, reponse) =>
  reponseJson(reponse, {
    text: "été\u{1f600}",
    big: 2n ** 70n,
    small: 0.00001,
    huge: 1e21,
    whole: new DecimalJson(2),
    lost: [NaN, Infinity, -Infinity, new DecimalJson(NaN)],
    lone: "a\ud800",
  }),
);

afterAll(async () => {
  await app.close();
});

describe("reponseJson", () => {
  it("writes the value as JSON.stringify does, a bigint as its digits, with no charset", async () => {
    const r = await app.inject({ method: "GET", url: "/reply" });
    expect([r.statusCode, r.headers["content-type"]]).toEqual([200, "application/json"]);
    expect(r.body).toBe(
      '{"text":"été\u{1f600}","big":1180591620717411303424,"small":0.00001,"huge":1e+21,"whole":2.0,' +
        '"lost":[null,null,null,null],"lone":"a\\ud800"}',
    );
  });
});
