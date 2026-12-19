// SPDX-License-Identifier: MIT
/** apps/core/test/git/routes.test.ts — `/api/git/connectors*` replayed on frozen vectors with a fake API server (loopback allowed here only): redirections, SSRF, errors, audit, database rows (tokens in the vault). */
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";

import { createUser } from "@elpis/auth";
import { HttpError } from "@elpis/common";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configurerCoffre } from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createGitFamily } from "../../src/git/routes";
import { setForbiddenAddresses } from "../../src/git/guard";
import { COLONNES_SECRET, dechiffrerLigne } from "../../src/secrets/stockage";
import type { LigneSecret } from "../../src/secrets/stockage";
import { appTest } from "../aides";

type Rule = "auth" | [number, string, Record<string, string>, string];
const TEXT = readFileSync(new URL("../vecteurs/git-routes.json", import.meta.url), "utf-8");
const V = JSON.parse(TEXT) as {
  serveur: Record<string, Rule>;
  bon: string;
  ids: Record<string, number>;
  reponses: { statut: number; corps: string; audits: Record<string, unknown>[] }[];
  lignes: Record<string, unknown>[];
};
const STEPS = (JSON.parse(TEXT) as { etapes: [string, string, string, unknown][] }).etapes;
const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
function fakeServer(): Promise<Server> {
  const srv = createServer((req, res) => {
    let rule = V.serveur[req.url ?? ""];
    if (rule === "auth")
      rule =
        req.headers.authorization === V.bon
          ? [200, "OK", {}, JSON.stringify({ login: "bob", n: 1.5 })]
          : [401, "Unauthorized", {}, '{"message": "bad credentials"}'];
    const [status, reason, headers, body] = rule ?? [404, "Not Found", {}, "inconnu"];
    const bytes = Buffer.from(body, "utf-8");
    res.writeHead(status, reason, { ...headers, "content-length": String(bytes.length) });
    res.end(bytes);
  });
  return new Promise((ok) => srv.listen(0, "127.0.0.1", () => ok(srv)));
}

describe.each(ENGINES)("/api/git/connectors (%s)", (engine) => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  let srv: Server;
  let port = "";
  const audits: Record<string, unknown>[] = [];

  beforeAll(async () => {
    configurerCoffre({
      cleEnv: randomBytes(32).toString("base64"),
      systeme: "/nonexistent/vault.key",
      repli: "/nonexistent/.vault.key",
    });
    t = ouvrirBaseDeTest(engine);
    await initialiserBase(t.base);
    for (const name of ["alice", "bob"]) await createUser(t.base, name, `mdp-${name}`, { isAdmin: 0 });
    setForbiddenAddresses(() => false);
    srv = await fakeServer();
    port = String((srv.address() as AddressInfo).port);
    app = await appTest({
      familles: [
        createGitFamily({
          base: t.base,
          audit: (e) =>
            audits.push({ user_id: e.userId, username: e.username, action: e.action, details: e.details }),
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
    setForbiddenAddresses(null);
    vi.useRealTimers();
    await app.close();
    await new Promise((ok) => srv.close(ok));
    await t.fermer();
  });

  it("replays the steps: same replies to the letter, same audits, same rows (vectors)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const created: number[] = [];
    const maskPort = (s: string): string => s.replaceAll(port, "<PORT>");
    for (const [i, [name, method, rawPath, body]] of STEPS.entries()) {
      vi.setSystemTime((1_800_000_000.5 + 10 * i) * 1000);
      let path = rawPath;
      for (let k = created.length - 1; k >= 0; k--) path = path.replaceAll(`{c${k}}`, String(created[k]));
      const headers: Record<string, string> = { "x-uid": String(V.ids[name]) };
      let payloadText: string | undefined;
      if (typeof body === "string" && body.startsWith("<<")) payloadText = body.slice(2, -2);
      else if (body !== null && body !== undefined)
        payloadText = JSON.stringify(body).replaceAll("<PORT>", port);
      if (payloadText !== undefined) headers["content-type"] = "application/json";
      const before = audits.length;
      const r = await app.inject({
        method: method as "GET" | "POST" | "PUT" | "DELETE",
        url: path,
        headers: headers,
        payload: payloadText,
      });
      if (method === "POST" && path === "/api/git/connectors" && r.statusCode === 200)
        created.push((r.json() as { id: number }).id);
      const actual = {
        statut: r.statusCode,
        corps: maskPort(r.body),
        audits: JSON.parse(maskPort(JSON.stringify(audits.slice(before)))) as unknown,
      };
      expect(actual, `étape ${i} ${method} ${path}`).toEqual(V.reponses[i]);
    }
    const rows = await t.base.all<Record<string, unknown>>(
      "SELECT id, owner_user_id, provider_type, host, api_base, label, username, token_enc, token_scheme, " +
        "CASE WHEN last_used IS NULL THEN 0 ELSE 1 END AS utilise, secret_id FROM git_connectors ORDER BY id",
    );
    const reread = [];
    for (const { secret_id: sid, ...l } of rows) {
      const s = await t.base.get<LigneSecret & Record<string, unknown>>(
        `SELECT ${COLONNES_SECRET} FROM vault_secrets WHERE id = ?`,
        [Number(sid)],
      );
      reread.push({ ...l, secret_id: sid, token: s ? dechiffrerLigne(s) : null });
    }
    const actualRows = JSON.parse(maskPort(JSON.stringify(reread))) as unknown;
    expect(actualRows).toEqual(V.lignes);
  });
});
