// SPDX-License-Identifier: MIT
/** apps/core/test/git/routes.test.ts — `/api/git/connectors*` rejouées sur des vecteurs figés avec un faux serveur d'API (boucle locale permise ici seulement) : redirections, SSRF, erreurs, audit, lignes en base (jetons dans le coffre). */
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

import { creerFamilleGit } from "../../src/git/routes";
import { brancherAdressesInterdites } from "../../src/git/garde";
import { COLONNES_SECRET, dechiffrerLigne } from "../../src/secrets/stockage";
import type { LigneSecret } from "../../src/secrets/stockage";
import { appTest } from "../aides";

type Regle = "auth" | [number, string, Record<string, string>, string];
const TEXTE = readFileSync(new URL("../vecteurs/git-routes.json", import.meta.url), "utf-8");
const V = JSON.parse(TEXTE) as {
  serveur: Record<string, Regle>;
  bon: string;
  ids: Record<string, number>;
  reponses: { statut: number; corps: string; audits: Record<string, unknown>[] }[];
  lignes: Record<string, unknown>[];
};
const ETAPES = (JSON.parse(TEXTE) as { etapes: [string, string, string, unknown][] }).etapes;
const MOTEURS = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
/** Changing the host (64) or the type (66) without entering a token erases the stored token; entered again after step 64, it is kept. */
const ETAPE_HOTE_SANS_JETON = 64;
const ETAPE_TYPE_SANS_JETON = 66;
function fauxServeur(): Promise<Server> {
  const srv = createServer((req, res) => {
    let regle = V.serveur[req.url ?? ""];
    if (regle === "auth")
      regle =
        req.headers.authorization === V.bon
          ? [200, "OK", {}, JSON.stringify({ login: "bob", n: 1.5 })]
          : [401, "Unauthorized", {}, '{"message": "bad credentials"}'];
    const [statut, raison, entetes, corps] = regle ?? [404, "Not Found", {}, "inconnu"];
    const octets = Buffer.from(corps, "utf-8");
    res.writeHead(statut, raison, { ...entetes, "content-length": String(octets.length) });
    res.end(octets);
  });
  return new Promise((ok) => srv.listen(0, "127.0.0.1", () => ok(srv)));
}

describe.each(MOTEURS)("/api/git/connectors (%s)", (moteur) => {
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
    t = ouvrirBaseDeTest(moteur);
    await initialiserBase(t.base);
    for (const nom of ["alice", "bob"]) await createUser(t.base, nom, `mdp-${nom}`, { isAdmin: 0 });
    brancherAdressesInterdites(() => false);
    srv = await fauxServeur();
    port = String((srv.address() as AddressInfo).port);
    app = await appTest({
      familles: [
        creerFamilleGit({
          base: t.base,
          auditer: (e) =>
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
    brancherAdressesInterdites(null);
    vi.useRealTimers();
    await app.close();
    await new Promise((ok) => srv.close(ok));
    await t.fermer();
  });

  it("rejoue les étapes : mêmes réponses au texte près, mêmes audits, mêmes lignes (vecteurs)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const crees: number[] = [];
    const versPython = (s: string): string => s.replaceAll(port, "<PORT>");
    for (const [i, [nom, methode, cheminBrut, corps]] of ETAPES.entries()) {
      vi.setSystemTime((1_800_000_000.5 + 10 * i) * 1000);
      let chemin = cheminBrut;
      for (let k = crees.length - 1; k >= 0; k--) chemin = chemin.replaceAll(`{c${k}}`, String(crees[k]));
      const entetes: Record<string, string> = { "x-uid": String(V.ids[nom]) };
      let charge: string | undefined;
      if (typeof corps === "string" && corps.startsWith("<<")) charge = corps.slice(2, -2);
      else if (corps !== null && corps !== undefined)
        charge = JSON.stringify(corps).replaceAll("<PORT>", port);
      if (charge !== undefined) entetes["content-type"] = "application/json";
      let avant = audits.length;
      let r = await app.inject({
        method: methode as "GET" | "POST" | "PUT" | "DELETE",
        url: chemin,
        headers: entetes,
        payload: charge,
      });
      if (i === ETAPE_HOTE_SANS_JETON || i === ETAPE_TYPE_SANS_JETON) {
        const id = Number(chemin.split("/").at(-1));
        expect(
          await t.base.get("SELECT secret_id, token_enc FROM git_connectors WHERE id = ?", [id]),
          `étape ${i} (écart voulu : jeton effacé)`,
        ).toEqual({ secret_id: null, token_enc: "" });
      }
      if (i === ETAPE_HOTE_SANS_JETON) {
        avant = audits.length;
        r = await app.inject({
          method: "PUT",
          url: chemin,
          headers: { ...entetes, "content-type": "application/json" },
          payload: JSON.stringify({ token: "mauvais" }),
        });
      }
      if (methode === "POST" && chemin === "/api/git/connectors" && r.statusCode === 200)
        crees.push((r.json() as { id: number }).id);
      const obtenu = {
        statut: r.statusCode,
        corps: versPython(r.body),
        audits: JSON.parse(versPython(JSON.stringify(audits.slice(avant)))) as unknown,
      };
      expect(obtenu, `étape ${i} ${methode} ${chemin}`).toEqual(V.reponses[i]);
    }
    const lignes = await t.base.all<Record<string, unknown>>(
      "SELECT id, owner_user_id, provider_type, host, api_base, label, username, token_enc, token_scheme, " +
        "CASE WHEN last_used IS NULL THEN 0 ELSE 1 END AS utilise, secret_id FROM git_connectors ORDER BY id",
    );
    const relues = [];
    for (const { secret_id: sid, ...l } of lignes) {
      const s = await t.base.get<LigneSecret & Record<string, unknown>>(
        `SELECT ${COLONNES_SECRET} FROM vault_secrets WHERE id = ?`,
        [Number(sid)],
      );
      relues.push({ ...l, secret_id: sid, token: s ? dechiffrerLigne(s) : null });
    }
    const obtenues = JSON.parse(versPython(JSON.stringify(relues))) as unknown;
    expect(obtenues).toEqual(V.lignes);
  });
});
