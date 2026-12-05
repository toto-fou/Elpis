// SPDX-License-Identifier: MIT
/** apps/core/test/routage.test.ts — apps main et admin composées, réponses rejouées sur des vecteurs figés (une barre finale ou une autre méthode donnent un 404). */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { connect } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import type { DependancesAuth, DependancesJetons } from "@elpis/auth";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { composer } from "../src/composition";
import type { ModeApp } from "../src/mode";
import { appTest, journalMuet } from "./aides";

interface Reponse {
  statut: number;
  location?: string;
  allow?: string;
  json?: unknown;
}

interface Mesure extends Reponse {
  id: string;
  methode: string;
  cible: string;
  entetes: Record<string, string>;
}

const V = JSON.parse(
  readFileSync(new URL("./vecteurs/http_routage.json", import.meta.url), "utf8"),
) as Record<ModeApp, Mesure[]>;

/** Ligne de requête envoyée octet pour octet . */
function requeteBrute(port: number, m: Mesure): Promise<Reponse> {
  return new Promise((resoudre, rejeter) => {
    const socket = connect(port, "127.0.0.1");
    const morceaux: Buffer[] = [];
    socket.on("data", (x: Buffer) => morceaux.push(x));
    socket.on("error", rejeter);
    socket.on("end", () => {
      const tout = Buffer.concat(morceaux);
      const fin = tout.indexOf("\r\n\r\n");
      const [ligne = "", ...lignes] = tout.subarray(0, fin).toString("latin1").split("\r\n");
      const h = new Map(
        lignes.map((l) => [l.slice(0, l.indexOf(":")).toLowerCase(), l.slice(l.indexOf(":") + 1).trim()]),
      );
      const r: Reponse = { statut: Number(ligne.split(" ")[1]) };
      for (const nom of ["location", "allow"] as const) {
        const v = h.get(nom);
        if (v !== undefined) r[nom] = v;
      }
      if (r.statut >= 300 && h.get("content-type")?.startsWith("application/json") && m.methode !== "HEAD")
        r.json = JSON.parse(tout.subarray(fin + 4).toString("utf8"));
      resoudre(r);
    });
    const entetes = { Host: "t", ...m.entetes };
    const lignes = Object.entries(entetes)
      .map(([k, v]) => `${k}: ${v}\r\n`)
      .join("");
    socket.write(
      Buffer.from(
        `${m.methode} ${m.cible} HTTP/1.1\r\n${lignes}Connection: close\r\nContent-Length: 0\r\n\r\n`,
        "latin1",
      ),
    );
  });
}

let t: BaseDeTest;
let dossier: string;
const manifesteAvant = process.env["APP_MCP_MANIFEST"];
const apps: Partial<Record<ModeApp, { app: FastifyInstance; port: number }>> = {};

beforeAll(async () => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-routage-"));
  process.env["APP_MCP_MANIFEST"] = join(dossier, "absent.json");
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  const dep: DependancesAuth & DependancesJetons = {
    base: t.base,
    config: () => ({}),
    attributsCookie: () => ({
      cookie_name: "mcpwebui_session",
      same_site: "lax",
      https_only: false,
      max_age: 86400,
    }),
    secret: () => "secret-de-test",
    jetonService: () => "",
    revoquerOauth: async () => 0,
    maintenant: () => 1_791_331_200,
  };
  for (const mode of ["main", "admin"] as const) {
    const c = await composer(mode, t.base, journalMuet, dep, dossier);
    const app = await appTest({ ...c, mode });
    await app.listen({ port: 0, host: "127.0.0.1" });
    apps[mode] = { app, port: (app.server.address() as AddressInfo).port };
  }
});

afterAll(async () => {
  for (const a of Object.values(apps)) await a.app.close();
  await t.fermer();
  if (manifesteAvant === undefined) delete process.env["APP_MCP_MANIFEST"];
  else process.env["APP_MCP_MANIFEST"] = manifesteAvant;
  rmSync(dossier, { recursive: true, force: true });
});

describe("routage : apps main et admin", () => {
  it.each(["main", "admin"] as const)("%s : statut, Location, Allow et corps", async (mode) => {
    const { port } = apps[mode] as { port: number };
    const ecarts: unknown[] = [];
    for (const m of V[mode]) {
      const { id, methode: _m, cible: _c, entetes: _e, ...attendu } = m;
      const obtenu = await requeteBrute(port, m);
      if (!isDeepStrictEqual(obtenu, attendu)) ecarts.push({ id, attendu, obtenu });
    }
    expect(ecarts).toEqual([]);
  });
});
