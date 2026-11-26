// SPDX-License-Identifier: MIT
/** apps/core/test/cli/corps-publics.test.ts — aucune route publique en écriture de main, d'admin ou de l'hôte d'outils ne lit son corps jusqu'au plafond global (100 Mio) avant de savoir qui appelle : limite propre (`corps`), ou bornée et nommée ici avec sa raison ; vérifié aussi en en-têtes seuls. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import { oublierConfigurationAudit } from "@elpis/security";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerAppToolhost } from "../../../toolhost/src/app";
import { composer as composerHote } from "../../../toolhost/src/composition";
import { configParDefaut } from "../../../toolhost/src/config";
import { composer } from "../../src/composition";
import { installerCrochetJournal } from "../../src/journal";
import { installerRelaisModeles } from "../../src/llm/cache-modeles";
import { installerDiffusion } from "../../src/llm/ports";
import { appTest, enTetesSeules, journalMuet } from "../aides";
import { dependancesAuth } from "./aides";

const ECRITURE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Routes publiques en écriture bornées hors de leur déclaration : famille (preParsing), jeton vérifié avant la lecture, ou corps jamais lu. */
const BORNEES_AILLEURS: Readonly<Record<string, string>> = {
  "POST /oauth/register": "famille oauth : 64 Kio",
  "POST /oauth/authorize": "famille oauth : 64 Kio",
  "POST /oauth/token": "famille oauth : 64 Kio",
  "POST /oauth/revoke": "famille oauth : 64 Kio",
  "POST /api/mcp-bridge": "famille pont-mcp : origine et jeton vérifiés avant la lecture",
  "POST /api/mcp-bridge/:family": "famille pont-mcp : origine et jeton vérifiés avant la lecture",
  "DELETE /api/mcp-bridge": "famille pont-mcp : corps ignoré, jamais lu",
  "DELETE /api/mcp-bridge/:family": "famille pont-mcp : corps ignoré, jamais lu",
  "POST /api/tools/:family/:tool": "famille openapi : appel préparé (jeton) avant la lecture, 8 Mio",
  "POST /api/webhooks/routines/:routine_id": "famille webhooks : livraison lue en flux, 1 Mio",
};

/** URL concrète d'un motif Fastify (`:x` → `x`, joker → `x`). */
const urlDe = (chemin: string): string => chemin.replace(/:([A-Za-z_]+)/gu, "$1").replace(/\*/gu, "x");

describe("corps des routes publiques en écriture", () => {
  let dossier: string;
  let restaurer: () => void;
  const auditAvant = process.env["ELPIS_AUDIT_DIR"];

  beforeAll(() => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-corps-publics-"));
    writeFileSync(join(dossier, "config.json"), "{}");
    process.env["ELPIS_AUDIT_DIR"] = join(dossier, "audit");
    restaurer = surchargerConfig({ CONFIG_JSON_PATH: join(dossier, "config.json") });
    invalidateConfigCache();
  });

  afterAll(() => {
    restaurer();
    if (auditAvant === undefined) delete process.env["ELPIS_AUDIT_DIR"];
    else process.env["ELPIS_AUDIT_DIR"] = auditAvant;
    oublierConfigurationAudit();
    installerCrochetJournal(null);
    installerDiffusion(null);
    installerRelaisModeles(null);
    rmSync(dossier, { recursive: true, force: true });
  });

  it("main, admin et hôte d'outils : limite propre (`corps`) ou borne nommée ici ; en-têtes seuls de 50 Mio : réponse immédiate", async () => {
    const ecarts: string[] = [];
    const vues = new Set<string>();
    const t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    try {
      for (const mode of ["main", "admin"] as const) {
        const c = await composer(mode, t.base, journalMuet, dependancesAuth(t.base));
        const app = await appTest({ ...c, mode });
        try {
          await app.listen({ port: 0, host: "127.0.0.1" });
          const port = (app.server.address() as AddressInfo).port;
          for (const r of app.elpis.routes) {
            if (r.acces !== "public" || r.intercepteur) continue;
            for (const m of r.methodes.filter((x) => ECRITURE.has(x))) {
              const cle = `${m} ${r.chemin}`;
              vues.add(cle);
              // Sans motif Starlette : 404/405 dès onRequest, corps jamais lu.
              const jamaisLu = r.motifsStarlette?.length === 0;
              if (!jamaisLu && r.corps === undefined && !(cle in BORNEES_AILLEURS))
                ecarts.push(`${mode} ${cle} (${r.famille}) : corps lu jusqu'au plafond global`);
              if (r.corps !== undefined && r.corps >= 100 * 1024 * 1024)
                ecarts.push(`${mode} ${cle} : limite propre au moins égale au plafond global`);
              if ((await enTetesSeules(port, m, urlDe(r.chemin))) === "aucune réponse")
                ecarts.push(`${mode} ${cle} : attend un corps de 50 Mio sans répondre`);
            }
          }
        } finally {
          await app.close();
          c.evenements.systemEvents.fermer({ type: "fin" });
        }
      }
      const hote = composerHote({ ...configParDefaut(), token: "corps" }, { journal: journalMuet });
      const appHote = await creerAppToolhost({ tc: hote.tc, familles: hote.familles, journal: journalMuet });
      for (const r of appHote.elpis.routes)
        if (r.acces === "public" && r.methodes.some((m) => ECRITURE.has(m)) && r.corps === undefined)
          ecarts.push(
            `toolhost ${r.methodes.join(",")} ${r.chemin} (${r.famille}) : corps lu jusqu'au plafond global`,
          );
      await appHote.close();
      await hote.fermer();
    } finally {
      await t.fermer();
    }
    for (const cle of Object.keys(BORNEES_AILLEURS))
      if (!vues.has(cle)) ecarts.push(`${cle} : nommée ici sans être montée (liste à tenir à jour)`);
    expect(ecarts).toEqual([]);
  });

  it("main : réponses attendues sans lire le corps (limite propre, session ou jeton vérifiés avant, corps ignoré)", async () => {
    const t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    const c = await composer("main", t.base, journalMuet, dependancesAuth(t.base));
    const app = await appTest({ ...c, mode: "main" });
    try {
      await app.listen({ port: 0, host: "127.0.0.1" });
      const port = (app.server.address() as AddressInfo).port;
      const statut = (methode: string, chemin: string, octets?: number) =>
        enTetesSeules(port, methode, chemin, "", octets);
      expect(await statut("POST", "/api/login-lite")).toBe("HTTP/1.1 413 Payload Too Large");
      expect(await statut("POST", "/api/logout-lite")).toBe("HTTP/1.1 200 OK");
      expect(await statut("POST", "/api/logout-lite", 200 * 1024 * 1024)).toBe("HTTP/1.1 200 OK");
      expect(await statut("PUT", "/api/config")).toBe("HTTP/1.1 401 Unauthorized");
      expect(await statut("POST", "/api/desktop/locate")).toBe("HTTP/1.1 401 Unauthorized");
      expect(
        await enTetesSeules(port, "POST", "/api/desktop/locate", "Authorization: Bearer evt_inconnu\r\n"),
      ).toBe("HTTP/1.1 401 Unauthorized");
      expect(await statut("POST", "/api/sandbox/preview-token")).toBe("HTTP/1.1 405 Method Not Allowed");
    } finally {
      await app.close();
      c.evenements.systemEvents.fermer({ type: "fin" });
      await t.fermer();
    }
  });
});
