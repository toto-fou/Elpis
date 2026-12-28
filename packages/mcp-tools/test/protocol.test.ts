// SPDX-License-Identifier: MIT
/** packages/mcp-tools/test/protocol.test.ts — recorded protocol scenarios replayed on the tool service. */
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

/** Service configured as the recording: families todo and memory, pages of 2, client tokens, dated delegations. */
const RECORDED_VERSION = "0.1.0";

function recordedServer(): { server: ServeurOutils; verifier: VerificateurJetons } {
  const server = new ServeurOutils({
    nom: "local-tools",
    // The version announced is the recording's, not the repository's.
    version: RECORDED_VERSION,
    taillePage: Number(V.env["LOCAL_MCP_LIST_PAGE_SIZE"]),
  });
  for (const [family, tools] of famillesTodoMemory()) server.enregistrerFamille(family, tools);
  const verifier = new VerificateurJetons({
    table: construireTable(V.service, { "cli-mem": "alice", "cli-all": "bob" }, { "cli-mem": ["memory"] }),
    maintenant: () => V.maintenant,
  });
  return { server: server, verifier: verifier };
}

/** Goldens of tools published only by a setting (desktop_screenshot and desktop_inspect: DESKTOP_EXPOSE_RAW_TOOLS). */
const RAW = ["desktop-raw"];

describe("tools/list goldens of the families", () => {
  it("one golden per family, tools named once, published definitions complete", () => {
    expect(Object.keys(CHEMINS_GOLDENS).sort()).toEqual([...FAMILY_NAMES, ...RAW].sort());
    const root = new URL("../../../", import.meta.url);
    for (const path of Object.values(CHEMINS_GOLDENS))
      expect(existsSync(new URL(path, root)), path).toBe(true);
    const served = readdirSync(new URL("apps/", root), { recursive: true, encoding: "utf8" })
      .filter((f) => /^[^/]+\/src\/.*\.golden\.json$/u.test(f))
      .map((f) => `apps/${f}`);
    const frozen = readdirSync(new URL("goldens/", import.meta.url)).map(
      (f) => `packages/mcp-tools/test/goldens/${f}`,
    );
    expect([...served, ...frozen].sort()).toEqual(Object.values(CHEMINS_GOLDENS).sort());
    const seen = new Set<string>();
    for (const f of FAMILY_NAMES) {
      const g = lireGolden(f);
      expect(g.famille).toBe(f);
      for (const d of g.outils) {
        expect(seen.has(d["name"] as string), d["name"] as string).toBe(false);
        seen.add(d["name"] as string);
        expect(Object.keys(d).slice(0, 4)).toEqual(["name", "title", "description", "inputSchema"]);
      }
    }
    expect(seen.size).toBe(91);
  });

  it("TS signatures of todowrite, memory and session_search match the goldens; a gap is reported", () => {
    for (const [name, sig] of Object.entries(SIGNATURES_REELLES))
      expect(
        ecartsSignature(lireGolden(name === "todowrite" ? "todo" : "memory"), name, sig.parametres),
      ).toEqual([]);
    const { session_search: s } = SIGNATURES_REELLES;
    const { limit: _limit, ...withoutLimit } = s?.parametres ?? {};
    expect(ecartsSignature(lireGolden("memory"), "session_search", withoutLimit)).toEqual([
      "session_search: parameters query,ref ≠ query,limit,ref",
    ]);
  });
});

describe("recorded protocol scenarios", () => {
  beforeAll(() => {
    vi.stubEnv("LOCAL_MCP_ALLOWED_ORIGINS", V.env["LOCAL_MCP_ALLOWED_ORIGINS"] ?? "");
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  for (const transport of ["http", "sse"] as const)
    it(`${transport} : same statuses, headers, bodies and events (${V.etapes[transport].length} steps)`, async () => {
      const { server: server, verifier: verifier } = recordedServer();
      const target = await demarrerTs({ serveur: server, verificateur: verifier, transport });
      try {
        const received = await rejouer(V.etapes[transport], target.base);
        expect(ecarts(V.etapes[transport], V.reponses[transport], received)).toEqual([]);
      } finally {
        await target.arreter();
      }
    });
});
