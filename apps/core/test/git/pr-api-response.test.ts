// SPDX-License-Identifier: MIT
/** apps/core/test/git/pr-api-response.test.ts — the pull request block served to the tool host: what a failed or odd reply of the forge becomes in the result (`error_code`, `status`, `api_response`, opened URL and number). */
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { createUser } from "@elpis/auth";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configurerCoffre } from "@elpis/security";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { contexteUtilisateur, createConnector } from "../../src/git/connecteurs";
import { brancherAdressesInterdites } from "../../src/git/garde";
import { ouvrirPrPourHote } from "../../src/git/pr";

/** What the fake forge answers to the creation call (the listing of open pull requests answers `[]`). */
interface Reply {
  readonly status: number;
  readonly type?: string;
  readonly body: string;
}

const LONG = "é".repeat(500);

/** Reply to the creation call → the picked fields of the result. */
const CASES: readonly (readonly [string, Reply, Record<string, unknown>])[] = [
  [
    "validation error with a JSON text body",
    { status: 422, type: "application/json", body: '{"message":"Validation Failed"}' },
    {
      outcome: "failed",
      error_code: "gitea_api_error",
      error: "HTTP 422: Unprocessable Entity",
      status: 422,
      api_response: '{"message":"Validation Failed"}',
    },
  ],
  [
    "server error with an HTML body",
    { status: 500, type: "text/html", body: "<html>boom</html>" },
    {
      outcome: "failed",
      error_code: "gitea_api_error",
      error: "HTTP 500: Internal Server Error",
      status: 500,
      api_response: "<html>boom</html>",
    },
  ],
  [
    "error with an empty body",
    { status: 500, type: "text/plain", body: "" },
    {
      outcome: "failed",
      error_code: "gitea_api_error",
      error: "HTTP 500: Internal Server Error",
      status: 500,
      api_response: "",
    },
  ],
  [
    "error with a long non-ASCII body (cut at 400 characters)",
    { status: 502, type: "text/plain", body: LONG },
    {
      outcome: "failed",
      error_code: "gitea_api_error",
      error: "HTTP 502: Bad Gateway",
      status: 502,
      api_response: "é".repeat(400),
    },
  ],
  [
    "success status with a JSON list (a body that is not text is not echoed)",
    { status: 200, type: "application/json", body: '[1,{"a":null}]' },
    {
      outcome: "failed",
      error_code: "gitea_api_error",
      error: "unknown",
      status: 200,
      api_response: "",
    },
  ],
  [
    "success status with a JSON text",
    { status: 200, type: "application/json", body: '"just text"' },
    {
      outcome: "failed",
      error_code: "gitea_api_error",
      error: "unknown",
      status: 200,
      api_response: "just text",
    },
  ],
  [
    "success status with a page that is not JSON",
    { status: 200, type: "text/html", body: "<html>login</html>" },
    { outcome: "opened", provider_type: "gitea", pr_url: null, pr_number: null, already_open: false },
  ],
  [
    "success status with JSON null",
    { status: 200, type: "application/json", body: "null" },
    {
      outcome: "failed",
      error_code: "gitea_api_error",
      error: "unknown",
      status: 200,
      api_response: "",
    },
  ],
  [
    "created pull request",
    { status: 201, type: "application/json", body: '{"html_url":"http://forge/o/r/pulls/4","number":4}' },
    {
      outcome: "opened",
      provider_type: "gitea",
      pr_url: "http://forge/o/r/pulls/4",
      pr_number: 4,
      already_open: false,
    },
  ],
  [
    "created pull request with odd field types",
    { status: 201, type: "application/json", body: '{"html_url":5,"number":"x"}' },
    { outcome: "opened", provider_type: "gitea", pr_url: null, pr_number: null, already_open: false },
  ],
  [
    "pull requests disabled on the repository",
    { status: 404, type: "text/plain", body: "nf" },
    {
      outcome: "failed",
      error_code: "pull_requests_disabled",
      status: 404,
      api_response: "",
    },
  ],
  [
    "answer closed without a reply",
    { status: 0, body: "" },
    {
      outcome: "failed",
      error_code: "gitea_api_error",
      error: "RemoteDisconnected: Remote end closed connection without response",
      status: 0,
      api_response: "",
    },
  ],
];

describe("pull request block: the forge's reply as the tool host receives it", () => {
  let t: BaseDeTest;
  let srv: Server;
  let uid = 0;
  let host = "";
  let reply: Reply = { status: 200, body: "" };
  const acteur = { userId: 0, username: "bob" };

  beforeAll(async () => {
    configurerCoffre({
      cleEnv: randomBytes(32).toString("base64"),
      systeme: "/nonexistent/vault.key",
      repli: "/nonexistent/.vault.key",
    });
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    uid = await createUser(t.base, "bob", "mdp-bob");
    acteur.userId = uid;
    brancherAdressesInterdites(() => false);
    srv = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        if (req.method === "GET") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end("[]");
        } else if (reply.status === 0) res.destroy();
        else {
          res.writeHead(reply.status, { "content-type": reply.type ?? "text/plain" });
          res.end(reply.body);
        }
      });
    });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", () => ok()));
    host = `127.0.0.1:${(srv.address() as AddressInfo).port}`;
    await createConnector(t.base, uid, "gitea", host, { token: "tok-pr", username: "bob" }, acteur);
  });

  afterAll(async () => {
    brancherAdressesInterdites(null);
    srv.closeAllConnections();
    await new Promise((ok) => srv.close(ok));
    await t.fermer();
  });

  it.each(CASES)("%s", async (_name, answer, expected) => {
    reply = answer;
    const demande = {
      remote_url: `http://${host}/o/r.git`,
      head: "agent/x",
      base: "main",
      title: "T",
      body: "B",
      draft: false,
    };
    const result = await ouvrirPrPourHote(t.base, uid, demande, { contexte: contexteUtilisateur(acteur) });
    expect(result).toMatchObject(expected);
    expect(JSON.stringify(result)).not.toContain("tok-pr");
  });
});
