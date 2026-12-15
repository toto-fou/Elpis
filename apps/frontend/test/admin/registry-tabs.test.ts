// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/registry-tabs.test.ts — registre de la console : pages et onglets, alias, chargeurs par onglet, aucune page orpheline. */
import { describe, expect, it } from "vitest";

import { EXPANDED_TREE } from "../../src/features/admin/tree";
import { localDateTime, isoUtc } from "../../src/features/admin/timestamps";
import { loadersOf, NAV_ADMIN } from "../../src/features/admin/registry";

const names = (p: string, o: string): string[] => loadersOf(NAV_ADMIN.pages[p], o).map((c) => c[0]);

describe("registre : pages et onglets", () => {
  it("Supervision = Métriques, Activité, Journaux ; Journalisation entre Données et Entretien", () => {
    const sup = NAV_ADMIN.entries.find((e) => e.id === "supervision");
    expect(sup?.pages.map((p) => p.id)).toEqual(["dashboard", "activity", "logs"]);
    const sys = NAV_ADMIN.entries.find((e) => e.id === "system");
    const ids = sys?.pages.map((p) => p.id) ?? [];
    expect(ids.indexOf("audit-logging")).toBe(ids.indexOf("data") + 1);
    expect(ids.indexOf("upkeep")).toBe(ids.indexOf("audit-logging") + 1);
    expect(NAV_ADMIN.pages["audit-logging"]?.role).toBe("admin");
    expect(NAV_ADMIN.pageForPath("security.audit.retention_days")).toBe("audit-logging");
  });

  it("aucune page orpheline : chaque page est dans l'arbre, une seule fois", () => {
    const dansArbre = EXPANDED_TREE.flatMap((g) => g.pages);
    expect([...dansArbre].sort()).toEqual(Object.keys(NAV_ADMIN.pages).sort());
    expect(new Set(dansArbre).size).toBe(dansArbre.length);
  });

  it("alias : chaque ancien identifiant mène à une page (et un onglet) qui existe", () => {
    for (const [previous, target] of Object.entries(NAV_ADMIN.aliases)) {
      const link = NAV_ADMIN.resolveLink(previous);
      expect(link, previous).not.toBeNull();
      const [page, tab] = target.split("/");
      expect(link?.page, previous).toBe(page);
      if (tab) expect(NAV_ADMIN.pages[page ?? ""]?.tabs.map((o) => o.id)).toContain(tab);
    }
    expect(NAV_ADMIN.resolveLink("#audit")).toEqual({ page: "logs", tab: "security" });
    expect(NAV_ADMIN.resolveLink("runs")).toEqual({ page: "activity", tab: "runs" });
    expect(NAV_ADMIN.resolveLink("observability")?.page).toBe("activity");
    expect(NAV_ADMIN.resolveLink("rien")).toBeNull();
  });

  it("chargeurs par onglet : seul l'onglet affiché charge", () => {
    expect(names("activity", "runs")).toEqual(["loadAdminRuns"]);
    expect(names("activity", "tool-calls")).toEqual(["loadToolCalls"]);
    expect(names("logs", "technical")).toEqual(["loadRecentLogs"]);
    expect(names("logs", "security")).toEqual(["loadSecurityLog"]);
    expect(names("dashboard", "")).toEqual(["loadAdminStats"]);
    expect(names("audit-logging", "")).toEqual(["loadAuditStatus"]);
  });

  it("rôles : Sécurité réservé aux admins, le reste ouvert au modérateur", () => {
    expect(NAV_ADMIN.roleOf("logs", "security")).toBe("admin");
    expect(NAV_ADMIN.roleOf("logs", "technical")).toBe("staff");
    expect(NAV_ADMIN.roleOf("logs")).toBe("staff");
    expect(NAV_ADMIN.roleOf("activity", "runs")).toBe("staff");
    expect(NAV_ADMIN.roleOf("audit-logging")).toBe("admin");
  });
});

describe("horodatage", () => {
  it("heure locale et ISO UTC à partir d'un ts en secondes", () => {
    expect(isoUtc(1_700_000_000)).toBe("2023-11-14T22:13:20.000Z");
    expect(localDateTime(1_700_000_000)).toMatch(/2023/);
    expect([localDateTime(0), localDateTime(null), localDateTime("x"), isoUtc(undefined)]).toEqual([
      "",
      "",
      "",
      "",
    ]);
  });
});
