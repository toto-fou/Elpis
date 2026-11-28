// SPDX-License-Identifier: MIT
/** packages/mcp-tools/test/protocole.test.ts — scénarios protocolaires enregistrés sur local_mcp_server.py (vecteurs) rejoués sur le service TS (le Python d'origine est retiré). */
import { existsSync, readdirSync } from "node:fs";

import { FAMILY_NAMES } from "@elpis/mcp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { ecartsSignature } from "../src/goldens";
import { construireTable, VerificateurJetons } from "../src/jetons";
import { ServeurOutils } from "../src/serveur";
import type { Etape } from "./differentiel";
import { demarrerTs, ecarts, rejouer } from "./differentiel";
import { CHEMINS_GOLDENS, famillesTodoMemory, lireGolden, SIGNATURES_REELLES } from "./familles-test";
import { lireVecteurs } from "./vecteurs";

const V = lireVecteurs<{
  service: string;
  maintenant: number;
  env: Record<string, string>;
  etapes: { http: Etape[]; sse: Etape[] };
  reponses: { http: unknown[]; sse: unknown[] };
}>("protocole");

/** Service TS configuré comme le Python des vecteurs : familles todo et memory, pages de 2, jetons clients, délégations datées. */
const VERSION_ENREGISTREE = "0.1.0";

function serveurTs(): { serveur: ServeurOutils; verificateur: VerificateurJetons } {
  const serveur = new ServeurOutils({
    nom: "local-tools",
    // Scénarios enregistrés sur le Python 0.1.0 : la version annoncée est celle de l'enregistrement, pas celle du dépôt.
    version: VERSION_ENREGISTREE,
    taillePage: Number(V.env["LOCAL_MCP_LIST_PAGE_SIZE"]),
  });
  for (const [famille, outils] of famillesTodoMemory()) serveur.enregistrerFamille(famille, outils);
  const verificateur = new VerificateurJetons({
    table: construireTable(V.service, { "cli-mem": "alice", "cli-all": "bob" }, { "cli-mem": ["memory"] }),
    maintenant: () => V.maintenant,
  });
  return { serveur, verificateur };
}

/** Goldens d'outils publiés seulement sur réglage (desktop_screenshot et desktop_inspect : DESKTOP_EXPOSE_RAW_TOOLS). */
const BRUTS = ["desktop-raw"];

describe("goldens tools/list des familles", () => {
  it("un golden par famille, outils nommés une fois, définitions publiées complètes", () => {
    expect(Object.keys(CHEMINS_GOLDENS).sort()).toEqual([...FAMILY_NAMES, ...BRUTS].sort());
    const racine = new URL("../../../", import.meta.url);
    for (const chemin of Object.values(CHEMINS_GOLDENS))
      expect(existsSync(new URL(chemin, racine)), chemin).toBe(true);
    const presents = readdirSync(new URL("apps/", racine), { recursive: true, encoding: "utf8" })
      .filter((f) => /^[^/]+\/src\/.*\.golden\.json$/u.test(f))
      .map((f) => `apps/${f}`);
    expect(presents.sort()).toEqual(Object.values(CHEMINS_GOLDENS).sort());
    const vus = new Set<string>();
    for (const f of FAMILY_NAMES) {
      const g = lireGolden(f);
      expect(g.famille).toBe(f);
      for (const d of g.outils) {
        expect(vus.has(d["name"] as string), d["name"] as string).toBe(false);
        vus.add(d["name"] as string);
        expect(Object.keys(d).slice(0, 4)).toEqual(["name", "title", "description", "inputSchema"]);
        expect(g.fonctions[d["name"] as string]?.parametres).toBeDefined();
      }
    }
    expect(vus.size).toBe(89);
  });

  it("signatures TS de todowrite, memory et session_search conformes au Python ; écart signalé sinon", () => {
    for (const [nom, sig] of Object.entries(SIGNATURES_REELLES))
      expect(
        ecartsSignature(lireGolden(nom === "todowrite" ? "todo" : "memory"), nom, sig.parametres),
      ).toEqual([]);
    const { session_search: s } = SIGNATURES_REELLES;
    const { limit: _limite, ...sansLimite } = s?.parametres ?? {};
    expect(ecartsSignature(lireGolden("memory"), "session_search", sansLimite)).toEqual([
      "session_search : paramètres query,ref ≠ query,limit,ref",
    ]);
  });
});

describe("scénarios protocolaires enregistrés sur le Python, rejoués sur le TS", () => {
  beforeAll(() => {
    vi.stubEnv("LOCAL_MCP_ALLOWED_ORIGINS", V.env["LOCAL_MCP_ALLOWED_ORIGINS"] ?? "");
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  for (const transport of ["http", "sse"] as const)
    it(`${transport} : mêmes statuts, en-têtes, corps et événements (${V.etapes[transport].length} étapes)`, async () => {
      const { serveur, verificateur } = serveurTs();
      const cible = await demarrerTs({ serveur, verificateur, transport });
      try {
        const obtenues = await rejouer(V.etapes[transport], cible.base);
        expect(ecarts(V.etapes[transport], V.reponses[transport], obtenues)).toEqual([]);
      } finally {
        await cible.arreter();
      }
    });
});
