// SPDX-License-Identifier: MIT
/** apps/core/test/cli/activite-sql.test.ts — console › Activité : comptes, total de la liste et synthèse par outil ; mêmes résultats que les requêtes d'origine, cache court, `fresh=1`, `count=0` (SQLite et PostgreSQL). */
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { creerFamilleAdminRuns, parCompte } from "../../src/admin/routes-runs";
import { creerFamilleMetriques } from "../../src/observability/routes";
import type { ContexteMetriques } from "../../src/observability/fournisseurs/base";
import { recordToolCallMetric } from "../../src/observability/outils-metriques";
import { appTest } from "../aides";
import { comptesDeTest, dependancesAuth, gardesDeTest } from "./aides";

type Dict = Record<string, unknown>;

const T0 = 1_700_000_000;

/** Requête d'origine des comptes : jointure `users` avant le groupement. */
const COMPTES_ORIGINE =
  "SELECT r.user_id, u.username, " +
  "SUM(CASE WHEN r.parent_id = '' THEN 1 ELSE 0 END) AS runs, " +
  "SUM(CASE WHEN r.parent_id = '' AND r.status NOT IN ('ok', 'running') THEN 1 ELSE 0 END) AS failed, " +
  "SUM(CASE WHEN r.kind = 'subagent' THEN 1 ELSE 0 END) AS subagents, " +
  "COALESCE(SUM(r.input_tokens), 0) AS input_tokens, COALESCE(SUM(r.output_tokens), 0) AS output_tokens, " +
  "COALESCE(SUM(r.thinking_tokens), 0) AS thinking_tokens, COALESCE(SUM(r.cache_read_tokens), 0) AS cache_read_tokens, " +
  "COALESCE(SUM(r.cache_creation_tokens), 0) AS cache_creation_tokens, COALESCE(SUM(r.tool_tokens), 0) AS tool_tokens, " +
  "COALESCE(SUM(r.prefill_ms + r.decode_ms), 0) AS llm_ms, COALESCE(SUM(r.prefill_ms), 0) AS prefill_ms, " +
  "COALESCE(SUM(r.decode_ms), 0) AS decode_ms, COALESCE(SUM(r.wait_ms), 0) AS wait_ms, " +
  "COALESCE(SUM(r.tool_calls), 0) AS tool_calls, COALESCE(SUM(r.tool_errors), 0) AS tool_errors, " +
  "COALESCE(SUM(r.files_changed), 0) AS files_changed, MAX(r.sandbox_cpu_peak) AS sandbox_cpu_peak, " +
  "MAX(r.sandbox_mem_peak_mb) AS sandbox_mem_peak_mb, MAX(r.started_at) AS last_at " +
  "FROM runs r LEFT JOIN users u ON u.id = r.user_id " +
  "WHERE r.started_at > ? GROUP BY r.user_id, u.username ORDER BY llm_ms DESC, input_tokens DESC LIMIT 500";

const SYNTHESE_TOTAUX_ORIGINE =
  "SELECT COUNT(*) AS n, COALESCE(SUM(duration_ms),0) AS total_ms, " +
  "SUM(CASE WHEN status='error' THEN 1 ELSE 0 END) AS n_error, " +
  "SUM(CASE WHEN status='blocked' THEN 1 ELSE 0 END) AS n_blocked, " +
  "SUM(CASE WHEN status='timeout' THEN 1 ELSE 0 END) AS n_timeout FROM tool_call_metrics WHERE ts > ?";

/** Les comptes de l'origine ordonnés sans ambiguïté (les ex aequo de tri n'ont pas d'ordre garanti). */
function normalises(lignes: readonly Dict[]): Dict[] {
  return [...lignes].sort((a, b) => Number(a["user_id"] ?? -1) - Number(b["user_id"] ?? -1));
}

