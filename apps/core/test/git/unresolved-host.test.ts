// SPDX-License-Identifier: MIT
/** apps/core/test/git/unresolved-host.test.ts — test and repos of a connector whose registered host does not resolve: `blocked: unresolvable_host` refusal, no request to the API. */
import { randomBytes } from "node:crypto";

import { createUser } from "@elpis/auth";
import { HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configurerCoffre } from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createGitFamily } from "../../src/git/routes";
import { appTest } from "../aides";

describe("git connector whose host does not resolve", () => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  const resolved: string[] = [];
  const calls: string[] = [];
  let result: () => Promise<string[]> = () =>
    Promise.reject(Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }));

  beforeAll(async () => {
    configurerCoffre({
      cleEnv: randomBytes(32).toString("base64"),
      systeme: "/nonexistent/vault.key",
      repli: "/nonexistent/.vault.key",
    });
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    await createUser(t.base, "alice", "mdp-alice", { isAdmin: 0 });
    app = await appTest({
      familles: [
        createGitFamily({
          base: t.base,
          resoudre: (host) => {
            resolved.push(host);
            return result();
          },
          http: (url): Promise<Dict> => {
            calls.push(url);
            return Promise.resolve({ ok: true, status: 200, body: {} });
          },
          audit: () => undefined,
        }),
      ],
      gardes: {
        session: (req) => {
          if (req.headers["x-uid"] === undefined) throw new HttpError(401, "not logged in");
          req.utilisateur = { id: Number(req.headers["x-uid"]), username: null };
        },
      },
    });
  });

  afterAll(async () => {
    await app.close();
    await t.fermer();
  });

  it("/test and /repos: `blocked: unresolvable_host`, no request to the API; once resolved, the request goes out", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/git/connectors",
      headers: { "x-uid": "1" },
      payload: {
        provider_type: "gitea",
        host: "git.exemple.invalid",
        token: "jeton",
        username: "alice",
        api_base: "https://git.exemple.invalid/api/v1",
      },
    });
    const id = (created.json() as { id: number }).id;
    const attempt = await app.inject({
      method: "POST",
      url: `/api/git/connectors/${id}/test`,
      headers: { "x-uid": "1" },
    });
    expect([attempt.statusCode, attempt.body]).toEqual([
      200,
      '{"ok":false,"error":"blocked: unresolvable_host"}',
    ]);
    for (const q of ["", "?q=canari"]) {
      const repos = await app.inject({
        method: "GET",
        url: `/api/git/connectors/${id}/repos${q}`,
        headers: { "x-uid": "1" },
      });
      expect([repos.statusCode, repos.body]).toEqual([
        200,
        '{"ok":false,"error":"blocked: unresolvable_host","repos":[]}',
      ]);
    }
    result = () => Promise.resolve([]);
    const empty = await app.inject({
      method: "POST",
      url: `/api/git/connectors/${id}/test`,
      headers: { "x-uid": "1" },
    });
    expect(empty.body).toBe('{"ok":false,"error":"blocked: unresolvable_host"}');
    expect([resolved, calls]).toEqual([Array(4).fill("git.exemple.invalid"), []]);
    result = () => Promise.resolve(["10.0.0.7"]);
    const resolvedReply = await app.inject({
      method: "POST",
      url: `/api/git/connectors/${id}/test`,
      headers: { "x-uid": "1" },
    });
    expect([resolvedReply.statusCode, calls]).toEqual([200, ["https://git.exemple.invalid/api/v1/user"]]);
  });
});
