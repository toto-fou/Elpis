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

import { userContext, createConnector } from "../../src/git/connectors";
import { setForbiddenAddresses } from "../../src/git/guard";
import { openPrForHost } from "../../src/git/pr";

/** What the fake forge answers to the creation call (the listing of open pull requests answers `[]`). */
interface Reply {
  readonly status: number;
  readonly type?: string;
  readonly body: string;
  /** What the repository says of its pull requests. */
  readonly pullRequests?: boolean;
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
      error: "HTTP 422: Unprocessable Entity (Validation Failed)",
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
      error: "unexpected reply: not the API of this type of service",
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
      error: "unexpected reply: not the API of this type of service",
      status: 200,
      api_response: "just text",
    },
  ],
  [
    "success status with a page that is not JSON",
    { status: 200, type: "text/html", body: "<html>login</html>" },
    {
      outcome: "failed",
      error_code: "gitea_api_error",
      error: "HTTP 200: the reply is not JSON (a sign-in page, or a wrong API address)",
      status: 200,
      api_response: "<html>login</html>",
    },
  ],
  [
    "success status with JSON null",
    { status: 200, type: "application/json", body: "null" },
    {
      outcome: "failed",
      error_code: "gitea_api_error",
      error: "unexpected reply: not the API of this type of service",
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
    "created pull request with neither an address nor a number",
    { status: 201, type: "application/json", body: '{"html_url":5,"number":"x"}' },
    {
      outcome: "failed",
      error_code: "gitea_api_error",
      error: "unexpected reply: not the API of this type of service",
      status: 201,
    },
  ],
  [
    "repository not found, or not shown to this account",
    { status: 404, type: "text/plain", body: "nf" },
    { outcome: "failed", error_code: "gitea_api_error", error: "HTTP 404: Not Found", status: 404 },
  ],
  [
    "pull requests disabled on the repository",
    { status: 404, type: "text/plain", body: "nf", pullRequests: false },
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
      error: "Connection closed by the server: no response received",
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
  const asked: string[] = [];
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
    setForbiddenAddresses(() => false);
    srv = createServer((req, res) => {
      req.resume();
      asked.push(`${req.method ?? ""} ${req.url ?? ""}`);
      req.on("end", () => {
        if (req.method === "GET") {
          res.writeHead(200, { "content-type": "application/json" });
          const repo = JSON.stringify({ has_pull_requests: reply.pullRequests ?? true });
          res.end(req.url === "/api/v1/repos/o/r" ? repo : "[]");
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
    setForbiddenAddresses(null);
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
    const result = await openPrForHost(t.base, uid, demande, { context: userContext(acteur) });
    expect(result).toMatchObject(expected);
    expect(JSON.stringify(result)).not.toContain("tok-pr");
  });

  it.each([
    [
      "gitlab",
      "gitlab",
      "gitlab/api/v4",
      "gitlab/team/sub/app.git",
      "/gitlab/api/v4/projects/team%2Fsub%2Fapp/merge_requests",
      "/gitlab/team/sub/app/-/compare/main...agent/x",
    ],
    [
      "bitbucket-server",
      "bb",
      "bb/rest/api/1.0",
      "bb/scm/team/app.git",
      "/bb/rest/api/1.0/projects/team/repos/app/pull-requests",
      "/bb/projects/team/repos/app/compare/commits",
    ],
  ])(
    "%s in a folder of its server: its API and its comparison page are in that folder, the repository is named without it",
    async (type, path, api, remote, api_path, page) => {
      const fields = { token: "tok-pr", username: "bob", path, apiBase: `http://${host}/${api}` };
      await createConnector(t.base, uid, type, host, fields, acteur);
      reply = { status: 500, type: "text/plain", body: "" };
      asked.length = 0;
      const demande = {
        remote_url: `http://${host}/${remote}`,
        head: "agent/x",
        base: "main",
        title: "T",
        body: "B",
        draft: false,
      };
      const result = await openPrForHost(t.base, uid, demande, { context: userContext(acteur) });
      expect(asked.map((a) => a.split("?")[0])).toEqual([`GET ${api_path}`, `POST ${api_path}`]);
      expect(result).toMatchObject({ outcome: "failed", status: 500 });
      expect(String(result["fallback_url"]).split("?")[0]).toBe(`http://${host}${page}`);
    },
  );
});