for (const moteur of ["sqlite", "postgres"] as const) {
  describe.skipIf(moteur === "postgres" && !PG_DE_TEST)(`Activité : SQL et cache (${moteur})`, () => {
    let t: BaseDeTest;
    let app: FastifyInstance;
    let horloge = 0;
    const get = async (url: string): Promise<Dict> => {
      const r = await app.inject({ method: "GET", url, headers: { "x-uid": "1" } });
      expect(r.statusCode, url).toBe(200);
      return r.json() as Dict;
    };

    beforeAll(async () => {
      t = ouvrirBaseDeTest(moteur);
      await initialiserBase(t.base);
      await comptesDeTest(t.base);
      let graine = 11;
      const hasard = (n: number): number =>
        Math.floor(((graine = (graine * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) * n);
      // Comptes 1 à 3 existants, 99 absent de `users`, NULL : tous les cas de la jointure.
      const proprietaires = [1, 2, 3, 3, 99, null];
      for (let i = 0; i < 400; i++) {
        const sous = hasard(4) === 0;
        await t.base.run(
          "INSERT INTO runs(id, kind, user_id, parent_id, started_at, ended_at, status, input_tokens, output_tokens, " +
            "thinking_tokens, cache_read_tokens, prefill_ms, decode_ms, wait_ms, tool_calls, tool_errors, files_changed, " +
            "sandbox_cpu_peak, sandbox_mem_peak_mb) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          [
            `${sous ? "subagent" : "chat"}-${i}`,
            sous ? "subagent" : "chat",
            proprietaires[hasard(proprietaires.length)] ?? null,
            sous ? `chat-${i}` : "",
            T0 - hasard(3 * 86400),
            T0,
            ["ok", "error", "running", "cancelled"][hasard(4)] as string,
            hasard(5000),
            hasard(900),
            hasard(300),
            hasard(2000),
            hasard(100) * 10,
            hasard(100) * 10,
            hasard(50),
            hasard(6),
            hasard(2),
            hasard(3),
            hasard(2) ? hasard(100) : null,
            hasard(2) ? hasard(2048) : null,
          ],
        );
      }
      const statuts = ["success", "success", "success", "error", "blocked", "timeout"];
      const outils = ["bash", "read", "write", "search", "browse", "grep", "web"];
      vi.useFakeTimers({ toFake: ["Date"], now: T0 * 1000 });
      for (let i = 0; i < 300; i++)
        await recordToolCallMetric(t.base, {
          runId: `chat-${i}`,
          userId: 1,
          toolName: outils[hasard(outils.length)] as string,
          status: statuts[hasard(statuts.length)] as string,
          durationMs: hasard(900),
        });
      const famille = creerFamilleAdminRuns({
        base: t.base,
        maintenant: () => T0,
        horlogeCache: () => horloge,
      });
      const metriques = creerFamilleMetriques({
        base: t.base,
        auth: dependancesAuth(t.base),
        contexte: {} as ContexteMetriques,
        horlogeCache: () => horloge,
      });
      app = await appTest({ mode: "admin", familles: [famille, metriques], gardes: gardesDeTest(t.base) });
    });

    afterAll(async () => {
      vi.useRealTimers();
      await app.close();
      await t.fermer();
    });

    it("comptes : mêmes lignes que la jointure avant groupement", async () => {
      const nouveau = await parCompte(t.base, 720, T0);
      const origine = await t.base.all(COMPTES_ORIGINE, [T0 - 720 * 3600]);
      expect(nouveau.length).toBeGreaterThanOrEqual(5);
      expect(normalises(nouveau)).toEqual(normalises(origine));
      // Les clés restent dans l'ordre d'origine (contrat de la réponse).
      expect(Object.keys(nouveau[0] as Dict)).toEqual(Object.keys(origine[0] as Dict));
      const ordre = (l: readonly Dict[]): number[] => l.map((x) => Number(x["llm_ms"]));
      expect(ordre(nouveau)).toEqual([...ordre(nouveau)].sort((a, b) => b - a));
    });

    it("comptes : le cache sert la deuxième lecture, fresh=1 et l'échéance recalculent", async () => {
      const espion = vi.spyOn(t.base, "all");
      try {
        horloge = 1_000_000;
        const url = "/api/admin/runs/accounts?hours=72";
        const a = await get(url);
        expect(espion).toHaveBeenCalledTimes(1);
        expect(await get(url)).toEqual(a);
        expect(espion).toHaveBeenCalledTimes(1);
        await get(`${url}&fresh=1`);
        expect(espion).toHaveBeenCalledTimes(2);
        await get(url);
        expect(espion).toHaveBeenCalledTimes(2);
        await get("/api/admin/runs/accounts?hours=24");
        expect(espion).toHaveBeenCalledTimes(3);
        horloge += 31_000;
        await get(url);
        expect(espion).toHaveBeenCalledTimes(4);
      } finally {
        espion.mockRestore();
      }
    });

    it("comptes : deux requêtes simultanées partagent un seul calcul", async () => {
      const espion = vi.spyOn(t.base, "all");
      try {
        const url = "/api/admin/runs/accounts?hours=100";
        const [a, b] = await Promise.all([get(url), get(url)]);
        expect(a).toEqual(b);
        expect(espion).toHaveBeenCalledTimes(1);
      } finally {
        espion.mockRestore();
      }
    });

    it("liste : count=0 ne fait pas le COUNT et rend total null ; sans le paramètre, le total est là", async () => {
      const espion = vi.spyOn(t.base, "all");
      try {
        const avec = await get("/api/admin/runs?hours=72&limit=5");
        expect(typeof avec["total"]).toBe("number");
        expect(espion.mock.calls.filter(([sql]) => /COUNT\(\*\)/u.test(String(sql)))).toHaveLength(1);
        espion.mockClear();
        const sans = await get("/api/admin/runs?hours=72&limit=5&offset=5&count=0");
        expect(sans["total"]).toBeNull();
        expect((sans["items"] as unknown[]).length).toBe(5);
        expect(espion).toHaveBeenCalledTimes(1);
        expect(espion.mock.calls.some(([sql]) => /COUNT\(\*\)/u.test(String(sql)))).toBe(false);
      } finally {
        espion.mockRestore();
      }
    });

    it.each([1000, 3])(
      "synthèse par outil (limite %i) : totaux identiques à la requête d'origine",
      async (limite) => {
        horloge += 100_000;
        const r = await get(`/api/admin/observability/tool-summary?hours=72&limit=${limite}&fresh=1`);
        const [origine] = await t.base.valeurs(SYNTHESE_TOTAUX_ORIGINE, [T0 - 72 * 3600]);
        const [n, ms, err, blq, tmo] = (origine as unknown[]).map((v) => Number(v ?? 0));
        expect(r["totals"]).toEqual({ n, total_ms: ms, n_error: err, n_blocked: blq, n_timeout: tmo });
        const parOutil = r["per_tool"] as Dict[];
        expect(parOutil.length).toBe(Math.min(limite, 7));
        if (limite >= 7) expect(parOutil.reduce((s, l) => s + Number(l["n"]), 0)).toBe(n);
        expect(n).toBe(300);
      },
    );

    it("synthèse par outil : une seule requête sous la limite, deux au-delà, cache et fresh=1", async () => {
      const espion = vi.spyOn(t.base, "valeurs");
      try {
        horloge += 100_000;
        await get("/api/admin/observability/tool-summary?hours=48&limit=500");
        expect(espion).toHaveBeenCalledTimes(1);
        await get("/api/admin/observability/tool-summary?hours=48&limit=500");
        expect(espion).toHaveBeenCalledTimes(1);
        await get("/api/admin/observability/tool-summary?hours=48&limit=500&fresh=1");
        expect(espion).toHaveBeenCalledTimes(2);
        await get("/api/admin/observability/tool-summary?hours=48&limit=2");
        expect(espion).toHaveBeenCalledTimes(4);
      } finally {
        espion.mockRestore();
      }
    });

    it("synthèse par outil : la purge des métriques oublie le résultat gardé", async () => {
      horloge += 100_000;
      const avant = await get("/api/admin/observability/tool-summary?hours=72&limit=500");
      expect((avant["totals"] as Dict)["n"]).toBe(300);
      const p = await app.inject({
        method: "POST",
        url: "/api/admin/metrics/purge",
        headers: { "x-uid": "1", "content-type": "application/json" },
        payload: { targets: ["tool_call_metrics"], dry_run: false },
      });
      expect(p.statusCode).toBe(200);
      const apres = await get("/api/admin/observability/tool-summary?hours=72&limit=500");
      expect((apres["totals"] as Dict)["n"]).toBe(0);
    });
  });
}
